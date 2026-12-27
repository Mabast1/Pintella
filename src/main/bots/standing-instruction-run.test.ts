import { expect, it, vi } from 'vitest'
import { makeTestBot } from './core/bot.test-fixture'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import type { StandingInstruction } from '../../shared/bots/standing-instruction'
import type { StandingLogEntry } from '../../shared/bots/standing-instruction-log-entry'
import type { StandingAnswer, StandingRun } from './standing-instruction-actions'
import { runStandingInstruction, standingEventValue } from './standing-instruction-run'

const bot = makeTestBot({ id: 'bot-1', name: 'Mia' })
const instruction: StandingInstruction = {
  id: 'file-invoices',
  botId: 'bot-1',
  name: 'File invoices',
  words: 'File every invoice in Notion',
  watch: { kind: 'schedule', rrule: 'FREQ=HOURLY', dtstart: 0, timezone: 'UTC' },
  reads: [
    {
      id: 'find',
      label: 'Search email',
      target: { via: 'google', operation: 'gmail.search' },
      pinned: { limit: 5 },
      open: ['query']
    }
  ],
  steps: [
    {
      id: 'file',
      label: 'Add a row',
      target: { via: 'mcp', serverId: 'notion', tool: 'add', definitionHash: 'h' },
      pinned: {},
      open: ['title'],
      permission: 'do'
    }
  ],
  revision: 1,
  enabled: true,
  automationId: 'a-1',
  confirmedAt: 0,
  trialLeft: 0
}
const email: AutomationRunEvent = {
  triggerId: 't',
  source: 'gmail',
  event: 'new_email',
  key: 'gmail:owner@example.com:abc1',
  subject: 'gmail:thread:t1',
  occurredAt: 0,
  actor: 'Books',
  text: 'snippet',
  google: { account: 'owner@example.com', ref: 'gmail:thread:t1' }
}

function harness(
  replies: string[],
  answer: StandingAnswer = { status: 'done', summary: 'Done' },
  told: StandingAnswer = { status: 'told', summary: '' }
) {
  const said: string[] = []
  const lines: StandingLogEntry[] = []
  let current: StandingInstruction | null = instruction
  const act = vi.fn(
    async (_run: StandingRun, _id: string, _input: object, _item?: string) => answer
  )
  const read = vi.fn(async (_bot: string, _read: unknown, _input: Record<string, unknown>) => ({
    body: 'Total 40'
  }))
  const deps = {
    store: { get: () => current, paused: () => false },
    log: { append: (line: StandingLogEntry) => void lines.push(line), read: () => lines },
    actions: { act, tell: () => told },
    read,
    now: () => 0
  }
  const run = (event?: AutomationRunEvent, started = { manual: false, due: 0 }) =>
    runStandingInstruction(
      deps,
      { bot, instruction, runId: 'run-1', event, ...started },
      {
        say: async (text) => {
          said.push(text)
          return replies.shift() ?? '{"done":true}'
        }
      }
    )
  return { run, said, lines, act, read, remove: () => (current = null) }
}

it('reads, acts and finishes, each through the app', async () => {
  const { run, said, act, read, lines } = harness([
    '{"read":[{"id":"find","input":{"query":"invoice"}}]}',
    '```json\n{"act":[{"id":"file","input":{"title":"40"},"item":"m1"}],"done":true}\n```'
  ])
  expect(await run()).toMatchObject({ ok: true, counts: { done: 1 } })
  expect(read.mock.calls[0][2]).toEqual({ query: 'invoice', limit: 5 })
  expect(said[1]).toContain('Total 40')
  expect(act.mock.calls[0].slice(1)).toEqual(['file', { title: '40' }, 'm1'])
  expect(JSON.stringify(lines)).not.toContain('Total 40')
  expect(lines.map(({ result }) => result)).toEqual(['read', 'ended'])
})

it('reads the email that started it in full, from the account it came on', async () => {
  const { run, said, read } = harness([
    '{"read":[{"id":"find","input":{"query":"x"}}]}',
    '{"done":true}'
  ])
  await run(email)
  expect(read.mock.calls[0][2]).toEqual({ ref: 'gmail:thread:t1', account: 'owner@example.com' })
  expect(said[0]).toContain('Total 40')
  expect(read.mock.calls[1][2]).toMatchObject({ account: 'owner@example.com' })
  expect(standingEventValue(email)).toBe('gmail:msg:abc1')
})

it('never reads what the owner did not confirm', async () => {
  const { run, said, read } = harness([
    '{"read":[{"id":"drive","input":{}},{"id":"find","input":{"query":"a","limit":500}}]}'
  ])
  await run()
  expect(read).not.toHaveBeenCalled()
  expect(said[1]).toContain('never confirmed')
  expect(said[1]).toContain('fixed on the card')
})

it('stops reading once the owner removes the instruction', async () => {
  const { run, read, remove } = harness(['{"read":[{"id":"find","input":{"query":"a"}}]}'])
  remove()
  expect(await run()).toMatchObject({ ok: false })
  expect(read).not.toHaveBeenCalled()
})

it('lets a run that thought it was finished see a step that failed', async () => {
  const { run, said } = harness(['{"act":[{"id":"file","input":{"title":"40"}}],"done":true}'], {
    status: 'failed',
    summary: 'No such page'
  })
  await run()
  expect(said[1]).toContain('No such page')
})

it('hears why a line for the owner was not passed on', async () => {
  const { run, said } = harness(
    ['{"tell":[{"text":"Ada ordered","item":"Ada"}],"done":true}'],
    undefined,
    { status: 'refused', summary: 'Already told about "Ada"' }
  )
  expect(await run()).toMatchObject({ ok: true, counts: { told: 0 } })
  expect(said[1]).toContain('Already told about "Ada"')
})

it('ends a run that keeps answering in prose', async () => {
  const { run, said } = harness(['Sure!', 'All filed.'])
  expect(await run()).toMatchObject({ ok: false })
  expect(said).toHaveLength(2)
})

it('takes no more turns once the owner removes the instruction', async () => {
  const { run, said, remove, act } = harness(['{"act":[{"id":"file"}]}', '{"done":true}'])
  act.mockImplementation(async () => {
    remove()
    return { status: 'done', summary: 'Done' }
  })
  expect(await run()).toMatchObject({ ok: false })
  expect(said).toHaveLength(1)
})

it('never leaves a run to weigh the clock against a time its owner named', async () => {
  const tried = harness([])
  await tried.run(undefined, { manual: true, due: 0 })
  expect(tried.said[0]).toContain('your owner pressed "Try it now"')

  const late = harness([])
  await late.run(undefined, { manual: false, due: -6 * 60 * 60 * 1000 })
  expect(late.said[0]).toContain(`its schedule, due ${new Date(-6 * 60 * 60 * 1000).toString()}`)
  for (const { said } of [tried, late]) {
    expect(said[0]).toContain('Never skip or wait because of the time of day.')
    expect(said[0]).not.toContain('First decide whether this is')
  }
})
