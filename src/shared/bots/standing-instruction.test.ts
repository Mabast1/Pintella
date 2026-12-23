import { describe, expect, it } from 'vitest'
import {
  ownerCheckReason,
  mergedStepInput,
  StandingInstructionSchema,
  stepInputError,
  type StandingStep
} from './standing-instruction'

const notion: StandingStep = {
  id: 's1',
  label: 'Add it to Invoices in Notion',
  target: {
    via: 'mcp',
    serverId: 'notion',
    tool: 'create-page',
    definitionHash: 'abc'
  },
  pinned: { database: 'Invoices' },
  open: ['title', 'body'],
  permission: 'do'
}

function send(patch: Partial<StandingStep> = {}): StandingStep {
  return {
    id: 's2',
    label: 'Send it to the bookkeeper',
    target: { via: 'google', operation: 'gmail.send' },
    pinned: { to: ['books@example.com'] },
    open: ['subject', 'body'],
    people: ['books@example.com'],
    permission: 'do',
    ...patch
  }
}

function instruction(steps: StandingStep[], patch: Record<string, unknown> = {}) {
  return {
    id: 'i1',
    botId: 'b1',
    name: 'File invoices',
    words: 'When an invoice arrives, file it',
    watch: { kind: 'schedule', rrule: 'FREQ=HOURLY', dtstart: 0, timezone: 'UTC' },
    reads: [],
    steps,
    revision: 1,
    enabled: true,
    automationId: null,
    confirmedAt: 1,
    trialLeft: 3,
    ...patch
  }
}

const parses = (value: unknown) => StandingInstructionSchema.safeParse(value).success

describe('stepInputError', () => {
  it('accepts only the fields the card left open', () => {
    expect(stepInputError(notion, { title: 'A', body: 'B' })).toBeNull()
    expect(stepInputError(notion, { database: 'Other' })).toContain('database')
    expect(stepInputError(notion, { title: 'A', parent: 'x' })).toContain('parent')
  })

  it('refuses names that reach the object prototype', () => {
    expect(stepInputError(notion, JSON.parse('{"__proto__":{"database":"x"}}'))).not.toBeNull()
  })

  it('keeps the pinned values when merging', () => {
    expect(mergedStepInput(notion, { title: 'A' })).toEqual({ database: 'Invoices', title: 'A' })
  })
})

describe('StandingInstructionSchema', () => {
  it('takes a pinned step that runs alone', () => {
    expect(parses(instruction([notion, send()]))).toBe(true)
  })

  it('refuses sending email alone with nobody named, and allows it when it asks', () => {
    expect(parses(instruction([send({ people: undefined })]))).toBe(false)
    expect(parses(instruction([send({ people: undefined, permission: 'ask' })]))).toBe(true)
  })

  it('refuses a field that is both pinned and open', () => {
    expect(parses(instruction([{ ...notion, open: ['database'] }]))).toBe(false)
  })

  it('refuses a step that runs alone while the run picks who gets it', () => {
    const mail: StandingStep = {
      ...notion,
      target: {
        via: 'composio',
        toolkit: 'outlook',
        tool: 'OUTLOOK_SEND_EMAIL',
        definitionHash: 'h'
      },
      pinned: {},
      open: ['to_email', 'body']
    }
    expect(parses(instruction([mail]))).toBe(false)
    expect(parses(instruction([{ ...mail, permission: 'ask' }]))).toBe(true)
  })

  it('refuses a chat post alone without a pinned place', () => {
    const post: StandingStep = {
      ...notion,
      target: { via: 'connector', source: 'slack', verb: 'post' },
      pinned: {},
      open: ['text']
    }
    expect(parses(instruction([post]))).toBe(false)
    expect(parses(instruction([{ ...post, pinned: { ref: 'slack:T1:C1' } }]))).toBe(true)
  })

  it('refuses tools that run other tools, code or a shell', () => {
    for (const tool of ['COMPOSIO_MULTI_EXECUTE_TOOL', 'COMPOSIO_REMOTE_BASH_TOOL']) {
      const step = {
        ...notion,
        permission: 'ask' as const,
        target: { via: 'composio' as const, toolkit: 'composio', tool, definitionHash: 'h' }
      }
      expect(parses(instruction([step]))).toBe(false)
    }
  })

  it('keeps an API step on https and on its own path', () => {
    const http = (origin: string, path = '/v1/items') => ({
      ...notion,
      target: { via: 'http' as const, method: 'POST' as const, origin, path }
    })
    expect(parses(instruction([http('https://api.example.com')]))).toBe(true)
    expect(parses(instruction([http('http://api.example.com')]))).toBe(false)
    expect(parses(instruction([http('https://user:pw@api.example.com')]))).toBe(false)
    expect(parses(instruction([http('https://api.example.com', '//evil.example/x')]))).toBe(false)
  })

  it('never lets a read change anything', () => {
    const read = (target: unknown) =>
      instruction([notion], { reads: [{ id: 'r1', label: 'Read', target, pinned: {}, open: [] }] })
    expect(parses(read({ via: 'google', operation: 'gmail.read' }))).toBe(true)
    expect(parses(read({ via: 'google', operation: 'gmail.modify' }))).toBe(false)
    expect(parses(read({ via: 'connector', source: 'slack', verb: 'post' }))).toBe(false)
    expect(
      parses(read({ via: 'http', method: 'POST', origin: 'https://a.example', path: '/' }))
    ).toBe(false)
  })

  it('refuses two steps with one id', () => {
    expect(parses(instruction([notion, { ...send(), id: 's1' }]))).toBe(false)
  })
})

describe('ownerCheckReason', () => {
  it('asks when a value the run wrote names who gets it, however deep', () => {
    expect(ownerCheckReason(notion, { title: 'A' })).toBeNull()
    expect(
      ownerCheckReason(notion, { body: { message: { recipients: ['x@example.com'] } } })
    ).not.toBeNull()
  })

  it('asks before inviting someone the card does not name', () => {
    const invite: StandingStep = {
      ...send(),
      target: { via: 'google', operation: 'calendar.create' },
      pinned: {},
      open: ['title', 'with']
    }
    expect(
      ownerCheckReason(invite, { title: 'Call', with: ['Books <Books@Example.com>'] })
    ).toBeNull()
    expect(ownerCheckReason(invite, { title: 'Call', with: ['eve@example.com'] })).not.toBeNull()
    expect(
      ownerCheckReason(invite, { with: ['books@example.com <eve@example.com>'] })
    ).not.toBeNull()
  })
})
