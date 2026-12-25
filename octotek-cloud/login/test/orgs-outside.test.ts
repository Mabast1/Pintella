import { describe, expect, it } from 'vitest'
import { createHandler } from '../src/handler'
import {
  createSupabaseOutsideStore,
  createSupabaseStaffOutsideStore
} from '../src/orgs/outside-store'
import { OrgError, type OutsideAccess, type OutsideStore } from '../src/orgs/types'
import { connectIdOf, safeNext } from '../src/orgs/web-session'
import { UpstreamError, type AuthProvider, type SupabaseSession } from '../src/types'
import { config, fakeAuth, memoryArtifacts, memoryStore } from './fakes'
import { createOrgFakes, type FakeUser } from './orgs-fakes'

const BASE = 'https://login.example.test'
const SIGN_IN = '11111111-1111-4111-8111-111111111111'
const DEPARTMENT = '22222222-2222-4222-8222-222222222222'
const EVIL = '<img src=x onerror=alert(1)>'

function setup({ mcpUrl = 'https://mcp.example.test' } = {}) {
  const fakes = createOrgFakes()
  const owner = fakes.addUser({ email: 'olivia@acme.test', name: 'Olivia Owner' })
  const acme = fakes.seedCompany({ name: 'Acme', slug: 'acme', seats: 9, owner })
  const mia = fakes.addUser({ email: 'mia@acme.test', name: 'Mia' })
  const gus = fakes.addUser({ email: 'gus@partner.test', name: 'Gus' })
  fakes.seedMember(acme.id, mia.id, 'member')
  fakes.seedMember(acme.id, gus.id, 'guest')

  const calls: Array<[string, ...unknown[]]> = []
  const access: OutsideAccess = {
    on: true,
    staffOn: true,
    orgOn: true,
    localOn: false,
    suspended: false,
    blocked: false,
    blockedPeople: [],
    requestedAt: null,
    requestedBy: null,
    departments: [{ id: DEPARTMENT, name: EVIL, keptOut: true }],
    connections: [
      {
        id: SIGN_IN,
        app: 'local',
        clientName: EVIL,
        userId: mia.id,
        email: mia.email,
        createdAt: new Date(fakes.now()).toISOString(),
        lastUsedAt: null,
        expiresAt: new Date(fakes.now() + 1).toISOString(),
        requests: 0,
        blocks: true
      }
    ]
  }
  let refusal: OrgError | null = null
  const did =
    <T>(name: string, value: () => T) =>
    async (_token: string, ...args: unknown[]): Promise<T> => {
      calls.push([name, ...args])
      if (refusal) throw refusal
      return value()
    }
  const outside: OutsideStore = {
    get: async () => access,
    ask: did('ask', () => access),
    update: did('update', () => access),
    disconnect: did('disconnect', () => access),
    unblock: did('unblock', () => access),
    signIn: async (_token, id) => {
      if (id !== SIGN_IN) throw new OrgError('sign_in_not_found')
      return {
        id,
        app: 'local',
        clientName: EVIL,
        returnHost: 'localhost',
        refusal: null,
        orgName: 'Acme',
        keepsSomeOut: true
      }
    },
    approve: did('approve', () => undefined),
    source: did('source', () => ({
      title: EVIL,
      path: ['Handbook'],
      passages: [{ chunkIndex: 0, heading: null, pageFrom: 2, content: EVIL }]
    }))
  }
  const session = (user: FakeUser): SupabaseSession => ({
    accessToken: fakes.tokenFor(user.id),
    refreshToken: `refresh-${user.id}`,
    expiresAt: fakes.now() + 3_600_000,
    user: { id: user.id, email: user.email }
  })
  const auth: AuthProvider = {
    ...fakeAuth(),
    getUser: fakes.getUser,
    async sendEmailCode() {},
    async verifyEmailCode(email) {
      const user = [...fakes.state.users.values()].find((one) => one.email === email)
      if (!user) throw new UpstreamError(403, 'otp_expired')
      return session(user)
    }
  }
  const handle = createHandler({
    config: { ...config, orgsEnabled: true, mcpUrl },
    auth,
    store: memoryStore(),
    artifacts: memoryArtifacts(),
    orgs: { store: fakes.store, staff: fakes.staff, outside },
    now: fakes.now
  })

  async function browser(email: string) {
    const jar = new Map<string, string>()
    async function send(path: string, form?: [string, string][], origin = BASE) {
      const headers = new Headers({ cookie: [...jar].map((pair) => pair.join('=')).join('; ') })
      if (form) {
        headers.set('content-type', 'application/x-www-form-urlencoded')
        headers.set('origin', origin)
      }
      const response = await handle(
        new Request(BASE + path, {
          method: form ? 'POST' : 'GET',
          headers,
          body: form && new URLSearchParams(form).toString()
        })
      )
      for (const line of response.headers.getSetCookie()) {
        const [name, ...rest] = line.split(';')[0].split('=')
        jar.set(name, rest.join('='))
      }
      return {
        status: response.status,
        location: response.headers.get('location'),
        text: await response.text()
      }
    }
    await send('/company/login', [['email', email]])
    await send('/company/verify', [['code', '123456']])
    return send
  }
  return {
    access,
    calls,
    browser,
    owner,
    mia,
    gus,
    refuse: (code: ConstructorParameters<typeof OrgError>[0]) => {
      refusal = new OrgError(code)
    }
  }
}

describe('AI access', () => {
  it('does not exist until the MCP service has an address', async () => {
    const t = setup({ mcpUrl: '' })
    const send = await t.browser(t.owner.email)
    expect((await send('/company/acme')).text).not.toContain('AI access')
    for (const path of [
      '/company/acme/ai-access',
      `/company/acme/source/${SIGN_IN}`,
      `/connect/${SIGN_IN}`
    ]) {
      expect([path, (await send(path)).status]).toEqual([path, 404])
    }
    await send(`/connect/${SIGN_IN}`, [['decision', 'allow']])
    await send('/company/acme/ai-access/request', [['note', '']])
    expect(t.calls).toEqual([])
  })

  it('shows settings to owners, their own apps to members, and nothing to guests', async () => {
    const t = setup()
    const owner = await (await t.browser(t.owner.email))('/company/acme/ai-access')
    expect(owner.text).toContain('https://mcp.example.test/o/acme/mcp')
    expect(owner.text).toContain('Hide from outside apps')
    const member = await (await t.browser(t.mia.email))('/company/acme/ai-access')
    expect(member.text).toContain('Your connected apps')
    expect(member.text).not.toContain('Save settings')
    const guest = await t.browser(t.gus.email)
    expect((await guest('/company/acme/ai-access')).status).toBe(404)
    expect((await guest('/company/acme')).text).not.toContain('AI access')
  })

  it('escapes names that apps and people choose', async () => {
    const t = setup()
    const send = await t.browser(t.owner.email)
    for (const path of [
      '/company/acme/ai-access',
      `/connect/${SIGN_IN}`,
      `/company/acme/source/${DEPARTMENT}?at=0`
    ]) {
      const page = await send(path)
      expect(page.status).toBe(200)
      expect(page.text).toContain('&lt;img')
      expect(page.text).not.toContain(EVIL)
    }
  })

  it('offers only a request while staff have it off, and keeps what was kept out', async () => {
    const t = setup()
    const send = await t.browser(t.owner.email)
    Object.assign(t.access, { on: false, orgOn: false })
    expect((await send('/company/acme/ai-access')).text).toContain(
      `name="keptOut" value="${DEPARTMENT}"`
    )
    Object.assign(t.access, { staffOn: false })
    const page = await send('/company/acme/ai-access')
    expect(page.text).toContain('Request access')
    expect(page.text).not.toContain('Switch on')
    expect(page.text).not.toContain('mcp.example.test')
    await send('/company/acme/ai-access/request', [['note', 'x'.repeat(501)]])
    expect(t.calls).toEqual([])
  })

  it('says so when every department is hidden and apps can find nothing', async () => {
    const t = setup()
    const send = await t.browser(t.owner.email)
    const text = async () => (await send('/company/acme/ai-access')).text
    expect(await text()).toContain('Every department is hidden')
    const other = { id: SIGN_IN, name: 'Company', keptOut: false }
    t.access.departments = [...t.access.departments!, other]
    expect(await text()).toContain('Hide Company')
    expect(await text()).not.toContain('Every department is hidden')
    t.access.departments = []
    expect(await text()).not.toContain('Every department is hidden')
  })

  it('saves settings and refuses what is not from its own form', async () => {
    const t = setup()
    const send = await t.browser(t.owner.email)
    const path = '/company/acme/ai-access/settings'
    await send(path, [['local', '1']], 'https://evil.example')
    await send(path, [['keptOut', 'nonsense']])
    expect(t.calls).toEqual([])
    await send(path, [
      ['local', '1'],
      ['wasKeptOut', SIGN_IN],
      ['keptOut', DEPARTMENT]
    ])
    const change = () => t.calls.at(-1)![2]
    expect(change()).toEqual({ on: null, local: true, keepOut: [DEPARTMENT], letIn: [SIGN_IN] })
    // Nothing touched, nothing sent on: an old page cannot undo what someone else changed.
    await send(path, [
      ['local', '1'],
      ['wasLocal', '1'],
      ['wasKeptOut', DEPARTMENT],
      ['keptOut', DEPARTMENT]
    ])
    expect(change()).toEqual({ on: null, local: null, keepOut: [], letIn: [] })
    await send('/company/acme/ai-access/on', [['keptOut', DEPARTMENT]])
    expect(change()).toEqual({ on: true, local: null, keepOut: [DEPARTMENT], letIn: [] })
    await send('/company/acme/ai-access/off', [])
    expect(change()).toEqual({ on: false, local: null, keepOut: [], letIn: [] })
  })

  it('takes a form with hundreds of departments and changes nothing for one that is too big', async () => {
    const t = setup()
    const send = await t.browser(t.owner.email)
    const path = '/company/acme/ai-access/settings'
    const many = (count: number): [string, string][] =>
      Array.from({ length: count }, (_, index) => [
        'keptOut',
        `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`
      ])
    await send(path, many(500))
    expect((t.calls[0][2] as { keepOut: string[] }).keepOut).toHaveLength(500)
    expect((await send(path, many(4000))).status).toBe(413)
    expect(t.calls).toHaveLength(1)
    // A form that is refused leaves the person signed in.
    expect((await send('/company/sign-out', [['next', 'x'.repeat(200_000)]])).status).toBe(413)
    expect((await send('/company/acme/ai-access')).status).toBe(200)
  })

  it('says that disconnecting someone keeps them out, and lets them back in', async () => {
    const t = setup()
    const send = await t.browser(t.owner.email)
    expect((await send('/company/acme/ai-access')).text).toContain('cannot connect one again until')
    t.access.blockedPeople!.push({
      userId: t.mia.id,
      email: t.mia.email,
      blockedAt: new Date().toISOString(),
      blockedBy: t.owner.email
    })
    expect((await send('/company/acme/ai-access')).text).toContain('Allow again')
    await send('/company/acme/ai-access/unblock', [['person', t.mia.id]])
    expect(t.calls.at(-1)!.slice(0, 3)).toEqual(['unblock', expect.any(String), t.mia.id])
    Object.assign(t.access, { blocked: true, blockedPeople: null })
    const member = await (await t.browser(t.mia.email))('/company/acme/ai-access')
    expect(member.text).toContain('You cannot connect apps')
    expect(member.text).not.toContain('mcp.example.test')
  })

  it('says paused, not switched off, while the organization is suspended', async () => {
    const t = setup()
    Object.assign(t.access, { on: false, suspended: true })
    const page = await (await t.browser(t.owner.email))('/company/acme/ai-access')
    expect(page.text).toContain('Paused')
    expect(page.text).not.toContain('Members can connect one once')
    // Someone can still be disconnected before it resumes, and nobody can connect.
    expect(page.text).toContain('/ai-access/disconnect')
    expect(page.text).not.toContain('mcp.example.test')
  })
})

describe('saying yes to an app', () => {
  it('asks for a sign-in first and comes back to the same question', () => {
    expect(safeNext(`/connect/${SIGN_IN}`)).toBe(`/connect/${SIGN_IN}`)
    for (const next of [
      `/connect/${SIGN_IN}?code=1`,
      '/connect/x',
      '/connect/',
      `/connect/${SIGN_IN}/x`,
      `//connect/${SIGN_IN}`
    ]) {
      expect([next, safeNext(next), connectIdOf(next)]).toEqual([next, null, null])
    }
  })

  it('hands a one-time code back, and gives the database only its hash', async () => {
    const t = setup()
    const send = await t.browser(t.mia.email)
    const page = await send(`/connect/${SIGN_IN}`, [
      ['person', t.mia.id],
      ['decision', 'allow']
    ])
    const code = /&amp;code=([\w-]{43})"/.exec(page.text)?.[1]
    expect(code).toBeTruthy()
    expect(page.text).toContain('content="0;url=https://mcp.example.test/connected?request=')
    expect(t.calls).toEqual([['approve', SIGN_IN, expect.stringMatching(/^[0-9a-f]{64}$/)]])
    expect(JSON.stringify(t.calls)).not.toContain(code)
  })

  it('approves nothing for someone else, from another site, or after a refusal', async () => {
    const t = setup()
    const send = await t.browser(t.mia.email)
    const allow: [string, string][] = [
      ['person', t.mia.id],
      ['decision', 'allow']
    ]
    await send(`/connect/${SIGN_IN}`, [['person', t.owner.id], allow[1]])
    await send(`/connect/${SIGN_IN}`, allow, 'https://evil.example')
    const denied = await send(`/connect/${SIGN_IN}`, [['decision', 'deny']])
    expect(denied.text).toContain('denied=1')
    expect(t.calls).toEqual([])
    t.refuse('outside_off')
    const refused = await send(`/connect/${SIGN_IN}`, allow)
    expect([refused.status, refused.location]).toEqual([303, `/connect/${SIGN_IN}`])
    expect((await send('/connect/33333333-3333-4333-8333-333333333333')).status).toBe(404)
    // A stranger learns no more by answering than by looking.
    const answers = []
    for (const code of ['org_not_found', 'sign_in_not_found'] as const) {
      t.refuse(code)
      answers.push(await send(`/connect/${SIGN_IN}`, allow))
    }
    expect(answers[0].status).toBe(404)
    expect(answers[0]).toEqual(answers[1])
  })
})

describe('the stores', () => {
  it('call people functions as the person and staff functions with the secret key', async () => {
    const seen: Array<[string, string | null, any]> = []
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push([
        String(input).split('/rpc/')[1],
        new Headers(init?.headers).get('authorization'),
        JSON.parse(String(init?.body))
      ])
      return new Response('null', { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const people = createSupabaseOutsideStore(config, fake)
    await people.source('token', 'org', 'item', 7)
    await people.approve('token', 'sign-in', 'hash')
    const staff = createSupabaseStaffOutsideStore(config, fake)
    expect(await staff.requests()).toEqual([])
    await staff.set({ userId: 'u', email: 'e' }, 'org', true)
    expect(seen.map(([name]) => name)).toEqual([
      'octotek_kb_section_read',
      'octotek_kb_outside_approve',
      'octotek_staff_outside_requests',
      'octotek_staff_outside_set'
    ])
    expect(seen[0][1]).toBe('Bearer token')
    expect(seen[0][2]).toMatchObject({ p_chunk_index: 7, p_via: 'console' })
    expect(seen[3][1]).not.toBe('Bearer token')
    expect(seen[3][2]).toEqual({ p_staff_user: 'u', p_staff_email: 'e', p_org: 'org', p_on: true })
  })
})
