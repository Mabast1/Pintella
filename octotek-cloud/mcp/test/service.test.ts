import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { visitorOf } from '../src/limits'
import { CLAUDE, CLAUDE_BACK, MCP, PORTAL, startService } from './service'

let log: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const title = async (response: Response) => /<h1>(.*?)<\/h1>/.exec(await response.text())?.[1]
const UNKNOWN = { resource: `${MCP}/o/nobody/mcp` }
const APP = { redirect_uris: ['https://chatgpt.com/connector/oauth/abc'] }
const LOCAL = 'http://127.0.0.1:4000/callback'

describe('starting a sign-in', () => {
  it('never sends anyone to an address that is not approved', async () => {
    const service = startService()
    // Registered before the rules, so the library itself would send errors there.
    service.kept.set('client:old', {
      value: JSON.stringify({
        clientId: 'old',
        redirectUris: ['https://evil.example/callback'],
        tokenEndpointAuthMethod: 'none'
      })
    })
    const response = await service.authorize({
      client_id: 'old',
      redirect_uri: 'https://evil.example/callback',
      response_type: 'nonsense'
    })
    expect([response.status, response.headers.get('Location')]).toEqual([403, null])
    expect(await title(response)).toBe('This app is not approved')
  })

  it('still tells an approved app what is wrong with its request', async () => {
    const response = await startService().authorize({ response_type: 'nonsense' })
    expect(response.headers.get('Location')).toContain(`${CLAUDE_BACK}?error=unsupported`)
  })

  it('checks the app, then the organization, before it fetches anything', async () => {
    const service = startService()
    await service.authorize({ client_id: 'https://evil.example/client.json' })
    expect(service.asked).toEqual([])
    await service.authorize()
    expect(service.asked.slice(0, 2)).toEqual(['org', 'document'])
  })

  it('answers alike for an organization that is unknown or off, and stores nothing', async () => {
    const service = startService()
    const shape = async (changes: Record<string, string>, answer?: string) => {
      const before = service.asked.length
      const sent = await service.authorize(changes)
      const response = answer ? await service.comeBack(sent, answer) : sent
      const plain = (text: string) =>
        text
          .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'uuid')
          .replace(/-[0-9a-f]{16}=/g, '-hash=')
          .replace(/=[0-9a-f]{64};/g, '=binding;')
          .replace(/=[\w-]{43};/g, '=state;')
      return {
        status: response.status,
        headers: [...response.headers].map(([name, value]) => [name, plain(value)]),
        text: await response.text(),
        asked: service.asked.slice(before)
      }
    }
    const unknown = await shape(UNKNOWN)
    expect(service.kept.size).toBe(1)
    expect([...service.kept.keys()][0]).toMatch(/^cimd/)
    expect(unknown.headers).toContainEqual(['location', `${PORTAL}/connect/uuid`])
    expect(unknown).toEqual(await shape({}))
    expect([...service.kept.keys()].some((key) => key.startsWith('transaction:'))).toBe(true)
    service.knowledge.finish.mockResolvedValue({ ok: false, error: 'sign_in_not_found' })
    for (const answer of ['denied=1', 'code=guess']) {
      expect(await shape(UNKNOWN, answer)).toEqual(await shape({}, answer))
    }
    for (const [name, value] of [
      ['code_challenge', ''],
      ['response_type', 'x'],
      ['client_id', 'none']
    ]) {
      expect(await shape({ ...UNKNOWN, [name]: value })).toEqual(await shape({ [name]: value }))
    }
  })

  it('takes a no back to the app with a long state', async () => {
    const service = startService()
    const state = `a;b, "c" ${'{"x":1}'.repeat(140)}`
    const sent = await service.authorize({ state })
    const sizes = sent.headers.getSetCookie().map((cookie) => cookie.length)
    expect(Math.max(...sizes)).toBeLessThan(4096)
    const back = new URL((await service.comeBack(sent, 'denied=1')).headers.get('Location')!)
    expect(back.origin + back.pathname).toBe(CLAUDE_BACK)
    expect(back.searchParams.get('error')).toBe('access_denied')
    expect(back.searchParams.get('state')).toBe(state)
  })

  it('says what to do when a registration was never used and is gone', async () => {
    const service = startService()
    const response = await service.authorize({ client_id: 'forgotten', redirect_uri: LOCAL })
    expect(response.status).toBe(400)
    expect(await title(response)).toBe('This app has to be added again')
  })

  it('lasts 10 minutes, like the saved request', async () => {
    const service = startService()
    const cookies = (await service.authorize()).headers.getSetCookie()
    expect(cookies).toHaveLength(3)
    expect(cookies.every((cookie) => cookie.includes('Max-Age=600'))).toBe(true)
    expect(await (await service.send('/connected')).text()).toContain('longer than 10 minutes')
  })

  it('says so when an owner or admin ended the person’s access', async () => {
    const service = startService()
    service.knowledge.finish.mockResolvedValue({ ok: false, error: 'outside_blocked' })
    const response = await service.comeBack(await service.authorize(), 'code=yes')
    const text = await response.text()
    expect(response.status).toBe(403)
    expect(text).toContain('An owner or admin of the organization has ended your access')
    expect(text).toContain('ask them to allow it again')
  })
})

describe('registering an app', () => {
  it('refuses a long body, whatever length it claims', async () => {
    const service = startService()
    const long = JSON.stringify({ ...APP, client_name: 'x'.repeat(8 * 1024) })
    expect((await service.register(long)).status).toBe(413)
    const stream = new ReadableStream({
      start(controller) {
        for (let at = 0; at < long.length; at += 1000) {
          controller.enqueue(new TextEncoder().encode(long.slice(at, at + 1000)))
        }
        controller.close()
      }
    })
    const lying = await service.send('/oauth/register', {
      method: 'POST',
      body: stream,
      headers: { 'Content-Type': 'application/json', 'Content-Length': '10' }
    })
    expect(lying.status).toBe(413)
    expect(service.kept.size).toBe(0)
    expect((await service.register(JSON.stringify(APP))).status).toBe(201)
  })

  it('refuses more than 10 return addresses, and any that is not approved', async () => {
    const service = startService()
    const some = (count: number) => Array.from({ length: count }, (_, n) => `${LOCAL}/${n}`)
    const status = async (redirect_uris: string[]) =>
      (await service.register(JSON.stringify({ redirect_uris }))).status
    expect(await status(some(10))).toBe(201)
    expect(await status(some(11))).toBe(400)
    expect(await status([...some(1), 'https://evil.example/callback'])).toBe(400)
    expect(service.kept.size).toBe(1)
  })

  it('explains a refusal in the plain characters the standard allows', async () => {
    const response = await startService().register(
      JSON.stringify({ redirect_uris: ['https://evil.example/callback'] })
    )
    const { error_description: text } = (await response.json()) as { error_description: string }
    expect(text).toMatch(/^[\x20-\x21\x23-\x5b\x5d-\x7e]+$/)
    expect(text).not.toContain('Pintella')
  })

  it('forgets an app nobody signs in with after a week, and keeps one in use', async () => {
    const service = startService()
    const response = await service.register(
      JSON.stringify({ redirect_uris: [LOCAL], token_endpoint_auth_method: 'none' })
    )
    const { client_id: id } = (await response.json()) as { client_id: string }
    expect(service.kept.get(`client:${id}`)?.seconds).toBe(7 * 86_400)
    await service.connect({ client_id: id, redirect_uri: LOCAL })
    expect(service.kept.get(`client:${id}`)?.seconds).toBe(90 * 86_400)
  })

  it('tells an app with a secret how long it lasts once in use', async () => {
    const made: any = await (await startService().register(JSON.stringify(APP))).json()
    expect(made.client_secret).toBeTruthy()
    expect(made.client_secret_expires_at - Date.now() / 1000).toBeGreaterThan(89 * 86_400)
  })
})

describe('limits', () => {
  it('gives registering and signing in a smaller allowance, per address', async () => {
    const service = startService({ signIns: 2 })
    expect((await service.register(JSON.stringify(APP))).status).toBe(201)
    expect((await service.authorize()).status).toBe(302)
    expect((await service.authorize()).status).toBe(429)
    expect((await service.register(JSON.stringify(APP))).status).toBe(429)
    expect((await service.authorize({}, '192.0.2.2')).status).toBe(302)
    expect((await service.send('/.well-known/oauth-authorization-server')).status).toBe(200)
  })

  it.each([
    ['192.0.2.1', '192.0.2.1'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:DB8:1:2::9', '2001:db8:1:2::/64'],
    ['2001:0db8:0001:0002::', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64']
  ])('counts %s as %s', (address, key) => {
    expect(visitorOf(new Request(MCP, { headers: { 'CF-Connecting-IP': address } }))).toBe(key)
  })

  it('a real ticket pays for itself, in requests and renewals', async () => {
    const service = startService({ visitors: 6 })
    const ticket = await service.connect()
    const { used } = service.env.VISITORS
    const before = used.get('192.0.2.1')
    expect((await service.mcp(ticket.access_token, 'tools/list')).status).toBe(200)
    expect((await service.renew(ticket.refresh_token)).status).toBe(200)
    expect(used.get('192.0.2.1')).toBe(before)
    // One connection cannot take more than its own share either.
    const answers = []
    for (let n = 0; n < 6; n += 1) {
      answers.push((await service.mcp(ticket.access_token, 'tools/list')).status)
    }
    expect(answers.at(-1)).toBe(429)
    expect((await service.authorize()).status).toBe(302)
  })

  it('made-up tickets use up their sender’s allowance before any other work', async () => {
    const service = startService({ visitors: 3 })
    const fake = (n: number) =>
      `acme.${crypto.randomUUID()}:${String(n).padStart(16, 'g')}:${'s'.repeat(32)}`
    const statuses = []
    for (let n = 0; n < 4; n += 1) {
      statuses.push((await service.mcp(fake(n), 'tools/list', {}, '192.0.2.9')).status)
    }
    expect(statuses).toEqual([401, 401, 401, 429])
    expect((await service.renew(fake(9), '192.0.2.9')).status).toBe(429)
    expect(service.asked).toEqual([])
  })

  it('refuses a long request for a ticket', async () => {
    const service = startService()
    expect((await service.form({ code: 'x'.repeat(16 * 1024) })).status).toBe(413)
    expect((await service.form({ code: 'x' })).status).toBe(401)
  })
})

describe('discovery', () => {
  it.each([
    ['GET', 200],
    ['HEAD', 200],
    ['OPTIONS', 204],
    ['POST', 405]
  ])('%s is %i', async (method, status) => {
    const service = startService()
    const response = await service.send('/.well-known/oauth-authorization-server', { method })
    expect(response.status).toBe(status)
    const text = await response.text()
    expect(text.includes('"issuer"')).toBe(method === 'GET')
    expect(text).not.toContain('protected_resources')
  })
})

describe('when something is wrong', () => {
  const UNAVAILABLE = 'Knowledge is not available right now. Try again in a minute.'

  it('tools answer in plain sentences, and the log has the code alone', async () => {
    const service = startService()
    const { access_token: ticket } = await service.connect()
    const search = () => service.tool(ticket, 'search', { query: 'secret plans' })
    service.knowledge.search.mockRejectedValue(new Error('upstream_404_42883'))
    expect(await search()).toEqual({ isError: true, text: UNAVAILABLE })
    expect(log).toHaveBeenLastCalledWith('mcp', 'tool', 'upstream_404_42883')
    service.knowledge.search.mockRejectedValue(new Error('No answer for "secret plans"'))
    expect(await search()).toEqual({ isError: true, text: UNAVAILABLE })
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret')
    service.knowledge.search.mockResolvedValue({ ok: false, error: 'something_new' })
    expect(await search()).toEqual({ isError: true, text: UNAVAILABLE })
    expect(log).toHaveBeenLastCalledWith('mcp', 'tool', 'something_new')
    service.knowledge.search.mockResolvedValue({ ok: false, error: 'daily_limit' })
    expect((await search()).text).toContain('daily limit')
    service.knowledge.read.mockRejectedValue(new Error('upstream_500'))
    const id = crypto.randomUUID()
    expect((await service.tool(ticket, 'fetch', { id })).text).toBe(UNAVAILABLE)
  })

  it('a suspended organization keeps its apps connected, and they can say why', async () => {
    const service = startService()
    const { access_token: ticket } = await service.connect()
    service.knowledge.check.mockResolvedValue({ ok: false, error: 'org_suspended' })
    expect((await service.mcp(ticket, 'tools/list')).status).toBe(200)
    const answer = await service.tool(ticket, 'search', { query: 'x' })
    expect(answer.isError).toBe(true)
    expect(answer.text).toContain('This organization is suspended for now')
    expect(service.knowledge.search).not.toHaveBeenCalled()
    service.knowledge.check.mockResolvedValue({ ok: true })
    service.knowledge.search.mockResolvedValue({ ok: false, error: 'org_suspended' })
    expect((await service.tool(ticket, 'search', { query: 'x' })).text).toBe(answer.text)
  })

  it.each([
    ['suspended', async () => ({ ok: false, error: 'org_suspended' })],
    ['an unknown answer', async () => ({ ok: false, error: 'something_new' })],
    [
      'an outage',
      async () => {
        throw new Error('upstream_503')
      }
    ]
  ])('a renewal fails for now, and works later: %s', async (_, check) => {
    const service = startService()
    const ticket = await service.connect()
    service.knowledge.check.mockImplementation(check)
    const refused = await service.renew(ticket.refresh_token)
    expect([refused.status, refused.headers.get('Retry-After')]).toEqual([503, '60'])
    expect(await refused.json()).toMatchObject({ error: 'temporarily_unavailable' })
    service.knowledge.check.mockResolvedValue({ ok: true })
    expect((await service.renew(ticket.refresh_token)).status).toBe(200)
  })

  it('an outage does not make an app sign in again, but a connection that ended does', async () => {
    const service = startService()
    const ticket = await service.connect()
    service.knowledge.check.mockRejectedValue(new Error('upstream_503'))
    const outage = await service.mcp(ticket.access_token, 'tools/list')
    expect(outage.status).toBe(503)
    expect(await outage.json()).toMatchObject({ error_description: UNAVAILABLE })
    service.knowledge.check.mockResolvedValue({ ok: false, error: 'connection_ended' })
    expect((await service.mcp(ticket.access_token, 'tools/list')).status).toBe(401)
    const ended = await service.renew(ticket.refresh_token)
    expect([ended.status, await ended.json()]).toMatchObject([400, { error: 'invalid_grant' }])
    expect([...service.kept.keys()].some((key) => key.startsWith('grant:'))).toBe(false)
  })
})
