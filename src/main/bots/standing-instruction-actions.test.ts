import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  EVENT_VALUE,
  STANDING_LIMITS,
  type StandingInstruction,
  type StandingStep
} from '../../shared/bots/standing-instruction'
import {
  StandingInstructionActions,
  type StandingOutcome,
  type StandingRun,
  TRIED_EVENT
} from './standing-instruction-actions'
import { StandingInstructionLog } from './standing-instruction-log'
import { StandingInstructionStore } from './standing-instruction-store'

const DAY = 24 * 60 * 60 * 1000
const archive: StandingStep = {
  id: 'archive',
  label: 'Archive it',
  target: { via: 'google', operation: 'gmail.modify' },
  pinned: { refs: [EVENT_VALUE], remove: ['inbox'] },
  open: [],
  permission: 'do'
}
const page: StandingStep = {
  id: 'page',
  label: 'Add it to Invoices',
  target: { via: 'mcp', serverId: 'notion', tool: 'create-page', definitionHash: 'h' },
  pinned: { database: 'Invoices' },
  open: ['title'],
  permission: 'do'
}
const mail: StandingStep = {
  id: 'mail',
  label: 'Send it on',
  target: { via: 'google', operation: 'gmail.send' },
  pinned: { to: ['books@example.com'] },
  open: ['body'],
  people: ['books@example.com'],
  permission: 'do'
}

let dir: string
let now: number
let performed: { step: string; input: Record<string, unknown>; hold: boolean }[]
let outcome: () => Promise<StandingOutcome>
let store: StandingInstructionStore
let log: StandingInstructionLog
let actions: StandingInstructionActions

function open(): void {
  store = new StandingInstructionStore(
    () => join(dir, 'i.json'),
    () => {}
  )
  log = new StandingInstructionLog(
    () => join(dir, 'l.jsonl'),
    () => now
  )
  actions = new StandingInstructionActions({
    store,
    log,
    now: () => now,
    perform: async (_botId, step, input, { hold }) => {
      performed.push({ step: step.id, input, hold })
      return outcome()
    },
    sendDraft: async (_botId, draftRef) => {
      performed.push({ step: 'send-draft', input: { draftRef }, hold: false })
      return { status: 'done', summary: 'Sent' }
    }
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'standing-'))
  now = 100 * DAY
  performed = []
  outcome = async () => ({ status: 'done', summary: 'Done' })
  open()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function add(patch: Partial<StandingInstruction> = {}): StandingInstruction {
  const instruction: StandingInstruction = {
    id: 'i1',
    botId: 'b1',
    name: 'File invoices',
    words: 'File invoices',
    watch: { kind: 'schedule', rrule: 'FREQ=HOURLY', dtstart: 0, timezone: 'UTC' },
    reads: [],
    steps: [archive, page, mail],
    revision: 1,
    enabled: true,
    automationId: null,
    confirmedAt: 1,
    trialLeft: 0,
    ...patch
  }
  store.add(instruction)
  return instruction
}

const run = (patch: Partial<StandingRun> = {}): StandingRun => ({
  runId: 'r1',
  instructionId: 'i1',
  revision: 1,
  occasion: 'gmail:1',
  cause: 'An email from Dana',
  eventValue: 'gmail:msg:1',
  steps: 0,
  reads: 0,
  ...patch
})

describe('a run asking for a step', () => {
  it('performs a confirmed step with the fixed values and the event it started on', async () => {
    add()
    expect((await actions.act(run(), 'archive', {})).status).toBe('done')
    expect(performed).toEqual([
      { step: 'archive', input: { refs: ['gmail:msg:1'], remove: ['inbox'] }, hold: false }
    ])
  })

  it('refuses a step that is not on the card, and a value the owner fixed', async () => {
    add()
    expect((await actions.act(run(), 'delete-all', {})).status).toBe('refused')
    expect((await actions.act(run(), 'page', { database: 'Other' })).status).toBe('refused')
    expect(performed).toEqual([])
  })

  it('refuses once the owner switched it off, changed it, removed it or paused all', async () => {
    add()
    store.setPaused(true)
    expect((await actions.act(run(), 'archive', {})).status).toBe('stopped')
    store.setPaused(false)
    store.update('i1', 1, (entry) => ({ ...entry, enabled: false }))
    expect((await actions.act(run({ revision: 2 }), 'archive', {})).status).toBe('stopped')
    store.update('i1', 2, (entry) => ({ ...entry, enabled: true }))
    expect((await actions.act(run(), 'archive', {})).status).toBe('stopped')
    store.remove('i1')
    expect((await actions.act(run({ revision: 3 }), 'archive', {})).status).toBe('stopped')
    expect(performed).toEqual([])
  })

  it('does the same thing for the same event once, also after a restart in the middle', async () => {
    add()
    outcome = () => new Promise(() => {})
    void actions.act(run(), 'page', { title: 'Invoice 7' })
    open()
    const again = await actions.act(run({ runId: 'r2' }), 'page', { title: 'Invoice seven' })
    expect(again.status).toBe('refused')
    expect(performed).toHaveLength(1)
  })

  it('does it for each item an event holds, and once per item across scheduled runs', async () => {
    add()
    const scheduled = (runId: string) => run({ runId, occasion: null, eventValue: undefined })
    await actions.act(scheduled('r1'), 'page', { title: 'A' }, 'invoice-1')
    await actions.act(scheduled('r1'), 'page', { title: 'B' }, 'invoice-2')
    await actions.act(scheduled('r2'), 'page', { title: 'A again' }, 'invoice-1')
    await actions.act(scheduled('r2'), 'page', { title: 'Weekly summary' })
    await actions.act(scheduled('r3'), 'page', { title: 'Weekly summary' })
    expect(performed.map(({ input }) => input.title)).toEqual([
      'A',
      'B',
      'Weekly summary',
      'Weekly summary'
    ])
  })

  it('never repeats a step for one event under another name in a later run', async () => {
    add()
    await actions.act(run(), 'page', { title: 'A' }, 'invoice-7')
    await actions.act(run(), 'page', { title: 'B' }, 'invoice-8')
    const again = await actions.act(run({ runId: 'r2' }), 'page', { title: 'A' }, 'Invoice 7')
    expect(again.status).toBe('refused')
    expect(performed).toHaveLength(2)
  })

  it('fills in the event however deep the owner fixed it', async () => {
    add({ steps: [{ ...page, pinned: { source: { links: [{ url: EVENT_VALUE }] } } }] })
    await actions.act(run(), 'page', { title: 'A' })
    expect(performed[0]?.input.source).toEqual({ links: [{ url: 'gmail:msg:1' }] })
  })

  it('tells nothing once the owner switched it off', () => {
    add()
    store.setPaused(true)
    expect(actions.tell(run(), 'An invoice came').status).toBe('stopped')
    expect(log.read('i1', 5)).toEqual([])
  })

  it('may try again after a failure that changed nothing', async () => {
    add()
    outcome = async () => ({ status: 'failed', summary: 'Notion is down' })
    await actions.act(run(), 'page', { title: 'A' })
    outcome = async () => ({ status: 'done', summary: 'Done' })
    expect((await actions.act(run(), 'page', { title: 'A' })).status).toBe('done')
  })

  it('counts an error with no clear answer as unknown, and never tries it again', async () => {
    add()
    outcome = async () => {
      throw new Error('socket closed')
    }
    expect((await actions.act(run(), 'page', { title: 'A' })).status).toBe('unknown')
    expect((await actions.act(run(), 'page', { title: 'A' })).status).toBe('refused')
  })

  it('stops at the limits for a run and for a day', async () => {
    add()
    const busy = run()
    for (let index = 0; index < STANDING_LIMITS.stepsPerRun; index += 1) {
      await actions.act(busy, 'page', { title: 'A' }, `item-${index}`)
    }
    expect((await actions.act(busy, 'page', { title: 'A' }, 'one-more')).status).toBe('refused')
    for (let index = performed.length; index < STANDING_LIMITS.actionsPerDay; index += 1) {
      await actions.act(run({ occasion: `e${index}` }), 'page', { title: 'A' })
    }
    expect(performed).toHaveLength(STANDING_LIMITS.actionsPerDay)
    expect((await actions.act(run({ occasion: 'last' }), 'page', { title: 'A' })).status).toBe(
      'stopped'
    )
    now += DAY + 1
    expect((await actions.act(run({ occasion: 'last' }), 'page', { title: 'A' })).status).toBe(
      'done'
    )
  })
})

describe('asking the owner', () => {
  it('waits on "Ask me each time" and does exactly what the card shows, once', async () => {
    add({ steps: [{ ...page, permission: 'ask' }] })
    const asked = await actions.act(run(), 'page', { title: 'Invoice 7' })
    expect(asked.status).toBe('waiting')
    expect(performed).toEqual([])
    const [waiting] = log.waiting()
    expect(waiting?.input).toEqual({ database: 'Invoices', title: 'Invoice 7' })
    await Promise.all([actions.approve(waiting!.key), actions.approve(waiting!.key)])
    expect(performed).toEqual([
      { step: 'page', input: { database: 'Invoices', title: 'Invoice 7' }, hold: false }
    ])
  })

  it('lets the owner edit only what was open', async () => {
    add({ steps: [{ ...page, permission: 'ask' }] })
    await actions.act(run(), 'page', { title: 'Invoice 7' })
    const { key } = log.waiting()[0]!
    expect((await actions.approve(key, { database: 'Other' })).status).toBe('refused')
    await actions.approve(key, { title: 'Invoice 8' })
    expect(performed[0]?.input).toEqual({ database: 'Invoices', title: 'Invoice 8' })
  })

  it('asks for the first actions of a new instruction, counting only what the owner approved', async () => {
    add({ steps: [page], trialLeft: 3 })
    await actions.act(run(), 'page', { title: 'A' }, 'a')
    await actions.act(run(), 'page', { title: 'B' }, 'b')
    expect(performed).toEqual([])
    const [first, second] = log.waiting()
    await actions.approve(first!.key)
    actions.skip(second!.key)
    expect(store.get('i1')?.trialLeft).toBe(2)
    expect(log.last(second!.key)?.result).toBe('skipped')
  })

  it('holds an email it must ask about as a draft, and Send sends that draft', async () => {
    add({ steps: [{ ...mail, permission: 'ask' }] })
    outcome = async () => ({ status: 'draft', summary: 'Draft', draftRef: 'gmail:draft:9' })
    expect((await actions.act(run(), 'mail', { body: 'Hi' })).status).toBe('waiting')
    expect(performed[0]?.hold).toBe(true)
    await actions.approve(log.waiting()[0]!.key)
    expect(performed[1]).toMatchObject({ step: 'send-draft', input: { draftRef: 'gmail:draft:9' } })
  })

  it('keeps an approved action waiting when nothing changed, so the owner can press again', async () => {
    add({ steps: [{ ...page, permission: 'ask' }] })
    await actions.act(run(), 'page', { title: 'A' })
    const { key } = log.waiting()[0]!
    outcome = async () => ({ status: 'failed', summary: 'Notion is down' })
    expect((await actions.approve(key)).status).toBe('failed')
    outcome = async () => ({ status: 'done', summary: 'Done' })
    expect((await actions.approve(key)).status).toBe('done')
  })

  it('tells the owner about an "Only tell me" step once, and never does it', async () => {
    add({ steps: [{ ...page, permission: 'tell' }] })
    expect((await actions.act(run(), 'page', { title: 'A' })).status).toBe('told')
    expect(performed).toEqual([])
    expect(log.read('i1', 5)).toEqual([
      expect.objectContaining({
        result: 'told',
        label: page.label,
        input: { database: 'Invoices', title: 'A' }
      })
    ])
    expect((await actions.act(run(), 'page', { title: 'A' })).status).toBe('refused')
  })

  it('asks before anything a try does, since the real run may have done it', async () => {
    add({ steps: [page] })
    const tried = run({ occasion: `${TRIED_EVENT}1` })
    expect((await actions.act(tried, 'page', { title: 'A' })).status).toBe('waiting')
    expect(performed).toEqual([])
  })

  it('lets a waiting action go after 7 days', async () => {
    add({ steps: [{ ...page, permission: 'ask' }] })
    await actions.act(run(), 'page', { title: 'A' })
    const { key } = log.waiting()[0]!
    now += STANDING_LIMITS.waitingDays * DAY + 1
    expect((await actions.approve(key)).status).toBe('refused')
    expect(log.last(key)?.result).toBe('expired')
    expect(performed).toEqual([])
  })

  it('says what was already done for an item, so a second thing named alike is not dropped', async () => {
    add()
    const schedule = { occasion: null }
    await actions.act(run(schedule), 'page', { title: 'Order 1' }, 'Ada')
    const again = await actions.act(
      run({ ...schedule, runId: 'r2' }),
      'page',
      { title: 'Order 2' },
      'Ada'
    )
    expect(again.status).toBe('refused')
    expect(again.summary).toContain('Order 1')
    expect(again.summary).toContain('its own id')
    actions.tell(run(schedule), 'Ada ordered 1', 'Ada')
    expect(actions.tell(run({ ...schedule, runId: 'r2' }), 'Ada ordered 2', 'Ada')).toMatchObject({
      status: 'refused',
      summary: expect.stringContaining('Ada ordered 1')
    })
  })

  it('writes what it stopped to the owner, and tells the run apart from that', async () => {
    add()
    const answer = await actions.act(run(), 'wire-money', {})
    expect(answer.summary).toContain('owner')
    expect(log.read('i1', 1)[0].summary).toBe("You never confirmed this step, so it wasn't done.")
  })

  it('keeps a message until its owner has seen it, and never repeats it after', () => {
    add()
    const schedule = run({ occasion: null })
    actions.tell(schedule, 'Order 7 looks odd', '7')
    const [told] = log.unseen()
    expect(actions.skip(told.key).status).toBe('done')
    expect(log.unseen()).toEqual([])
    expect(actions.tell(run({ occasion: null, runId: 'r2' }), 'Order 7 again', '7').status).toBe(
      'refused'
    )
  })
})
