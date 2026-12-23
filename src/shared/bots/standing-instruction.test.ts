import { describe, expect, it } from 'vitest'
import { onlyToPeople } from './standing-instruction-alone'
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
  it('refuses a value of another kind than the app takes, and leaves the rest alone', () => {
    const typed = {
      ...notion,
      open: ['title', 'body', 'amount'],
      fields: { title: { type: 'string' }, amount: { type: ['integer', 'null'] }, body: {} }
    }
    expect(stepInputError(typed, { title: 'A', amount: 4, body: { any: 1 } })).toBeNull()
    expect(stepInputError(typed, { amount: null })).toBeNull()
    expect(stepInputError(typed, { title: { text: 'A' } })).toContain('"title" must be text')
    expect(stepInputError(typed, { amount: 4.5 })).toContain('"amount" must be a whole number')
  })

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

describe('onlyToPeople', () => {
  it.each([
    '"<eve@evil.example>" <dana@example.com>, eve@evil.example',
    'eve@evil.example, Dana <dana@example.com>',
    '<eve@evil.example> <dana@example.com>',
    'Dana <dana@example.com',
    ''
  ])('takes no comfort in a named address beside another: %s', (entry) => {
    expect(onlyToPeople(['dana@example.com'], [entry])).toBe(false)
  })

  it('knows a named person by the address alone', () => {
    expect(onlyToPeople(['dana@example.com'], ['"Lee, Dana" <Dana@Example.com>'])).toBe(true)
  })
})

describe('a step that would run alone while the run picks where it goes', () => {
  const step = (target: StandingStep['target'], open: string[], pinned = {}) =>
    parses(instruction([{ ...notion, target, open, pinned }]))
  const composio = (tool: string): StandingStep['target'] => ({
    via: 'composio',
    toolkit: 'app',
    tool,
    definitionHash: 'h'
  })
  const http = (path: string): StandingStep['target'] => ({
    via: 'http',
    method: 'POST',
    origin: 'https://api.example.com',
    path
  })

  it('refuses sharing a file with whoever the run names', () => {
    expect(step(composio('GOOGLEDRIVE_ADD_FILE_SHARING_PREFERENCE'), ['email_address'])).toBe(false)
    expect(step(composio('DRIVE_CREATE_PERMISSION'), ['emailAddress', 'role'])).toBe(false)
    expect(step(composio('ZOOM_ADD_REGISTRANT'), ['email'])).toBe(false)
  })

  it("keeps an address that is only a record's own field", () => {
    expect(step(composio('HUBSPOT_CREATE_CONTACT'), ['email', 'firstname'])).toBe(true)
  })

  it('refuses an API address the run fills in, and takes a fixed one', () => {
    expect(step(http('/v1/lists/{list}/items'), ['list', 'name'])).toBe(false)
    expect(step(http('/v1/lists/{list}/items'), ['name'], { list: 'l1' })).toBe(true)
  })

  it.each(['docs.append', 'sheets.append', 'sheets.upsert'] as const)(
    'refuses %s into a file the run picks',
    (operation) => {
      const target = { via: 'google' as const, operation }
      expect(step(target, ['ref'])).toBe(false)
      expect(step(target, [], { ref: 'drive:f1' })).toBe(true)
    }
  )
})

it('keeps line breaks out of what goes in front of an API key', () => {
  const auth = (prefix: string) =>
    instruction([
      {
        ...notion,
        target: {
          via: 'http',
          method: 'POST',
          origin: 'https://api.example.com',
          path: '/v1/rows',
          auth: { secretRef: 'k', header: 'Authorization', prefix }
        }
      }
    ])
  expect(parses(auth('Token '))).toBe(true)
  expect(parses(auth('Token\n'))).toBe(false)
})

it('may have no step at all, for an owner who only wants to hear about something', () => {
  expect(parses(instruction([]))).toBe(true)
})
