import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { APPS, App } from './apps'
import {
  Browser,
  connect,
  heading,
  hidden,
  MCP,
  startWorld,
  type Person,
  type World
} from './world'

let world: World
let ava: Person
let ben: Person
let gil: Person
let zoe: Person
let acme: string
let birch: string
let handbook: string
let pricing: string
let timeOff: string
let salaries: string
let priceList: string
let long: string

beforeAll(async () => {
  world = await startWorld()
  ;[ava, ben, gil, zoe] = await Promise.all(
    ['ava@acme.test', 'ben@acme.test', 'gil@partner.test', 'zoe@birch.test'].map(world.person)
  )
  acme = await world.organization('Acme', 'acme', ava)
  birch = await world.organization('Birch', 'birch', zoe)
  await world.join(ava, acme, ben, 'member')
  await world.join(ava, acme, gil, 'guest')
  await world.join(zoe, birch, ben, 'member')
  const folder = async (who: Person, org: string, name: string) =>
    (await world.kb(who, 'POST', `/orgs/${org}/folders`, { parentId: null, name })).id as string
  handbook = await folder(ava, acme, 'Handbook')
  pricing = await folder(ava, acme, 'Pricing')
  const board = await folder(ava, acme, 'Board')
  await world.kb(ava, 'POST', `/orgs/${acme}/items/${board}/access/restrict`, {})
  timeOff = await world.upload(
    ava,
    acme,
    handbook,
    'time-off.md',
    '# Time off\n\nEveryone gets twenty five vacation days a year.'
  )
  salaries = await world.upload(
    ava,
    acme,
    board,
    'salaries.md',
    '# Salaries\n\nSalary bands: 90,000.'
  )
  priceList = await world.upload(
    ava,
    acme,
    pricing,
    'prices.md',
    '# Prices\n\nThe brand package costs 18,400.'
  )
  long = await world.upload(
    ava,
    acme,
    handbook,
    'manual.md',
    Array.from(
      { length: 60 },
      (_, n) => `# Chapter ${n}\n\nKeyword${n} ${`Sentence about subject ${n}. `.repeat(60)}`
    ).join('\n\n')
  )
  const north = await folder(zoe, birch, 'North')
  await world.upload(zoe, birch, north, 'plan.md', '# Plan\n\nBirch opens a vacation office.')
})
afterAll(() => world?.stop())

const raw = (path: string, init: RequestInit = {}) => world.send(MCP + path, init)
const list = (token: string, slug = 'acme') =>
  raw(`/o/${slug}/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  })
const renew = (app: App, name: 'claude' | 'chatgpt' = 'claude') =>
  raw('/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: app.saved!.refresh_token!,
      client_id: APPS[name].id
    }).toString()
  })

describe('while it is off', () => {
  it('lets nobody sign in, and says the same for an organization that does not exist', async () => {
    const pages = []
    for (const slug of ['acme', 'nobody']) {
      const app = new App(world.send, 'claude', `${MCP}/o/${slug}/mcp`)
      const browser = new Browser(world)
      const sent = await browser.open(await app.start())
      expect(sent.status).toBe(302)
      expect(new URL(sent.location!).pathname).toMatch(/^\/connect\/[0-9a-f-]{36}$/)
      const page = await browser.signIn(ben.email, new URL(sent.location!).pathname)
      expect([page.status, heading(page.text)]).toEqual([404, 'This sign-in is not available'])
      pages.push(page.text)
    }
    // Apart from the id of the sign-in itself.
    const plain = pages.map((text) => text.replace(/\/connect\/[0-9a-f-]{36}/g, ''))
    expect(plain[0]).toBe(plain[1])
    const kept = await world.db.query('select 1 from octotek_kb_private.outside_sign_ins')
    expect(kept.rows).toEqual([])
  })

  it('lets an owner ask, staff allow it, and the owner switch it on', async () => {
    const owner = new Browser(world)
    await owner.signIn(ava.email)
    const page = await owner.open('/company/acme/ai-access')
    expect(page.text).toContain('Request access')
    expect(page.text).not.toContain(MCP)
    await owner.open('/company/acme/ai-access/request', { note: 'We use Claude' })
    expect((await owner.open('/company/acme/ai-access')).text).toContain('Requested')
    await world.staffSwitch(acme, true)
    expect((await owner.open('/company/acme/ai-access')).text).not.toContain(MCP)
    await owner.open('/company/acme/ai-access/on', {})
    await world.staffSwitch(birch, true)
    await world.rpc(zoe, 'octotek_kb_outside_update', { p_org: birch, p_on: true })
    expect((await owner.open('/company/acme/ai-access')).text).toContain(`${MCP}/o/acme/mcp`)
  })
})

describe('finding the way in', () => {
  it('tells an app where to sign in without naming the organization', async () => {
    const response = await raw('/o/birch/mcp', { method: 'POST', body: '{}' })
    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toContain(
      `${MCP}/.well-known/oauth-protected-resource/o/birch/mcp`
    )
    const details = await (await raw('/.well-known/oauth-protected-resource/o/birch/mcp')).json()
    expect(details).toMatchObject({
      resource: `${MCP}/o/birch/mcp`,
      resource_name: 'Pintella™ Knowledge'
    })
    const server = await (await raw('/.well-known/oauth-authorization-server')).json()
    expect(server).toMatchObject({
      issuer: MCP,
      client_id_metadata_document_supported: true,
      code_challenge_methods_supported: ['S256']
    })
    expect(JSON.stringify(server)).not.toContain('/o/')
  })

  it('explains itself to a person who opens the address in a browser', async () => {
    const page = await new Browser(world).open(`${MCP}/o/acme/mcp`)
    expect([page.status, heading(page.text)]).toEqual([200, 'This address is for AI apps'])
  })
})

describe('what strangers can send', () => {
  const ask = (changes: Record<string, string> = {}) =>
    `/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: APPS.claude.id,
      redirect_uri: APPS.claude.back,
      state: 'state-1',
      code_challenge: 'c'.repeat(43),
      code_challenge_method: 'S256',
      resource: `${MCP}/o/acme/mcp`,
      ...changes
    })}`

  it('never makes this service send someone to an address that is not approved', async () => {
    for (const client_id of [APPS.fake.id, 'made-up']) {
      const response = await raw(
        ask({ client_id, redirect_uri: APPS.fake.back, response_type: 'nonsense' })
      )
      expect([response.status, response.headers.get('Location')]).toEqual([403, null])
    }
  })

  it('cannot tell an organization that is on from one that does not exist', async () => {
    const shape = async (slug: string, answer?: string) => {
      const sent = await raw(ask({ resource: `${MCP}/o/${slug}/mcp` }))
      const id = new URL(sent.headers.get('Location')!).pathname.split('/').pop()
      const cookies = sent.headers.getSetCookie()
      const response = answer
        ? await raw(`/connected?request=${id}&${answer}`, {
            headers: { Cookie: cookies.map((line) => line.split(';')[0]).join('; ') }
          })
        : sent
      const plain = (text: string | null) =>
        text?.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/, 'uuid')
      return {
        status: response.status,
        location: plain(response.headers.get('Location')),
        // Names, lengths and settings; the values are random.
        cookies: response.headers.getSetCookie().map((line) => {
          const [, name, value, rest] = /^([^=]+)=([^;]*)(.*)$/.exec(line)!
          return [plain(name)!.replace(/-[0-9a-f]{16}$/, '-hash'), value.length, rest]
        })
      }
    }
    expect((await shape('acme')).status).toBe(302)
    for (const answer of [undefined, 'denied=1', 'code=guess']) {
      expect(await shape('nobody', answer)).toEqual(await shape('acme', answer))
    }
  })

  it('may not register much, or often', async () => {
    const register = (body: object, from: string) =>
      raw('/oauth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': from },
        body: JSON.stringify(body)
      })
    const back = 'http://127.0.0.1/callback'
    const status = async (body: object, from = '192.0.2.1') => (await register(body, from)).status
    expect(await status({ redirect_uris: [back], client_name: 'x'.repeat(8192) })).toBe(413)
    expect(await status({ redirect_uris: Array(11).fill(back) })).toBe(400)
    const statuses = []
    for (let n = 0; n < 21; n += 1) {
      statuses.push(await status({ redirect_uris: [back] }, `2001:db8:1:2::${n}`))
    }
    expect(statuses.slice(0, 20).every((each) => each === 201)).toBe(true)
    expect(statuses.at(-1)).toBe(429)
    const long = new URLSearchParams({ refresh_token: 'x'.repeat(16 * 1024) })
    expect((await raw('/oauth/token', { method: 'POST', body: long })).status).toBe(413)
  })

  it('discovery answers HEAD and OPTIONS too', async () => {
    const status = async (method: string) =>
      (await raw('/.well-known/oauth-authorization-server', { method })).status
    expect([await status('HEAD'), await status('OPTIONS')]).toEqual([200, 204])
  })
})

describe('connecting and reading', () => {
  it.each([
    ['claude', false],
    ['claude', true],
    ['chatgpt', false],
    ['chatgpt', true],
    ['registered', false]
  ] as const)('%s (newest protocol: %s) signs in, searches and reads', async (name, modern) => {
    const { app, returned, browser } = await connect(world, name, ben.email, { modern })
    expect(returned.startsWith(APPS[name].back)).toBe(true)
    expect(new URL(returned).searchParams.get('state')).toBe('state-1')
    const { tools } = await (await app.open()).listTools()
    expect(tools.map((tool) => tool.name)).toEqual(['search', 'fetch'])
    expect(tools.every((tool) => tool.annotations?.readOnlyHint && tool.outputSchema)).toBe(true)
    const found = await app.call('search', { query: 'vacation days' })
    const [best] = found.structuredContent.results
    expect(best).toMatchObject({ id: timeOff, title: 'time-off.md', folder: 'Handbook' })
    const read = await app.call('fetch', { id: best.id })
    expect(read.structuredContent.text).toContain('twenty five vacation days')
    const source = await browser.open(best.url)
    expect([source.status, source.text.includes('twenty five vacation days')]).toEqual([200, true])
  })

  it('reads a long file in parts, starting near what was found', async () => {
    const { app } = await connect(world, 'claude', ben.email)
    let id: string | undefined = long
    let text = ''
    let parts = 0
    while (id) {
      const part: any = (await app.call('fetch', { id })).structuredContent
      text += part.text
      id = part.metadata.next
      parts += 1
    }
    expect(parts).toBeGreaterThan(1)
    for (let n = 0; n < 60; n += 1) {
      expect(text.split(`Keyword${n} `).length, `chapter ${n}`).toBe(2)
    }
    const found = await app.call('search', { query: 'Keyword55' })
    const hit = found.structuredContent.results[0]
    expect(hit.id).toMatch(new RegExp(`^${long}:\\d+$`))
    const near = (await app.call('fetch', { id: hit.id })).structuredContent
    expect(near.text).toContain('Keyword55 ')
    expect(near.metadata.beginning).toBe(long)
  })

  it('shows source links only after a sign-in, with the person’s own access', async () => {
    const stranger = new Browser(world)
    const link = `/company/acme/source/${salaries}?at=0`
    expect((await stranger.open(link)).location).toContain('/company/login?next=')
    await stranger.signIn(ben.email)
    expect((await stranger.open(link)).status).toBe(404)
    const owner = new Browser(world)
    expect((await owner.signIn(ava.email, link)).text).toContain('Salary bands')
  })
})

describe('what stays closed', () => {
  it('restricted files, other organizations and made-up ids look the same', async () => {
    const { app } = await connect(world, 'claude', ben.email)
    for (const id of [
      salaries,
      handbook,
      '00000000-0000-4000-8000-000000000000',
      'x',
      `${long}:-1`
    ]) {
      const answer = await app.call('fetch', { id })
      expect([id, answer.isError, answer.content[0].text]).toEqual([
        id,
        true,
        'There is no document with that id, or this person cannot see it.'
      ])
    }
    const found = JSON.stringify(
      await app.call('search', { query: 'salary bands vacation office' })
    )
    expect(found).not.toContain('90,000')
    expect(found).not.toContain('Birch')
  })

  it('kept-out departments, at once and even for the owner', async () => {
    const { app, browser } = await connect(world, 'claude', ava.email)
    expect((await app.call('fetch', { id: priceList })).isError).toBeFalsy()
    const settings = { keptOut: pricing }
    await browser.open('/company/acme/ai-access/settings', settings)
    expect((await app.call('fetch', { id: priceList })).isError).toBe(true)
    const found = await app.call('search', { query: 'brand package costs' })
    expect(JSON.stringify(found)).not.toContain('18,400')
    expect((await app.call('fetch', { id: salaries })).isError).toBeFalsy()
  })

  it('a ticket for one organization is refused at another, for someone in both', async () => {
    const { app } = await connect(world, 'claude', ben.email)
    const token = app.saved!.access_token
    expect((await list(token)).status).toBe(200)
    expect((await list(token, 'birch')).status).toBe(401)
    // Relabeling the ticket does not help either.
    expect((await list(token.replace(/^acme/, 'birch'), 'birch')).status).toBe(401)
  })

  it('guests, strangers and fake apps', async () => {
    await expect(connect(world, 'claude', gil.email)).rejects.toThrow('You cannot connect this app')
    await expect(connect(world, 'claude', zoe.email)).rejects.toThrow(
      'This sign-in is not available'
    )
    await expect(connect(world, 'fake', ben.email)).rejects.toThrow('This app is not approved')
    await expect(connect(world, 'fakeReturningToClaude', ben.email)).rejects.toThrow(
      'This app is not approved'
    )
    await expect(
      new App(world.send, 'registeredFake', `${MCP}/o/acme/mcp`).start()
    ).rejects.toThrow()
  })

  it('apps on a computer until the organization allows them, never under a claimed name', async () => {
    await expect(connect(world, 'claudeCode', ben.email)).rejects.toThrow(
      'You cannot connect this app'
    )
    const owner = new Browser(world)
    await owner.signIn(ava.email)
    await owner.open('/company/acme/ai-access/settings', {
      local: '1',
      wasKeptOut: pricing,
      keptOut: pricing
    })
    const { app, consent } = await connect(world, 'claudeCode', ben.email)
    expect(heading(consent)).toContain('an app on this computer')
    expect(consent).toContain('cannot check that')
    expect((await app.call('fetch', { id: timeOff })).isError).toBeFalsy()
  })
})

describe('saying yes', () => {
  const begin = async (browser: Browser) => {
    const app = new App(world.send, 'claude', `${MCP}/o/acme/mcp`)
    const ask = new URL((await browser.open(await app.start())).location!).pathname
    return { app, ask }
  }

  it('works only in the browser that started, and once', async () => {
    const attacker = new Browser(world)
    const { ask } = await begin(attacker)
    const victim = new Browser(world)
    const consent = await victim.signIn(ben.email, ask)
    const form = { person: hidden(consent.text, 'person'), decision: 'allow' }
    const allowed = await victim.open(ask, form)
    // The code lands in the victim's browser, which has no part in the attacker's sign-in.
    expect(heading((await victim.handBack(allowed.text)).text)).toBe(
      'This sign-in is no longer valid'
    )

    const { browser, handBack } = await connect(world, 'claude', ben.email)
    expect(heading((await browser.handBack(handBack)).text)).toBe('This sign-in is no longer valid')
  })

  it('refuses a made-up code and a person who changed meanwhile', async () => {
    const browser = new Browser(world)
    const { ask } = await begin(browser)
    const consent = await browser.signIn(ben.email, ask)
    const changed = await browser.open(ask, { person: ava.id, decision: 'allow' })
    expect(new URL(changed.location!).pathname).toBe(ask)
    expect(hidden(consent.text, 'person')).toBe(ben.id)
    const id = ask.split('/').pop()
    const guess = await browser.open(`${MCP}/connected?request=${id}&code=guess`)
    expect(heading(guess.text)).toBe('This sign-in is no longer valid')
  })

  it('tells the app when the person says no', async () => {
    const browser = new Browser(world)
    const { ask } = await begin(browser)
    await browser.signIn(ben.email, ask)
    const denied = await browser.handBack((await browser.open(ask, { decision: 'deny' })).text)
    const back = new URL(denied.location!)
    expect(back.origin + back.pathname).toBe(APPS.claude.back)
    expect(back.searchParams.get('error')).toBe('access_denied')
    expect(back.searchParams.get('state')).toBe('state-1')
  })
})

describe('ending access', () => {
  it('a live connection renews its ticket', async () => {
    const { app } = await connect(world, 'claude', ben.email)
    const renewed = await renew(app)
    expect(renewed.status).toBe(200)
    expect((await list(((await renewed.json()) as any).access_token)).status).toBe(200)
  })

  it('a disconnect in the console counts on the next request and cannot be waited out', async () => {
    const { app, browser } = await connect(world, 'chatgpt', ben.email)
    expect((await list(app.saved!.access_token)).status).toBe(200)
    const page = await browser.open('/company/acme/ai-access')
    const id = page.text.match(/ChatGPT[\s\S]*?name="connection" value="([^"]+)"/)![1]
    await browser.open('/company/acme/ai-access/disconnect', { connection: id })
    expect((await list(app.saved!.access_token)).status).toBe(401)
    const renewal = await renew(app, 'chatgpt')
    expect([renewal.status, ((await renewal.json()) as any).error]).toEqual([400, 'invalid_grant'])
    await connect(world, 'chatgpt', ben.email)
  })

  it('someone an owner disconnected cannot connect again until the owner allows it', async () => {
    const max = await world.person('max@acme.test')
    await world.join(ava, acme, max, 'member')
    const { app } = await connect(world, 'claude', max.email)
    const owner = new Browser(world)
    await owner.signIn(ava.email)
    const { connections } = (await world.rpc(ava, 'octotek_kb_outside_get', { p_org: acme })) as any
    const { id } = connections.find((one: any) => one.email === max.email)
    await owner.open('/company/acme/ai-access/disconnect', { connection: id })
    expect((await list(app.saved!.access_token)).status).toBe(401)
    await expect(connect(world, 'claude', max.email)).rejects.toThrow('You cannot connect this app')
    await expect(connect(world, 'chatgpt', max.email)).rejects.toThrow(
      'You cannot connect this app'
    )
    await owner.open('/company/acme/ai-access/unblock', { person: max.id })
    await connect(world, 'claude', max.email)
  })

  it('a suspended organization pauses its apps, and they carry on afterwards', async () => {
    const { app } = await connect(world, 'claude', ben.email)
    const status = (value: string) =>
      world.db.query('update public.octotek_orgs set status = $2 where id = $1', [acme, value])
    await status('suspended')
    try {
      expect((await app.call('search', { query: 'vacation' })).isError).toBe(true)
      expect((await renew(app)).status).toBe(503)
    } finally {
      await status('active')
    }
    expect((await renew(app)).status).toBe(200)
  })

  it('leaving the organization ends it', async () => {
    const kim = await world.person('kim@acme.test')
    await world.join(ava, acme, kim, 'member')
    const { app } = await connect(world, 'claude', kim.email)
    expect((await list(app.saved!.access_token)).status).toBe(200)
    await world.rpc(ava, 'octotek_org_member_set_status', {
      p_org: acme,
      p_user: kim.id,
      p_status: 'removed'
    })
    expect((await list(app.saved!.access_token)).status).toBe(401)
  })

  it('staff switching off during use ends everything for good, for that organization alone', async () => {
    const here = (await connect(world, 'claude', ben.email)).app
    const there = (await connect(world, 'claude', ben.email, { slug: 'birch' })).app
    const client = await here.open()
    expect(
      (await client.callTool({ name: 'search', arguments: { query: 'vacation' } })).isError
    ).toBeFalsy()
    await world.staffSwitch(acme, false)
    await expect(
      client.callTool({ name: 'search', arguments: { query: 'vacation' } })
    ).rejects.toThrow()
    expect((await list(here.saved!.access_token)).status).toBe(401)
    const renewal = await renew(here)
    expect([renewal.status, ((await renewal.json()) as any).error]).toEqual([400, 'invalid_grant'])
    expect((await list(there.saved!.access_token, 'birch')).status).toBe(200)
    await expect(connect(world, 'claude', ben.email)).rejects.toThrow(
      'This sign-in is not available'
    )

    await world.staffSwitch(acme, true)
    await world.rpc(ava, 'octotek_kb_outside_update', { p_org: acme, p_on: true })
    expect((await list(here.saved!.access_token)).status).toBe(401)
    await connect(world, 'claude', ben.email)
  })
})

describe('limits and records', () => {
  it('stops a connection at 60 uses a minute', async () => {
    const lee = await world.person('lee@acme.test')
    await world.join(ava, acme, lee, 'member')
    const client = await (await connect(world, 'claude', lee.email)).app.open()
    const answers = []
    for (let n = 0; n < 62; n += 1) {
      answers.push(await client.callTool({ name: 'search', arguments: { query: 'vacation' } }))
    }
    expect(answers.slice(0, 30).some((answer) => answer.isError)).toBe(false)
    expect(answers.at(-1)!.isError).toBe(true)
  })

  it('answers many searches sent at the same moment', async () => {
    const kim = await world.person('kim@acme.test')
    await world.join(ava, acme, kim, 'member')
    const { app } = await connect(world, 'claude', kim.email)
    const search = (id: number) =>
      raw('/o/acme/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${app.saved!.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name: 'search', arguments: { query: 'vacation days' } }
        })
      })
    const answers = await Promise.all(Array.from({ length: 20 }, (_, id) => search(id)))
    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 200))
    for (const answer of answers) {
      expect(await answer.text()).toContain('time-off.md')
    }
  })

  it('leaves a readable trail for the owner', async () => {
    const owner = new Browser(world)
    await owner.signIn(ava.email)
    const page = await owner.open('/company/acme/audit')
    expect(page.text).toContain('connected Claude to Knowledge')
    expect(page.text).toContain('stopped outside AI apps')
  })
})
