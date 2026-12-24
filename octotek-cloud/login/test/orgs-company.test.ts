import { describe, expect, it } from 'vitest'
import { createHandler } from '../src/handler'
import { seal, sha256Hex } from '../src/crypto'
import {
  COMPANY_SESSION_COOKIE,
  COMPANY_SESSION_MAX_MS,
  JOIN_VIEWS_PER_MINUTE
} from '../src/orgs/company-console'
import { safeNext } from '../src/orgs/web-session'
import { UpstreamError, type AuthProvider, type SupabaseSession } from '../src/types'
import { config, fakeAuth, memoryArtifacts, memoryStore } from './fakes'
import { STAFF, createOrgFakes, type FakeUser, type OrgFakes } from './orgs-fakes'

const BASE = 'https://login.example.test'
const HOUR = 3_600_000

type Send = {
  form?: Record<string, string>
  origin?: string | null
  headers?: Record<string, string>
}

function setup(options: { enabled?: boolean } = {}) {
  const fakes = createOrgFakes()
  const sent: string[] = []
  const links: string[] = []
  const session = (user: FakeUser): SupabaseSession => ({
    accessToken: fakes.tokenFor(user.id),
    refreshToken: `refresh-${user.id}`,
    expiresAt: fakes.now() + HOUR,
    user: { id: user.id, email: user.email }
  })
  const byEmail = (email: string) => [...fakes.state.users.values()].find((u) => u.email === email)
  const auth: AuthProvider = {
    ...fakeAuth(),
    getUser: fakes.getUser,
    async sendEmailCode(email, redirectTo) {
      sent.push(email)
      links.push(redirectTo)
    },
    async verifyEmailCode(email, code) {
      const user = byEmail(email)
      if (!user || code !== '123456' || !sent.includes(email)) {
        throw new UpstreamError(403, 'otp_expired')
      }
      return session(user)
    },
    async exchangeOAuthCode(authCode) {
      const user = byEmail(authCode)
      if (!user) throw new UpstreamError(400, 'bad_code')
      return session(user)
    },
    async refresh(token) {
      const user = fakes.state.users.get(token.replace('refresh-', ''))
      if (!user) throw new UpstreamError(400, 'refresh_token_not_found')
      return session(user)
    }
  }
  const handle = createHandler({
    config: { ...config, orgsEnabled: options.enabled ?? true },
    auth,
    store: memoryStore(),
    artifacts: memoryArtifacts(),
    orgs: { store: fakes.store, staff: fakes.staff },
    now: fakes.now
  })
  const owner = fakes.addUser({ email: 'olivia@acme.test', name: 'Olivia Owner' })
  const acme = fakes.seedCompany({ name: 'Acme', slug: 'acme', seats: 5, owner })

  function browser() {
    const jar = new Map<string, string>()
    async function send(path: string, init: Send = {}): Promise<Response> {
      const headers = new Headers(init.headers)
      if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '))
      let body: string | undefined
      if (init.form) {
        headers.set('content-type', 'application/x-www-form-urlencoded')
        body = new URLSearchParams(init.form).toString()
        if (init.origin !== null) headers.set('origin', init.origin ?? BASE)
      }
      const response = await handle(
        new Request(`${BASE}${path}`, { method: init.form ? 'POST' : 'GET', headers, body })
      )
      for (const line of response.headers.getSetCookie()) {
        const [pair] = line.split(';')
        const [name, ...rest] = pair.split('=')
        const value = rest.join('=')
        if (/Max-Age=0\b/.test(line) || !value) jar.delete(name)
        else jar.set(name, value)
      }
      return response
    }
    async function signIn(email: string): Promise<Response> {
      await send('/company/login', { form: { email } })
      return send('/company/verify', { form: { code: '123456' } })
    }
    const text = async (path: string) => (await send(path)).text()
    return { jar, send, signIn, text }
  }

  return { fakes, handle, browser, owner, acme, sent, links }
}

function dump(fakes: OrgFakes): string {
  const { users, tokens, orgs, ...rows } = fakes.state
  return JSON.stringify({ users: [...users], orgs: [...orgs], ...rows })
}

const secretIn = (html: string) => /\/join\/([A-Za-z0-9_-]{32,128})/.exec(html)?.[1]

describe('organization console flag', () => {
  it('is not served unless organizations are enabled', async () => {
    const t = setup({ enabled: false })
    const { secret } = t.fakes.seedInvite(t.acme.id, { email: 'new@acme.test', role: 'member' })
    const b = t.browser()
    for (const path of ['/company', '/company/login', '/company/acme', `/join/${secret}`]) {
      const got = await b.send(path)
      expect([path, got.status, await got.json()]).toEqual([path, 404, { error: 'not_found' }])
    }
    const posted = await b.send('/company/login', { form: { email: t.owner.email } })
    expect(posted.status).toBe(404)
    expect(t.sent).toEqual([])
    const link = await b.send('/v1/desktop/auth/oauth-callback?company=1&code=olivia@acme.test')
    expect(b.jar.has(COMPANY_SESSION_COOKIE)).toBe(false)
    expect(link.status).toBe(410)
  })
})

describe('organization console sessions', () => {
  it('needs a sign-in for every page and sets a locked-down cookie', async () => {
    const t = setup()
    const b = t.browser()
    const away = await b.send('/company/acme/members')
    expect([away.status, away.headers.get('location')]).toEqual([
      303,
      '/company/login?next=%2Fcompany%2Facme%2Fmembers'
    ])
    await b.send('/company/login', {
      form: { email: t.owner.email, next: '/company/acme/members' }
    })
    const done = await b.send('/company/verify', { form: { code: '123456' } })
    expect(done.headers.get('location')).toBe('/company/acme/members')
    const cookie = done.headers
      .getSetCookie()
      .find((c) => c.startsWith(`${COMPANY_SESSION_COOKIE}=`))
    expect(cookie).toMatch(/; Path=\/; Max-Age=604800; Secure; HttpOnly; SameSite=Lax$/)
    const page = await b.send('/company/acme/members')
    expect(page.status).toBe(200)
    expect(page.headers.get('cache-control')).toBe('no-store')
    expect(page.headers.get('referrer-policy')).toBe('no-referrer')
    expect(page.headers.get('x-frame-options')).toBe('DENY')
    const csp = page.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("form-action 'self'")
    expect(csp).not.toContain("script-src 'unsafe-inline'")
    expect(await page.text()).not.toMatch(/\son[a-z]+=/)
  })

  it('rejects a wrong code, a forged cookie and a staff portal cookie', async () => {
    const t = setup()
    const b = t.browser()
    await b.send('/company/login', { form: { email: t.owner.email } })
    expect((await b.send('/company/verify', { form: { code: '000000' } })).status).toBe(400)
    expect(b.jar.has(COMPANY_SESSION_COOKIE)).toBe(false)

    const live = {
      a: t.fakes.tokenFor(t.owner.id),
      r: 'r',
      e: t.fakes.now() + HOUR,
      s: t.fakes.now()
    }
    for (const forged of [
      'not.a.sealed-value',
      seal(JSON.stringify(live), `admin:${config.codeSecret}`),
      seal(JSON.stringify(live), config.codeSecret),
      seal(JSON.stringify(live), 'company:another-secret')
    ]) {
      b.jar.set(COMPANY_SESSION_COOKIE, forged)
      expect((await b.send('/company/acme')).status).toBe(303)
    }
    b.jar.set(COMPANY_SESSION_COOKIE, seal(JSON.stringify(live), `company:${config.codeSecret}`))
    expect((await b.send('/company/acme')).status).toBe(200)
  })

  it('ends after 7 days even while tokens refresh, and at once for a dead token', async () => {
    const t = setup()
    const b = t.browser()
    await b.signIn(t.owner.email)
    t.fakes.advance(6 * 24 * HOUR)
    expect((await b.send('/company/acme')).status).toBe(200)
    t.fakes.advance(COMPANY_SESSION_MAX_MS - 6 * 24 * HOUR)
    expect((await b.send('/company/acme')).status).toBe(303)
    expect(b.jar.has(COMPANY_SESSION_COOKIE)).toBe(false)

    await b.signIn(t.owner.email)
    t.fakes.state.tokens.clear()
    expect((await b.send('/company/acme')).status).toBe(303)
    expect(b.jar.has(COMPANY_SESSION_COOKIE)).toBe(false)
  })

  it('finishes the emailed link only in the browser that asked for it', async () => {
    const t = setup()
    const asked = t.browser()
    await asked.send('/company/login', { form: { email: t.owner.email } })
    expect(t.links[0]).toBe(`${BASE}/v1/desktop/auth/oauth-callback?company=1`)
    const other = t.browser()
    const callback = `/v1/desktop/auth/oauth-callback?company=1&code=${t.owner.email}`
    expect((await other.send(callback)).status).toBe(400)
    expect(other.jar.has(COMPANY_SESSION_COOKIE)).toBe(false)
    expect((await asked.send(callback)).status).toBe(303)
    expect((await asked.send('/company/acme')).status).toBe(200)
  })

  it('only returns to pages of this site after sign-in', async () => {
    for (const next of [
      'https://evil.example/company',
      '//evil.example/company',
      '/\\evil.example',
      '/company/../users',
      '/companies',
      '/join/short',
      '/company\n/x',
      '/users'
    ]) {
      expect([next, safeNext(next)]).toEqual([next, null])
    }
    expect(safeNext('/company/acme/audit?before=7')).toBe('/company/acme/audit?before=7')
    const t = setup()
    const b = t.browser()
    await b.send('/company/login', { form: { email: t.owner.email, next: '//evil.example' } })
    const done = await b.send('/company/verify', { form: { code: '123456' } })
    expect(done.headers.get('location')).toBe('/company')
  })
})

describe('organization console isolation', () => {
  it('answers a non-member exactly as it answers for an organization that does not exist', async () => {
    const t = setup()
    const rita = t.fakes.addUser({ email: 'rita@rival.test' })
    t.fakes.seedCompany({ name: 'Rival', slug: 'rival', owner: rita })
    const { invite } = t.fakes.seedInvite(t.acme.id, { email: 'new@acme.test', role: 'member' })
    const b = t.browser()
    await b.signIn(rita.email)
    const before = dump(t.fakes)
    for (const tail of ['', '/members', `/members/${t.owner.id}`, '/settings', '/audit']) {
      const real = await b.send(`/company/acme${tail}`)
      const fake = await b.send(`/company/nothing-here${tail}`)
      expect([tail, real.status, await real.text()]).toEqual([tail, 404, await fake.text()])
    }
    const posts: [string, Record<string, string>][] = [
      ['/invites', { email: 'spy@rival.test', role: 'member' }],
      [`/invites/${invite.id}/resend`, {}],
      [`/invites/${invite.id}/revoke`, {}],
      [`/members/${t.owner.id}/role`, { role: 'guest' }],
      [`/members/${t.owner.id}/status`, { status: 'removed' }],
      ['/rename', { name: 'Taken over' }],
      ['/support/grant', { hours: '24', reason: 'x' }],
      ['/support/end', {}],
      ['/transfer', { userId: rita.id, confirm: 'Acme' }],
      ['/leave', {}]
    ]
    for (const [tail, form] of posts) {
      const real = await b.send(`/company/acme${tail}`, { form })
      const fake = await b.send(`/company/nothing-here${tail}`, { form })
      expect([tail, real.status, await real.text()]).toEqual([tail, 404, await fake.text()])
    }
    expect(dump(t.fakes)).toBe(before)
  })

  it('shuts a removed member out on the very next request', async () => {
    const t = setup()
    const mia = t.fakes.addUser({ email: 'mia@acme.test' })
    t.fakes.seedMember(t.acme.id, mia.id, 'member')
    const b = t.browser()
    await b.signIn(mia.email)
    expect((await b.send('/company/acme/members')).status).toBe(200)
    await t.fakes.store.setMemberStatus(t.fakes.tokenFor(t.owner.id), t.acme.id, mia.id, 'removed')
    expect((await b.send('/company/acme/members')).status).toBe(404)
  })

  it('shows a guest only their own membership and keeps the audit log for admins', async () => {
    const t = setup()
    const gus = t.fakes.addUser({ email: 'gus@agency.test' })
    const mia = t.fakes.addUser({ email: 'mia@acme.test' })
    t.fakes.seedMember(t.acme.id, gus.id, 'guest')
    t.fakes.seedMember(t.acme.id, mia.id, 'member')
    t.fakes.seedInvite(t.acme.id, { email: 'pending@acme.test', role: 'member' })
    await t.fakes.store.rename(t.fakes.tokenFor(t.owner.id), t.acme.id, 'Acme Renamed')
    const guest = t.browser()
    await guest.signIn(gus.email)
    const seen = await guest.text('/company/acme/members')
    expect(seen).toContain(gus.email)
    expect(seen).not.toContain(t.owner.email)
    expect(seen).not.toContain('pending@acme.test')
    const member = t.browser()
    await member.signIn(mia.email)
    expect(await member.text('/company/acme/members')).not.toContain('pending@acme.test')
    const audit = await member.send('/company/acme/audit')
    expect(audit.status).toBe(403)
    expect(await audit.text()).not.toContain('renamed')
  })
})

describe('organization console actions', () => {
  it('refuses a form posted from another site', async () => {
    const t = setup()
    const b = t.browser()
    await b.signIn(t.owner.email)
    const before = dump(t.fakes)
    const form = { email: 'spy@evil.test', role: 'admin' }
    const attempts: Send[] = [
      { form, origin: 'https://evil.example' },
      { form, origin: null },
      { form, origin: 'null', headers: { 'sec-fetch-site': 'cross-site' } },
      { form, origin: BASE, headers: { 'sec-fetch-site': 'same-site' } }
    ]
    for (const attempt of attempts) {
      expect((await b.send('/company/acme/invites', attempt)).status).toBe(403)
    }
    expect(
      (await b.send('/company/sign-out', { form: {}, origin: 'https://evil.example' })).status
    ).toBe(403)
    expect(dump(t.fakes)).toBe(before)
    expect((await b.send('/company/acme')).status).toBe(200)
  })

  it('lets a member change nothing, even with hand-made requests', async () => {
    const t = setup()
    const mia = t.fakes.addUser({ email: 'mia@acme.test' })
    const adam = t.fakes.addUser({ email: 'adam@acme.test' })
    t.fakes.seedMember(t.acme.id, mia.id, 'member')
    t.fakes.seedMember(t.acme.id, adam.id, 'admin')
    const { invite } = t.fakes.seedInvite(t.acme.id, { email: 'new@acme.test', role: 'member' })
    const b = t.browser()
    await b.signIn(mia.email)
    const before = dump(t.fakes)
    const posts: [string, Record<string, string>][] = [
      ['/invites', { email: 'friend@else.test', role: 'member' }],
      [`/invites/${invite.id}/resend`, {}],
      [`/invites/${invite.id}/revoke`, {}],
      [`/members/${mia.id}/role`, { role: 'owner' }],
      [`/members/${adam.id}/role`, { role: 'guest' }],
      [`/members/${adam.id}/status`, { status: 'removed' }],
      ['/rename', { name: 'Mine now' }],
      ['/support/grant', { hours: '24', reason: 'x' }],
      ['/transfer', { userId: mia.id, confirm: 'Acme' }]
    ]
    for (const [tail, form] of posts) {
      const answer = await b.send(`/company/acme${tail}`, { form })
      expect([tail, answer.status]).toEqual([tail, 303])
    }
    expect(dump(t.fakes)).toBe(before)
    expect((await b.send(`/company/acme/members/${adam.id}`)).status).toBe(303)
  })

  it('keeps an admin below owners and the primary owner in place', async () => {
    const t = setup()
    const adam = t.fakes.addUser({ email: 'adam@acme.test' })
    t.fakes.seedMember(t.acme.id, adam.id, 'admin')
    const b = t.browser()
    await b.signIn(adam.email)
    const before = dump(t.fakes)
    await b.send(`/company/acme/members/${t.owner.id}/role`, { form: { role: 'member' } })
    await b.send(`/company/acme/members/${t.owner.id}/status`, { form: { status: 'removed' } })
    await b.send(`/company/acme/members/${adam.id}/role`, { form: { role: 'owner' } })
    await b.send('/company/acme/invites', { form: { email: 'boss@acme.test', role: 'owner' } })
    await b.send('/company/acme/transfer', { form: { userId: adam.id, confirm: 'Acme' } })
    expect(dump(t.fakes)).toBe(before)

    const owner = t.browser()
    await owner.signIn(t.owner.email)
    await owner.send('/company/acme/leave', { form: {} })
    await owner.send('/company/acme/transfer', { form: { userId: adam.id, confirm: 'acme' } })
    expect(dump(t.fakes)).toBe(before)
    await owner.send('/company/acme/transfer', { form: { userId: adam.id, confirm: 'Acme' } })
    const rows = t.fakes.state.members.filter((m) => m.orgId === t.acme.id)
    expect(rows.map((m) => [m.userId === adam.id, m.role, m.isPrimaryOwner])).toEqual([
      [false, 'owner', false],
      [true, 'owner', true]
    ])
  })

  it('shows a fresh invite link once and never stores its secret', async () => {
    const t = setup()
    const b = t.browser()
    await b.signIn(t.owner.email)
    const posted = await b.send('/company/acme/invites', {
      form: { email: 'New@Acme.test', role: 'member' }
    })
    expect([posted.status, posted.headers.get('location')]).toEqual([303, '/company/acme/members'])
    const first = await b.text('/company/acme/members')
    const secret = secretIn(first)
    expect(secret).toBeTruthy()
    const row = t.fakes.state.invites.find((i) => i.email === 'new@acme.test')
    expect(row?.tokenHash).toBe(sha256Hex(secret as string))
    expect(dump(t.fakes)).not.toContain(secret)
    expect(secretIn(await b.text('/company/acme/members'))).toBeUndefined()

    await b.send(`/company/acme/invites/${row?.id}/resend`, { form: {} })
    const again = secretIn(await b.text('/company/acme/members'))
    expect(again).toBeTruthy()
    expect(again).not.toBe(secret)
    expect(row?.tokenHash).toBe(sha256Hex(again as string))
    expect((await t.browser().send(`/join/${secret}`)).status).toBe(404)
    expect((await t.browser().send(`/join/${again}`)).status).toBe(200)
  })

  it('holds the seat limit and still lets guests in', async () => {
    const t = setup()
    const b = t.browser()
    await b.signIn(t.owner.email)
    for (const name of ['a', 'b', 'c', 'd']) {
      await b.send('/company/acme/invites', {
        form: { email: `${name}@acme.test`, role: 'member' }
      })
    }
    expect(t.fakes.seatUsage(t.acme.id).available).toBe(0)
    await b.send('/company/acme/invites', { form: { email: 'e@acme.test', role: 'member' } })
    await b.send('/company/acme/invites', { form: { email: 'guest@acme.test', role: 'guest' } })
    expect(t.fakes.state.invites.map((i) => i.email)).toEqual([
      'a@acme.test',
      'b@acme.test',
      'c@acme.test',
      'd@acme.test',
      'guest@acme.test'
    ])
  })
})

describe('invite links', () => {
  it('signs in only the invited address and works once', async () => {
    const t = setup()
    const sam = t.fakes.addUser({ email: 'sam@acme.test' })
    const eve = t.fakes.addUser({ email: 'eve@else.test' })
    const { secret } = t.fakes.seedInvite(t.acme.id, { email: sam.email, role: 'member' })
    const join = `/join/${secret}`

    const wrong = t.browser()
    await wrong.signIn(eve.email)
    const refused = await wrong.send(join, { form: {} })
    expect([refused.status, refused.headers.get('location')]).toEqual([303, join])
    expect(t.fakes.state.members.some((m) => m.userId === eve.id && m.orgId === t.acme.id)).toBe(
      false
    )
    const out = await wrong.send('/company/sign-out', { form: { next: join } })
    expect(out.headers.get('location')).toBe(join)
    expect(wrong.jar.has(COMPANY_SESSION_COOKIE)).toBe(false)

    const b = t.browser()
    expect((await b.send(join, { form: {} })).headers.get('location')).toBe(join)
    t.sent.length = 0
    await b.send('/company/login', { form: { next: join, email: eve.email } })
    expect(t.sent).toEqual([sam.email])
    const back = await b.send('/company/verify', { form: { code: '123456' } })
    expect(back.headers.get('location')).toBe(join)
    expect(t.fakes.state.members.some((m) => m.userId === sam.id)).toBe(false)
    const accepted = await b.send(join, { form: {} })
    expect([accepted.status, accepted.headers.get('location')]).toEqual([303, '/company/acme'])
    expect(
      t.fakes.state.members.filter((m) => m.userId === sam.id).map((m) => [m.role, m.status])
    ).toEqual([['member', 'active']])

    expect((await b.send(join)).status).toBe(404)
    expect((await b.send(join, { form: {} })).status).toBe(404)
    expect(t.fakes.state.members.filter((m) => m.userId === sam.id)).toHaveLength(1)
  })

  it('answers every dead link with the same page and no detail', async () => {
    const t = setup()
    const sam = t.fakes.addUser({ email: 'sam@acme.test' })
    const token = t.fakes.tokenFor(t.owner.id)
    const used = t.fakes.seedInvite(t.acme.id, { email: sam.email, role: 'member' })
    await t.fakes.store.acceptInvite(t.fakes.tokenFor(sam.id), sha256Hex(used.secret))
    const revoked = t.fakes.seedInvite(t.acme.id, { email: 'r@acme.test', role: 'member' })
    await t.fakes.store.revokeInvite(token, t.acme.id, revoked.invite.id)
    const expired = t.fakes.seedInvite(t.acme.id, {
      email: 'x@acme.test',
      role: 'member',
      expiresAt: t.fakes.now() - 1
    })
    const live = t.fakes.seedInvite(t.acme.id, { email: 'live@acme.test', role: 'member' })
    const b = t.browser()
    const unknown = await b.send(`/join/${'u'.repeat(43)}`)
    const expected = await unknown.text()
    expect(unknown.status).toBe(404)
    expect(expected).not.toContain('Acme')
    for (const secret of [used.secret, revoked.secret, expired.secret, 'short', '<script>']) {
      const got = await b.send(`/join/${encodeURIComponent(secret)}`)
      expect([got.status, await got.text()]).toEqual([404, expected])
    }
    const sendCode = await b.send('/company/login', { form: { next: `/join/${revoked.secret}` } })
    expect([sendCode.status, await sendCode.text()]).toEqual([404, expected])
    expect(t.sent).toEqual([])
    const page = await b.send(`/join/${live.secret}`)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('live@acme.test')
  })

  it('limits how many invite pages one address may open', async () => {
    const t = setup()
    const { secret } = t.fakes.seedInvite(t.acme.id, { email: 'new@acme.test', role: 'member' })
    const b = t.browser()
    const from = (ip: string) => ({ headers: { 'cf-connecting-ip': ip } })
    for (let i = 0; i < JOIN_VIEWS_PER_MINUTE; i += 1) {
      expect((await b.send(`/join/${'g'.repeat(40)}${i}`, from('203.0.113.9'))).status).toBe(404)
    }
    expect((await b.send(`/join/${secret}`, from('203.0.113.9'))).status).toBe(429)
    expect((await b.send(`/join/${secret}`, from('203.0.113.10'))).status).toBe(200)
    t.fakes.advance(61_000)
    expect((await b.send(`/join/${secret}`, from('203.0.113.9'))).status).toBe(200)
  })
})

describe('escaping', () => {
  it('escapes every value a person controls, on every page', async () => {
    const t = setup()
    const organization = '<script>alert("c")</script>'
    const person = '<img src=x onerror=alert(1)>'
    const reason = '"><svg onload=alert(2)>'
    const email = "o'<b>@evil.test"
    const olga = t.fakes.addUser({ email: 'olga@evil.test', name: person })
    const mark = t.fakes.addUser({ email, name: person })
    const evil = t.fakes.seedCompany({ name: 'Plain', slug: 'evil', owner: olga })
    t.fakes.seedMember(evil.id, mark.id, 'member')
    t.fakes.seedCompany({ name: organization, slug: 'evil-two', owner: olga })
    const token = t.fakes.tokenFor(olga.id)
    await t.fakes.store.rename(token, evil.id, organization)
    await t.fakes.store.grantSupportAccess(token, evil.id, { hours: 24, reason })
    await t.fakes.staff.setMemberRole(STAFF, evil.id, mark.id, 'admin')
    t.fakes.state.audit.push({
      ...t.fakes.state.audit[0],
      id: 999,
      action: person,
      targetLabel: person,
      before: { name: person },
      after: { name: person, role: person }
    })
    const invite = t.fakes.seedInvite(evil.id, { email: 'new@evil.test', role: 'member' })
    t.fakes.state.invites[t.fakes.state.invites.length - 1].invitedByEmail = email

    const b = t.browser()
    const pages = [await (await b.send(`/join/${invite.secret}`)).text()]
    await b.signIn(olga.email)
    await b.send('/company/evil/invites', { form: { email: 'fresh@evil.test', role: 'member' } })
    for (const path of [
      '/company',
      '/company/evil',
      '/company/evil/members',
      `/company/evil/members/${mark.id}`,
      '/company/evil/settings',
      '/company/evil/audit',
      `/join/${invite.secret}`
    ]) {
      const got = await b.send(path)
      expect([path, got.status]).toEqual([path, 200])
      pages.push(await got.text())
    }
    await b.send(`/company/evil/members/${mark.id}/status`, { form: { status: 'suspended' } })
    pages.push(await b.text('/company/evil/members'))
    const all = pages.join('\n')
    expect(all).toContain('&lt;script&gt;alert(&quot;c&quot;)&lt;/script&gt;')
    expect(all).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(all).toContain('&quot;&gt;&lt;svg onload=alert(2)&gt;')
    expect(all).toContain('o&#39;&lt;b&gt;@evil.test')
    for (const raw of [organization, person, reason, email, '<svg onload', '<img', '<b>@']) {
      expect([raw, all.includes(raw)]).toEqual([raw, false])
    }
  })
})
