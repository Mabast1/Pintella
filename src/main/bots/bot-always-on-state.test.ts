import { describe, expect, it } from 'vitest'
import {
  closeInsight,
  INSIGHT_REFUSALS,
  insightRefusal,
  withAlwaysOn,
  withOwnerBrief
} from './bot-always-on-state'
import { noteDismissReason, rateInsight, reviewHistory } from './bot-insight-rating'
import {
  intentTurnEnded,
  projectIntentTurnNote,
  readProjectIntent,
  saveProjectIntent,
  withIntent,
  type ProjectIntentIo
} from './bot-project-intent'
import { suggestFromLook } from './look-around/bot-look-around-suggest'
import {
  beginRun,
  EMPTY_BOT_LOOK,
  endRun,
  expired,
  resolve,
  suggest,
  type BotLookState
} from './look-around/bot-look-around-state'

const NOW = new Date(2026, 11, 22, 10, 0).getTime()
const base = { why: 'because', ask: 'please look' }

function listed(state: BotLookState, run: string, title: string, kind: 'idea' | 'question') {
  const input = { ...base, title, kind }
  expect(insightRefusal(state, input, NOW)).toBeNull()
  return suggest(state, run, input, NOW).state
}

describe('insight rules', () => {
  it('leaves a plain suggestion alone, except in a review, where it needs a kind', () => {
    const plain = { ...base, title: 'Review PR 12' }
    expect(insightRefusal(EMPTY_BOT_LOOK, plain, NOW)).toBeNull()
    expect(insightRefusal(EMPTY_BOT_LOOK, plain, NOW, true)).toBe(INSIGHT_REFUSALS.kind)
  })

  it('lists an insight only from a review; a plain look’s step stays a suggestion', () => {
    const finding = { ...base, title: 'A bug', kind: 'finding' as const, proof: 'a.ts:1' }
    const kindFrom = (state: BotLookState) => {
      let current = beginRun(state, 'run', NOW)
      const outcome = suggestFromLook(
        {
          botOfLook: () => 'bot',
          update: (_id, change) => {
            const next = change(current)
            current = next.state
            return next.result
          }
        },
        'run',
        finding
      )
      expect(outcome.ok).toBe(true)
      return current.suggestions[0]?.kind
    }
    expect(kindFrom(EMPTY_BOT_LOOK)).toBeUndefined()
    expect(kindFrom(withAlwaysOn(EMPTY_BOT_LOOK, { reviewSession: 'run' }))).toBe('finding')
  })

  it('keeps an insight open when a later review does not list it again', () => {
    let state = beginRun(EMPTY_BOT_LOOK, 'run-1', NOW)
    state = suggest(state, 'run-1', { ...base, title: 'Plain' }, NOW).state
    state = suggest(
      state,
      'run-1',
      { ...base, title: 'A bug', kind: 'finding', proof: 'a.ts:1' },
      NOW
    ).state
    state = endRun(state, 'run-1', NOW + 1)
    state = endRun(beginRun(state, 'run-2', NOW + 2), 'run-2', NOW + 3)
    expect(state.suggestions.map((entry) => [entry.title, entry.status])).toEqual([
      ['Plain', 'replaced'],
      ['A bug', 'open']
    ])
  })

  it('refuses a finding with no proof and accepts one with it', () => {
    const finding = {
      ...base,
      title: 'Totals skip refunds',
      kind: 'finding' as const
    }
    expect(insightRefusal(EMPTY_BOT_LOOK, finding, NOW)).toBe(INSIGHT_REFUSALS.proof)
    expect(insightRefusal(EMPTY_BOT_LOOK, { ...finding, proof: '  ' }, NOW)).toBe(
      INSIGHT_REFUSALS.proof
    )
    expect(
      insightRefusal(EMPTY_BOT_LOOK, { ...finding, proof: 'totals.ts:41 sums only sales' }, NOW)
    ).toBeNull()
  })

  it('caps ideas and questions per day across reviews, but not findings', () => {
    let state = beginRun(EMPTY_BOT_LOOK, 'run-1', NOW)
    state = listed(state, 'run-1', 'Idea one', 'idea')
    state = listed(state, 'run-1', 'Question two', 'question')
    state = beginRun(state, 'run-2', NOW + 1)
    state = listed(state, 'run-2', 'Idea three', 'idea')
    expect(insightRefusal(state, { ...base, title: 'Idea four', kind: 'idea' }, NOW)).toBe(
      INSIGHT_REFUSALS.ideas
    )
    // Listing one again is not a new idea.
    expect(insightRefusal(state, { ...base, title: 'Idea three', kind: 'idea' }, NOW)).toBeNull()
    expect(
      insightRefusal(
        state,
        {
          ...base,
          title: 'A bug',
          kind: 'finding',
          proof: 'a.ts:1 divides by zero'
        },
        NOW
      )
    ).toBeNull()
    const tomorrow = NOW + 24 * 60 * 60 * 1000
    expect(
      insightRefusal(state, { ...base, title: 'Idea four', kind: 'idea' }, tomorrow)
    ).toBeNull()
  })

  it('stores the insight fields on the suggestion', () => {
    const state = beginRun(EMPTY_BOT_LOOK, 'run-1', NOW)
    const { outcome } = suggest(
      state,
      'run-1',
      {
        ...base,
        title: 'A bug',
        kind: 'finding',
        confidence: 'high',
        proof: 'a.ts:1'
      },
      NOW
    )
    expect(outcome.ok && outcome.suggestion).toMatchObject({
      kind: 'finding',
      confidence: 'high',
      proof: 'a.ts:1'
    })
  })

  it('in a review, refuses a repeat without using a slot, and closes what is no longer true', () => {
    let state = beginRun(EMPTY_BOT_LOOK, 'run-1', NOW)
    const bug = {
      ...base,
      title: 'A bug',
      kind: 'finding' as const,
      proof: 'a.ts:1'
    }
    state = suggest(state, 'run-1', bug, NOW).state
    expect(insightRefusal(state, bug, NOW, true)).toBe(INSIGHT_REFUSALS.listed)
    expect(closeInsight(state, 'Another title', NOW)).toBeNull()
    const closed = closeInsight(state, ' a BUG ', NOW)
    expect(closed?.suggestions.map((entry) => entry.status)).toEqual(['replaced'])
    const plain = suggest(state, 'run-1', { ...base, title: 'Plain' }, NOW).state
    expect(closeInsight(plain, 'plain', NOW)?.suggestions.at(-1)?.status).toBe('replaced')
  })

  it('keeps an insight for two weeks, and a review leaves plain suggestions listed', () => {
    let state = beginRun(EMPTY_BOT_LOOK, 'run-1', NOW)
    state = suggest(state, 'run-1', { ...base, title: 'Plain' }, NOW).state
    state = suggest(
      state,
      'run-1',
      { ...base, title: 'A bug', kind: 'finding', proof: 'a.ts:1' },
      NOW
    ).state
    state = endRun(state, 'run-1', NOW + 1)
    const review = {
      ...beginRun(state, 'run-2', NOW + 2),
      alwaysOn: { reviewSession: 'run-2' }
    }
    state = endRun(review, 'run-2', NOW + 3)
    expect(state.suggestions.map((entry) => entry.status)).toEqual(['open', 'open'])
    const day = 24 * 60 * 60 * 1000
    const later = endRun(beginRun(state, 'run-3', NOW + 5 * day), 'run-3', NOW + 5 * day + 1)
    expect(later.suggestions.map((entry) => [entry.title, entry.status])).toEqual([
      ['Plain', 'replaced'],
      ['A bug', 'open']
    ])
    expect(expired(later, NOW + 15 * day).suggestions.every((e) => e.status !== 'open')).toBe(true)
  })

  it('keeps the owner’s rating on an insight only, and tells the next review', () => {
    let state = beginRun(EMPTY_BOT_LOOK, 'run-1', NOW)
    state = suggest(state, 'run-1', { ...base, title: 'Plain' }, NOW).state
    const bugInput = { ...base, title: 'A bug', kind: 'finding' as const, proof: 'a.ts:1' }
    state = suggest(state, 'run-1', bugInput, NOW).state
    const [plain, bug] = state.suggestions
    expect(rateInsight(state, plain.id, 'up')).toBeNull()
    const rated = rateInsight(state, bug.id, 'down')!
    const day = 24 * 60 * 60 * 1000
    const history = reviewHistory(rated, NOW + 5 * day)
    expect(history.rated).toEqual({ helpful: [], notHelpful: [{ title: 'A bug' }] })
    // An insight outlives a plain suggestion, so it is still told as listed.
    expect(history.open).toEqual([{ title: 'A bug' }])
    expect(reviewHistory(rateInsight(rated, bug.id, null)!, NOW).rated.notHelpful).toEqual([])
  })

  it('keeps why an insight was dismissed, only once it is dismissed, and tells the next review', () => {
    let state = beginRun(EMPTY_BOT_LOOK, 'run-1', NOW)
    const input = { ...base, title: 'A bug', kind: 'finding' as const, proof: 'a.ts:1' }
    state = suggest(state, 'run-1', input, NOW).state
    const [bug] = state.suggestions
    expect(noteDismissReason(state, bug.id, 'wrong')).toBeNull()
    const dismissed = resolve(state, bug.id, 'dismissed', NOW).state
    const noted = noteDismissReason(dismissed, bug.id, 'wrong')!
    expect(reviewHistory(noted, NOW).dismissedFor).toEqual({
      wrong: [{ title: 'A bug' }],
      known: [],
      notRelevant: []
    })
  })

  it('keeps the owner’s wording of the brief, and resets it when emptied', () => {
    const reviewed = withAlwaysOn(EMPTY_BOT_LOOK, { brief: 'old', fingerprint: 'f' })
    const edited = withOwnerBrief(reviewed, ' Check refunds\n first. ')
    expect(edited.alwaysOn).toEqual({
      brief: 'Check refunds first.',
      briefByOwner: true,
      fingerprint: 'f'
    })
    expect(withOwnerBrief(edited, '  ').alwaysOn).toEqual({ fingerprint: 'f' })
  })
})

describe('a project’s intent', () => {
  it('is kept per project, survives an unreadable file, and is removed when emptied', async () => {
    let file: string | null = 'not json'
    const io: ProjectIntentIo = {
      read: async () => file,
      write: async (text) => {
        file = text
      }
    }
    expect(await readProjectIntent('p1', io)).toBe('')
    await saveProjectIntent('p1', ' Sell classes online. ', io)
    await saveProjectIntent('p2', 'Internal tool', io)
    expect(await readProjectIntent('p1', io)).toBe('Sell classes online.')
    await saveProjectIntent('p1', '', io)
    expect(JSON.parse(file ?? '')).toMatchObject({ projects: { p2: 'Internal tool' } })
  })

  it('reaches a new chat in its instructions and a resumed or open chat on its next turn', async () => {
    let file: string | null = null
    const io: ProjectIntentIo = {
      read: async () => file,
      write: async (text) => {
        file = text
      }
    }
    await saveProjectIntent('p1', 'Sell classes online', io)
    expect(await withIntent('rules', 'new-chat', 'p1', true, io)).toContain('Sell classes online')
    expect(await projectIntentTurnNote('new-chat', io)).toBeNull()
    await withIntent('rules', 'resumed-chat', 'p1', false, io)
    // A message can be prepared twice before it is sent: both reads carry the note.
    expect(await projectIntentTurnNote('resumed-chat', io)).toContain('Sell classes online')
    expect(await projectIntentTurnNote('resumed-chat', io)).toContain('Sell classes online')
    intentTurnEnded('resumed-chat')
    expect(await projectIntentTurnNote('resumed-chat', io)).toBeNull()
    await saveProjectIntent('p1', 'Sell classes and gift cards', io)
    expect(await projectIntentTurnNote('new-chat', io)).toContain('gift cards')
    intentTurnEnded('new-chat')
    await saveProjectIntent('p1', '', io)
    expect(await projectIntentTurnNote('new-chat', io)).toContain('removed')
    expect(await projectIntentTurnNote('new-chat', io)).toContain('removed')
    // A chat resumed after a restart hears of a removal once; one whose project never had an
    // intent hears nothing.
    await withIntent('rules', 'after-restart', 'p1', false, io)
    expect(await projectIntentTurnNote('after-restart', io)).toContain('removed')
    intentTurnEnded('after-restart')
    expect(await projectIntentTurnNote('after-restart', io)).toBeNull()
    await withIntent('rules', 'never-had', 'p9', false, io)
    expect(await projectIntentTurnNote('never-had', io)).toBeNull()
    // A bot with no project, or a chat this host never launched, is told nothing.
    expect(await withIntent('rules', 'plain', undefined, true, io)).toBe('rules')
    expect(await projectIntentTurnNote('plain', io)).toBeNull()
  })
})
