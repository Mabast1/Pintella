import { describe, expect, it } from 'vitest'
import { ALWAYS_ON_DEFAULTS, ALWAYS_ON_LIMITS } from '../../shared/bots/bot-always-on'
import { noteReviewed, reviewSaid, reviewSlot } from './bot-always-on-run'
import { beginRun, EMPTY_BOT_LOOK, type BotLookState } from './look-around/bot-look-around-state'

// A Tuesday at 10 AM, inside the default hours.
const NOW = new Date(2026, 11, 22, 10, 0).getTime()
const on = { agent: 'claude' as const, alwaysOn: { ...ALWAYS_ON_DEFAULTS, on: true } }
const off = { agent: 'claude' as const }
const skipped: BotLookState = { ...EMPTY_BOT_LOOK, alwaysOn: { skippedSlot: NOW } }

describe('a scheduled slot with Always on', () => {
  it('is the look’s own while Always on is off, whatever an earlier review left', () => {
    const night = new Date(2026, 11, 22, 23, 0).getTime()
    expect(reviewSlot(off, skipped, NOW, NOW)).toBe(NOW)
    expect(reviewSlot(off, EMPTY_BOT_LOOK, NOW, night)).toBe(NOW)
    expect(reviewSlot(off, EMPTY_BOT_LOOK, null, NOW)).toBeNull()
  })

  it('is dropped when passed over, outside the hours, or past the day’s budget', () => {
    expect(reviewSlot(on, EMPTY_BOT_LOOK, NOW, NOW)).toBe(NOW)
    expect(reviewSlot(on, skipped, NOW, NOW)).toBeNull()
    // A slot caught up late, after the owner's hours ended.
    const night = new Date(2026, 11, 22, 23, 0).getTime()
    expect(reviewSlot(on, EMPTY_BOT_LOOK, NOW, night)).toBeNull()
    let spent = EMPTY_BOT_LOOK
    for (let run = 0; run < ALWAYS_ON_LIMITS.reviewsPerDay; run += 1) {
      spent = beginRun(spent, `run-${run}`, NOW - run * 1000)
    }
    expect(reviewSlot(on, spent, NOW, NOW)).toBeNull()
  })
})

describe('what a review said', () => {
  it('is kept only when the review did not stay quiet', () => {
    const end = (message: string) => ({ outcome: 'success' as const, message })
    expect(reviewSaid(end(''))).toBeUndefined()
    expect(reviewSaid(end('NO_REPLY'))).toBeUndefined()
    expect(reviewSaid('timed_out')).toBeUndefined()
    expect(reviewSaid(end(' Review blocked: no file tools. '))).toBe(
      'Review blocked: no file tools.'
    )
  })
})

describe('a finished review', () => {
  const opening = { text: 'review', fingerprint: 'now' }
  const end = (message: string) => ({ outcome: 'success' as const, message })
  function after(alwaysOn: BotLookState['alwaysOn'], message: string) {
    let state: BotLookState = { ...EMPTY_BOT_LOOK, alwaysOn }
    const store = {
      get: () => state,
      update: <T>(
        _id: string,
        change: (was: BotLookState) => { state: BotLookState; result: T }
      ) => {
        const next = change(state)
        state = next.state
        return next.result
      }
    }
    noteReviewed(store, 'bot', opening, true, end(message))
    return state.alwaysOn
  }

  it('counts only when it could work: a brief exists and it did not just talk', () => {
    expect(after({ brief: 'b', fingerprint: 'old' }, 'NO_REPLY')?.fingerprint).toBe('now')
    expect(after({ fingerprint: 'old' }, 'NO_REPLY')?.fingerprint).toBe('old')
    const blocked = after({ brief: 'b', fingerprint: 'old' }, 'Blocked: no file tools.')
    expect(blocked).toMatchObject({ fingerprint: 'old', note: 'Blocked: no file tools.' })
    const handed = after({ brief: 'b', fingerprint: 'old', pending: 'full' }, 'NO_REPLY')
    expect(handed?.fingerprint).toBe('old')
    expect(reviewSaid(end('**Blocked** by `tools`.'))).toBe('Blocked by tools.')
    expect(reviewSaid(end('Blocked.\n- What changed: prices.\n- Next: retry.'))).toBe(
      'Blocked. What changed: prices. Next: retry.'
    )
  })
})
