import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestBot } from './core/bot.test-fixture'
import type { StandingInstruction } from '../../shared/bots/standing-instruction'
import { StandingDraftSchema } from '../../shared/bots/standing-instruction-proposal'
import { keysOf, standingTermsOf, type StandingTermsDeps } from './standing-instruction-terms'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: no target here reads more.
const bot = makeTestBot({ id: 'b1', name: 'Pip' })

let slug = 'NOTION_ADD_ROW'
beforeEach(() => {
  slug = 'NOTION_ADD_ROW'
})
const notion = {
  slug: 'NOTION_ADD_ROW',
  description: 'Adds a row',
  toolkit: { slug: 'notion' },
  input_parameters: {
    type: 'object',
    properties: { database: { type: 'string' }, title: { type: 'string', maxLength: 5 } },
    required: ['database']
  },
  tags: []
}
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these calls are all a proposal makes.
const deps = {
  mcp: { servers: async () => ({ cwd: '/', servers: [] }) },
  composio: {
    withKey: async (call: (api: unknown) => unknown) =>
      call({ send: async () => ({ ...notion, slug }) }),
    sessionOf: async () => 's'
  }
} as unknown as StandingTermsDeps

const emailed = {
  kind: 'event',
  triggers: [{ id: 't', source: 'gmail', event: 'new_email', from: ['billing.com'] }]
}
const hourly = { kind: 'schedule', rrule: 'FREQ=HOURLY', dtstart: 0, timezone: 'UTC' }

const terms = (over: object, before?: StandingInstruction) =>
  standingTermsOf(
    deps,
    bot,
    StandingDraftSchema.parse({
      name: 'File invoices',
      words: 'Add each invoice to Notion',
      watch: emailed,
      steps: [step({})],
      ...over
    }),
    before
  )
const step = (over: object) => ({
  id: 'add',
  label: 'Add a row',
  target: { via: 'composio', tool: 'NOTION_ADD_ROW' },
  set: { database: 'db1' },
  open: ['title'],
  ...over
})

describe('standingTermsOf', () => {
  it('holds a step to the tool as it is now, and shows the run what each open field takes', async () => {
    const [made] = (await terms({})).steps
    expect(made).toMatchObject({
      target: { via: 'composio', toolkit: 'notion', definitionHash: expect.any(String) },
      pinned: { database: 'db1' },
      fields: { title: { type: 'string', maxLength: 5 } },
      permission: 'ask'
    })
  })

  it('names a field the tool has not got, and one it needs', async () => {
    await expect(terms({ steps: [step({ open: ['titel'] })] })).rejects.toThrow('titel')
    await expect(terms({ steps: [step({ set: {} })] })).rejects.toThrow('needs database')
  })

  it('tells the owner when a lookup may change things', async () => {
    slug = 'NOTION_GET_ROW'
    expect((await terms({ reads: [step({ id: 'look' })] })).reads[0].mayChange).toBe(true)
  })

  it.each(['NOTION_ADD_ROW', 'GMAIL_GET_AND_FORWARD', 'DB_QUERY'])(
    'takes no lookup from a tool that may change things by its name: %s',
    async (name) => {
      slug = name
      await expect(terms({ reads: [step({ id: 'look' })] })).rejects.toThrow('"steps"')
    }
  )

  it('fills in the event only where an event that has one starts it', async () => {
    const reply = step({
      target: { via: 'google', operation: 'gmail.draft' },
      set: { replyTo: '{{event}}' },
      open: ['body']
    })
    expect((await terms({ steps: [reply] })).steps[0].pinned).toEqual({ replyTo: '{{event}}' })
    await expect(terms({ steps: [reply], watch: hourly })).rejects.toThrow('{{event}}')
  })

  it('never takes a key from the chat, and keeps a saved one to its own address', async () => {
    const api = (origin: string, extra = {}) =>
      step({
        target: { via: 'http', origin, path: '/rows', method: 'POST', auth: {}, ...extra },
        set: {}
      })
    await expect(
      terms({
        steps: [
          api('https://a.example.com', {
            headers: { 'X-Api-Key': 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }
          })
        ]
      })
    ).rejects.toThrow('types the key on the card')
    const first = await terms({ steps: [api('https://a.example.com')] })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only its steps' keys are read.
    const before = { ...first } as StandingInstruction
    const same = await terms({ steps: [api('https://a.example.com')] }, before)
    expect(keysOf(same)).toEqual(keysOf(first))
    const moved = await terms({ steps: [api('https://b.example.com')] }, before)
    expect(keysOf(moved)[0].ref).not.toBe(keysOf(first)[0].ref)
  })

  it('refuses to send alone to people the card does not name', async () => {
    const send = step({
      target: { via: 'google', operation: 'gmail.send' },
      set: {},
      open: ['to', 'body'],
      permission: 'do'
    })
    await expect(terms({ steps: [send] })).rejects.toThrow('"add": To send without asking')
  })
})
