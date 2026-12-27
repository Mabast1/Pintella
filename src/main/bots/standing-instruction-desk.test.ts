import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from './core/bot.test-fixture'
import type { Bot } from '../../shared/bot-types'
import type { Automation } from '../../shared/automations/automation-definition'
import type { StandingDraft, StandingTerms } from '../../shared/bots/standing-instruction-proposal'
import { StandingInstructionDesk } from './standing-instruction-desk'
import { StandingInstructionProposals } from './standing-instruction-proposals'
import { StandingInstructionStore } from './standing-instruction-store'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'standing-desk-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const terms: StandingTerms = {
  name: 'File invoices',
  words: 'Add each invoice to Notion',
  watch: { kind: 'schedule', rrule: 'FREQ=HOURLY', dtstart: 0, timezone: 'UTC' },
  reads: [],
  steps: [
    {
      id: 'add',
      label: 'Add a row',
      target: {
        via: 'http',
        origin: 'https://api.example.com',
        path: '/rows',
        method: 'POST',
        auth: { secretRef: 'k1', header: 'Authorization', prefix: 'Bearer ' }
      },
      pinned: {},
      open: ['title'],
      permission: 'ask'
    },
    {
      id: 'mail',
      label: 'Email it on',
      target: { via: 'google', operation: 'gmail.send' },
      pinned: {},
      open: ['to', 'body'],
      permission: 'ask'
    }
  ]
}

function desk({
  failCreate = false,
  agent = 'claude'
}: { failCreate?: boolean; agent?: Bot['agent'] } = {}) {
  const automations: Automation[] = []
  const saved = new Map<string, string>()
  const store = new StandingInstructionStore(
    () => join(dir, 'instructions.json'),
    () => {}
  )
  const proposals = new StandingInstructionProposals(
    () => join(dir, 'proposals.json'),
    () => {}
  )
  const runtime = {
    automations: () => automations,
    createAutomation: vi.fn(async (input: object) => {
      if (failCreate) {
        throw new Error('Slack has no channel #gone.')
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read.
      const made = { id: `a${automations.length + 1}`, ...input } as Automation
      automations.push(made)
      return made
    }),
    updateAutomation: vi.fn(async (id: string, updates: object) => {
      const index = automations.findIndex((entry) => entry.id === id)
      automations[index] = { ...automations[index], ...updates }
      return automations[index]
    }),
    deleteAutomation: vi.fn(async (id: string) => {
      automations.splice(
        automations.findIndex((entry) => entry.id === id),
        1
      )
      return { removed: true, id }
    })
  }
  const bot = makeTestBot({ id: 'b1', agent, name: 'Pip' })
  const made = new StandingInstructionDesk({
    records: {
      store,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the desk calls only these.
      secrets: {
        save: async (ref: string, key: string) => void saved.set(ref, key),
        has: async (refs: readonly string[]) => new Set(refs.filter((ref) => saved.has(ref))),
        keepOnly: async (refs: ReadonlySet<string>) =>
          [...saved.keys()].filter((ref) => !refs.has(ref)).forEach((ref) => saved.delete(ref))
      } as never
    },
    proposals,
    automations: runtime,
    bot: (id) => (id === 'b1' ? bot : null),
    termsOf: async () => terms,
    tryNow: vi.fn(async () => {}),
    now: () => 1000
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: termsOf above ignores it.
  const propose = (changes?: string) => made.propose('b1', 'chat', {} as StandingDraft, changes)
  return { made, propose, automations, store, proposals, saved }
}

const asked = terms.steps.map(({ id }) => ({ id, permission: 'ask' as const }))

describe('StandingInstructionDesk', () => {
  it('gives no permission until the owner confirms, then watches with the first three asking', async () => {
    const { made, propose, store, automations } = desk()
    const { id } = await propose()
    expect(store.all()).toEqual([])
    const confirmed = await made.confirm(id, asked, { k1: ' secret ' })
    expect(confirmed).toMatchObject({ enabled: true, trialLeft: 3, revision: 1 })
    expect(automations).toEqual([
      expect.objectContaining({ enabled: true, standingInstructionId: confirmed.id })
    ])
    await expect(made.confirm(id, asked, {})).rejects.toThrow('already')
    expect(store.all()).toHaveLength(1)
  })

  it('will not start without the key a step needs, and forgets the key with its instruction', async () => {
    const { made, propose, store, saved } = desk()
    const { id } = await propose()
    await expect(made.confirm(id, asked, { other: 'x' })).rejects.toThrow('api.example.com')
    expect(store.all()).toEqual([])
    const confirmed = await made.confirm(id, asked, { k1: 'secret' })
    expect(saved.get('k1')).toBe('secret')
    await made.remove(confirmed.id)
    expect(saved.size).toBe(0)
  })

  it('leaves nothing behind when its trigger is refused, and the card can be used again', async () => {
    const { made, propose, store, proposals } = desk({ failCreate: true })
    const { id } = await propose()
    await expect(made.confirm(id, asked, { k1: 's' })).rejects.toThrow('#gone')
    expect(store.all()).toEqual([])
    expect(proposals.get(id)?.status).toBe('open')
  })

  it('lets email go out alone only to people the owner named', async () => {
    const { made, propose } = desk()
    const { id } = await propose()
    const alone = { id: 'mail', permission: 'do' as const }
    await expect(made.confirm(id, [alone], { k1: 's' })).rejects.toThrow('name the people')
    const confirmed = await made.confirm(id, [{ ...alone, people: ['Dana@Example.com'] }], {
      k1: 's'
    })
    expect(confirmed.steps[1]).toMatchObject({ permission: 'do', people: ['dana@example.com'] })
  })

  it('changes the same instruction, asks for its first three again, and keeps its key', async () => {
    const { made, propose, store, automations } = desk()
    const first = await made.confirm((await propose()).id, asked, { k1: 's' })
    store.trialActionDone(first.id, first.revision)
    const changed = await made.confirm((await propose(first.id)).id, asked, {})
    expect(changed).toMatchObject({ id: first.id, revision: 2, trialLeft: 3 })
    expect(automations).toHaveLength(1)
  })

  it('takes a new key for one it has, and none with a line break', async () => {
    const { made, propose, saved } = desk()
    const { id } = await propose()
    await expect(made.confirm(id, asked, { k1: 'a\nb' })).rejects.toThrow('api.example.com')
    const first = await made.confirm(id, asked, { k1: 'old' })
    const change = await propose(first.id)
    expect(await made.keysToType(change.terms)).toEqual([
      { ref: 'k1', host: 'api.example.com', saved: true }
    ])
    await made.confirm(change.id, asked, { k1: 'new' })
    expect(saved.get('k1')).toBe('new')
  })

  it('leaves a paused instruction paused when its owner saves a change', async () => {
    const { made, propose, automations } = desk()
    const first = await made.confirm((await propose()).id, asked, { k1: 's' })
    await made.setEnabled(first.id, false)
    const changed = await made.confirm((await propose(first.id)).id, asked, {})
    expect(changed.enabled).toBe(false)
    expect(automations[0].enabled).toBe(false)
  })

  it('stops every watcher with one switch', async () => {
    const { made, propose, automations } = desk()
    await made.confirm((await propose()).id, asked, { k1: 's' })
    await made.setAllPaused(true)
    expect(automations[0].enabled).toBe(false)
    await made.setAllPaused(false)
    expect(automations[0].enabled).toBe(true)
  })

  it('makes a lost watcher again at startup', async () => {
    const { made, propose, automations, store } = desk()
    const { id } = await made.confirm((await propose()).id, asked, { k1: 's' })
    automations.length = 0
    await made.reconcile()
    expect(automations).toHaveLength(1)
    expect(store.get(id)?.automationId).toBe(automations[0].id)
    expect(automations[0].enabled).toBe(true)
  })

  it('closes an older card for the same thing', async () => {
    const { made, propose } = desk()
    const older = await propose()
    await propose()
    await expect(made.confirm(older.id, asked, { k1: 's' })).rejects.toThrow('no longer current')
  })
})
