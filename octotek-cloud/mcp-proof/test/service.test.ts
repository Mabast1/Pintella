import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { App, Browser, connect, hidden, ORIGIN, startService, type Service } from './service'

let service: Service
beforeAll(async () => {
  service = await startService()
}, 60_000)
afterAll(() => service?.dispose())

type Answer = { isError?: boolean; structuredContent?: any; content: any }
const call = async (app: App, name: string, args: Record<string, unknown>) =>
  (await (await app.open()).callTool({ name, arguments: args })) as Answer

const raw = (
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {}
) => service.dispatchFetch(ORIGIN + path, { redirect: 'manual', ...init })

const OPEN_RULES = { do: 'save', on: '1', local: '1', keptOut: 'pricing' }

describe('finding the way in', () => {
  test('an unknown visitor is told where to sign in, per organization', async () => {
    const response = await raw('/o/birch/mcp', { method: 'POST', body: '{}' })
    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toContain(
      `${ORIGIN}/.well-known/oauth-protected-resource/o/birch/mcp`
    )
    const details: any = await (
      await raw('/.well-known/oauth-protected-resource/o/birch/mcp')
    ).json()
    expect(details.resource).toBe(`${ORIGIN}/o/birch/mcp`)
    const server: any = await (await raw('/.well-known/oauth-authorization-server')).json()
    expect(server.client_id_metadata_document_supported).toBe(true)
    expect(server.token_endpoint_auth_methods_supported).toContain('none')
    expect(server.code_challenge_methods_supported).toEqual(['S256'])
    expect((await raw('/o/nobody/mcp')).status).toBe(404)
  })
})

describe('connecting and reading', () => {
  test.each([
    ['claude', false],
    ['claude', true],
    ['chatgpt', false],
    ['chatgpt', true],
    ['claudeCode', false],
    ['registered', false]
  ] as const)('%s (newest protocol: %s) signs in, searches and reads', async (name, modern) => {
    const { app, returned } = await connect(service, name, 'mia', 'acme', modern)
    expect(new URL(returned).searchParams.get('state')).toBe('state-1')
    const { tools } = await (await app.open()).listTools()
    expect(tools.map((tool) => tool.name)).toEqual(['search', 'fetch'])
    expect(
      tools.every((tool) => tool.annotations?.readOnlyHint && tool.title && tool.outputSchema)
    ).toBe(true)
    const found = await call(app, 'search', {
      query: 'How long do clients have to approve a design?'
    })
    const [best] = found.structuredContent.results
    expect(best).toMatchObject({ id: 'design-approval', page: 2 })
    expect(best.url).toBe(`${ORIGIN}/o/acme/source/design-approval?page=2`)
    const read = await call(app, 'fetch', { id: best.id })
    expect(read.structuredContent.text).toContain('five business days')
  })

  test('the source link needs a sign-in and works after it', async () => {
    const browser = new Browser(service)
    const link = '/o/acme/source/design-approval?page=2'
    expect((await browser.open(link)).location).toBe(`/sign-in?next=${encodeURIComponent(link)}`)
    await browser.signIn('mia')
    expect((await browser.open(link)).text).toContain('five business days')
    expect((await browser.open('/o/acme/source/price-list')).status).toBe(404)
  })
})

describe('what stays closed', () => {
  test('restricted, kept-out and other organizations’ files', async () => {
    const mia = (await connect(service, 'claude', 'mia')).app
    const ava = (await connect(service, 'claude', 'ava')).app
    for (const id of ['salaries', 'price-list', 'cold-storage', 'nothing']) {
      const answer = await call(mia, 'fetch', { id })
      expect(answer.isError).toBe(true)
      expect(answer.content[0].text).toBe(
        'There is no document with that id, or this person cannot see it.'
      )
    }
    // Ava can see Pricing in Pintella, and still not through an outside app.
    expect((await call(ava, 'fetch', { id: 'price-list' })).isError).toBe(true)
    expect((await call(ava, 'fetch', { id: 'salaries' })).isError).toBeFalsy()
    const found = await call(ava, 'search', { query: 'brand package discount price list' })
    expect(JSON.stringify(found)).not.toContain('18,400')
  })

  test('a ticket for one organization is refused at the other, for someone in both', async () => {
    const { app } = await connect(service, 'claude', 'omar', 'acme')
    const headers = {
      Authorization: `Bearer ${app.saved!.access_token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream'
    }
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect((await raw('/o/acme/mcp', { method: 'POST', headers, body })).status).toBe(200)
    expect((await raw('/o/birch/mcp', { method: 'POST', headers, body })).status).toBe(401)
  })

  test('someone outside the organization cannot connect', async () => {
    await expect(connect(service, 'claude', 'mia', 'birch')).rejects.toThrow(
      'You cannot connect this'
    )
  })

  test('fake apps are refused before anyone signs in', async () => {
    await expect(connect(service, 'fake', 'mia')).rejects.toThrow('This app is not approved')
    await expect(connect(service, 'fakeReturningToClaude', 'mia')).rejects.toThrow(
      'This app is not approved'
    )
    await expect(new App(service, 'registeredFake').start()).rejects.toThrow()
  })

  test('an app on a computer is never shown under the name it gives', async () => {
    const { page } = await connect(service, 'claudeCode', 'mia')
    expect(page).toContain('Let an app on this computer read')
    expect(page).toContain('that name cannot be checked')
  })
})

describe('the consent page', () => {
  test('canceling, reuse, another browser and switching person', async () => {
    const browser = new Browser(service)
    await browser.signIn('mia')
    const app = new App(service, 'claude')
    const address = await app.start()
    const first = await browser.open(address)
    const form = { handle: hidden(first.text, 'handle'), person: 'mia', decision: 'approve' }

    const stranger = new Browser(service)
    await stranger.signIn('mia')
    expect((await stranger.open('/authorize', form)).status).toBe(400)
    expect((await browser.open('/authorize', form, 'https://evil.example')).status).toBe(403)
    expect((await browser.open('/authorize', { ...form, person: 'ava' })).status).toBe(400)

    expect((await browser.open('/authorize', form)).status).toBe(302)
    expect((await browser.open('/authorize', form)).status).toBe(400)

    const second = await browser.open(address)
    const denied = await browser.open('/authorize', {
      ...form,
      handle: hidden(second.text, 'handle'),
      decision: 'deny'
    })
    expect(new URL(denied.location!).searchParams.get('error')).toBe('access_denied')
  })

  test('sign-in goes back only to this service', async () => {
    const browser = new Browser(service)
    for (const next of ['https://evil.example/', '//evil.example/', '/\\evil.example/']) {
      const response = await browser.open('/sign-in', {
        person: 'mia',
        passcode: 'a-made-up-test-passcode',
        next
      })
      expect(response.location).toBe('/')
    }
  })
})

describe('ending access', () => {
  test('a disconnect counts on the next request, and the ticket cannot be renewed', async () => {
    const { app } = await connect(service, 'claude', 'mia')
    const client = await app.open()
    expect(
      (await client.callTool({ name: 'fetch', arguments: { id: 'time-off' } })).isError
    ).toBeFalsy()

    const owner = new Browser(service)
    await owner.signIn('ava')
    const page = await owner.open('/o/acme/connections')
    const ids = [...page.text.matchAll(/name="id" value="([^"]+)"/g)].map((match) => match[1])
    await owner.open('/o/acme/connections', { do: 'disconnect', id: ids.at(-1)! })

    const token = app.saved!
    const headers = { Authorization: `Bearer ${token.access_token}` }
    expect((await raw('/o/acme/mcp', { method: 'POST', headers, body: '{}' })).status).toBe(401)
    const renewal = await raw('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: token.refresh_token!,
        client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
        resource: `${ORIGIN}/o/acme/mcp`
      }).toString()
    })
    expect(renewal.status).toBe(400)
    expect(((await renewal.json()) as any).error).toBe('invalid_grant')
  })

  test('a live connection renews its ticket', async () => {
    const { app } = await connect(service, 'chatgpt', 'mia')
    const renewal = await raw('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: app.saved!.refresh_token!,
        client_id: 'https://chatgpt.com/oauth/client.json'
      }).toString()
    })
    expect(renewal.status).toBe(200)
  })

  test('the off switch ends connections for good, and only owners reach it', async () => {
    const { app, browser } = await connect(service, 'claude', 'mia')
    expect((await browser.open('/o/acme/connections')).status).toBe(403)
    const owner = new Browser(service)
    await owner.signIn('ava')
    await owner.open('/o/acme/connections', { do: 'save', local: '1', keptOut: 'pricing' })
    const headers = { Authorization: `Bearer ${app.saved!.access_token}` }
    expect((await raw('/o/acme/mcp', { method: 'POST', headers, body: '{}' })).status).toBe(401)
    await expect(connect(service, 'claude', 'mia')).rejects.toThrow('You cannot connect this')
    await owner.open('/o/acme/connections', OPEN_RULES)
    expect((await raw('/o/acme/mcp', { method: 'POST', headers, body: '{}' })).status).toBe(401)
    await connect(service, 'claude', 'mia')
  })

  test('keeping a folder out works for connections that already exist', async () => {
    const { app } = await connect(service, 'claude', 'mia')
    const owner = new Browser(service)
    await owner.signIn('ava')
    await owner.open('/o/acme/connections', { ...OPEN_RULES, keptOut: ['pricing', 'handbook'] })
    expect((await call(app, 'fetch', { id: 'time-off' })).isError).toBe(true)
    await owner.open('/o/acme/connections', OPEN_RULES)
    expect((await call(app, 'fetch', { id: 'time-off' })).isError).toBeFalsy()
  })
})

describe('limits', () => {
  test('one connection stops at 60 uses a minute, another keeps working', async () => {
    const busy = await (await connect(service, 'claude', 'mia')).app.open()
    const other = (await connect(service, 'chatgpt', 'mia')).app
    const answers = []
    for (let n = 0; n < 61; n++) {
      answers.push(await busy.callTool({ name: 'search', arguments: { query: 'time off' } }))
    }
    expect(answers[59].isError).toBeFalsy()
    expect(answers[60].isError).toBe(true)
    expect((await call(other, 'search', { query: 'time off' })).isError).toBeFalsy()
  })

  test('wrong passcodes stop after ten', async () => {
    const browser = new Browser(service)
    const wrong = { person: 'ava', passcode: 'wrong', next: '/' }
    for (let n = 0; n < 10; n++) {
      expect((await browser.open('/sign-in', wrong)).status).toBe(401)
    }
    expect((await browser.open('/sign-in', wrong)).status).toBe(429)
  })
})
