import { describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import type { StandingInstruction, StandingWatch } from '../../shared/bots/standing-instruction'
import {
  changeStandingAutomation,
  createStandingAutomation,
  type StandingAutomationRuntime,
  syncStandingAutomations,
  withoutStandingAutomations
} from './standing-instruction-automations'

const automation = (over: Partial<Automation>): Automation =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guards read only these fields.
  ({ id: 'a1', name: 'A', enabled: true, standingInstructionId: 's1', ...over }) as Automation

const instruction = (over: Partial<StandingInstruction>): StandingInstruction =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guards read only these fields.
  ({ id: 's1', automationId: 'a1', enabled: true, ...over }) as StandingInstruction

function fakeRuntime(automations: Automation[]) {
  return {
    automations: () => automations,
    createAutomation: vi.fn(async () => automation({ id: 'new' })),
    updateAutomation: vi.fn(async () => automation({})),
    deleteAutomation: vi.fn(async (id: string) => ({ removed: true, id }))
  } satisfies StandingAutomationRuntime
}

const store = (list: StandingInstruction[], { paused = false, readable = true } = {}) => ({
  readable: () => readable,
  paused: () => paused,
  get: (id: string) => list.find((entry) => entry.id === id) ?? null
})

const hook = (textContains?: string): StandingWatch => ({
  kind: 'event',
  triggers: [
    { id: '', source: 'webhook', event: 'call', rev: 0, ...(textContains ? { textContains } : {}) }
  ]
})

describe('the watcher of a standing instruction', () => {
  it('starts switched off, so nothing runs before the instruction is saved', async () => {
    const runtime = fakeRuntime([])
    await createStandingAutomation(
      runtime,
      { id: 'b1', agent: 'claude' },
      { id: 's1', name: 'File invoices', watch: hook() }
    )
    expect(runtime.createAutomation).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false, standingInstructionId: 's1' })
    )
  })

  it("keeps the webhook's address when its filters change", async () => {
    const saved = automation({
      on: [{ id: 'webhook:h1', source: 'webhook', event: 'call', rev: 4 }]
    })
    const runtime = fakeRuntime([saved])
    await changeStandingAutomation(runtime, 'a1', hook(), { name: 'N', watch: hook('paid') })
    expect(runtime.updateAutomation).toHaveBeenCalledWith(
      'a1',
      expect.objectContaining({
        on: [expect.objectContaining({ id: 'webhook:h1', rev: 4, textContains: 'paid' })]
      })
    )
  })

  it('leaves the trigger alone when only the steps changed', async () => {
    const runtime = fakeRuntime([automation({})])
    await changeStandingAutomation(runtime, 'a1', hook(), { name: 'N', watch: hook() })
    expect(runtime.updateAutomation).toHaveBeenCalledWith('a1', { name: 'N' })
  })

  it('switches off with the one switch, and removes a watcher left without an instruction', async () => {
    const runtime = fakeRuntime([
      automation({}),
      automation({ id: 'a2', standingInstructionId: 'gone' }),
      automation({ id: 'mine', standingInstructionId: undefined })
    ])
    await syncStandingAutomations(runtime, store([instruction({})], { paused: true }))
    expect(runtime.updateAutomation.mock.calls).toEqual([['a1', { enabled: false }]])
    expect(runtime.deleteAutomation.mock.calls).toEqual([['a2']])
  })

  it('removes nothing while the instructions cannot be read', async () => {
    const runtime = fakeRuntime([automation({})])
    await syncStandingAutomations(runtime, store([], { readable: false }))
    expect(runtime.deleteAutomation).not.toHaveBeenCalled()
  })

  it('stays out of the automation list', () => {
    const listed = withoutStandingAutomations({
      automations: [automation({}), automation({ id: 'mine', standingInstructionId: undefined })],
      items: [
        { automationId: 'a1', selector: { kind: 'self' } },
        { automationId: 'mine', selector: { kind: 'self' } }
      ]
    })
    expect(listed.automations.map(({ id }) => id)).toEqual(['mine'])
    expect(listed.items.map(({ automationId }) => automationId)).toEqual(['mine'])
  })
})
