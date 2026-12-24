import { describe, expect, it } from 'vitest'
import { createHandler } from '../src/handler'
import { ADMIN_SESSION_MAX_MS } from '../src/admin'
import { parseClientReport } from '../src/device-report'
import type { AdminStore, AuditEntry, DeviceReport, MfaProvider } from '../src/admin-supabase'
import { UpstreamError, type AuthProvider, type SupabaseSession } from '../src/types'
import { config, memoryArtifacts, memoryStore } from './fakes'
import { memoryResourceFiles, parseRange, type Resource } from '../src/resources'

const BASE = 'https://login.example.test'
const STAFF = { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'boss@octotek.io' }
const OTHER = { id: 'bbbbbbbb-0000-4000-8000-000000000002', email: 'someone@example.test' }

const jwt = (claims: Record<string, unknown>) =>
  `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`

function setup() {
  let clock = 1_000_000
  let serial = 0
  const live = new Map<string, { id: string; email: string; aal: string }>()
  const refreshTokens = new Map<string, { id: string; email: string; aal: string }>()
  const sent: string[] = []
  const issue = (who: { id: string; email: string }, aal: string): SupabaseSession => {
    serial += 1
    const accessToken = jwt({ sub: who.id, aal, n: serial })
    const refreshToken = `refresh-${serial}`
    live.set(accessToken, { ...who, aal })
    refreshTokens.set(refreshToken, { ...who, aal })
    return {
      accessToken,
      refreshToken,
      expiresAt: clock + 3_600_000,
      user: { id: who.id, email: who.email }
    }
  }
  const people = [STAFF, OTHER]
  const auth: AuthProvider = {
    async sendEmailCode(email) {
      sent.push(email)
    },
    async verifyEmailCode(email, code) {
      const who = people.find((p) => p.email === email)
      if (!who || code !== '123456' || !sent.includes(email))
        throw new UpstreamError(403, 'otp_expired')
      return issue(who, 'aal1')
    },
    oauthAuthorizeUrl: () => '',
    async exchangeOAuthCode() {
      throw new UpstreamError(400, 'bad_code')
    },
    async refresh(token) {
      const who = refreshTokens.get(token)
      if (!who) throw new UpstreamError(400, 'refresh_token_not_found')
      refreshTokens.delete(token)
      return issue(who, who.aal)
    },
    async getUser(token) {
      const who = live.get(token)
      if (!who) throw new UpstreamError(401, 'bad_jwt')
      return { id: who.id, email: who.email }
    },
    async updateDisplayName() {},
    async logout(token) {
      live.delete(token)
    }
  }
  let verifiedFactor = false
  const mfa: MfaProvider = {
    async listFactors() {
      return [{ id: 'factor-1', type: 'totp', status: verifiedFactor ? 'verified' : 'unverified' }]
    },
    async enrollTotp() {
      return { factorId: 'factor-1', qrCode: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABC' }
    },
    async unenroll() {},
    async verifyTotp(token, _factor, code) {
      const who = live.get(token)
      if (!who || code !== '654321') throw new UpstreamError(422, 'mfa_verification_failed')
      verifiedFactor = true
      return issue(who, 'aal2')
    }
  }
  const audits: AuditEntry[] = []
  const devices: DeviceReport[] = []
  const staffRow = {
    userId: STAFF.id,
    email: STAFF.email,
    role: 'super_admin',
    addedAt: '2026-12-01T00:00:00Z'
  }
  const store: AdminStore = {
    async staffByUserId(id) {
      return id === STAFF.id ? staffRow : null
    },
    async staffByEmail(email) {
      return email === STAFF.email ? staffRow : null
    },
    async listStaff() {
      return [staffRow]
    },
    async overview() {
      return { users: 2 }
    },
    async users() {
      return { total: 2, users: [{ id: OTHER.id, email: OTHER.email, providers: ['email'] }] }
    },
    async user(id) {
      return id === OTHER.id
        ? { id, email: OTHER.email, providers: ['email'], settings: { keys: 3 } }
        : null
    },
    async audit(entry) {
      audits.push(entry)
    },
    async recentAudit() {
      return []
    },
    async recordDevice(report) {
      devices.push(report)
    }
  }
  const files = memoryResourceFiles()
  const handle = createHandler({
    config,
    auth,
    store: memoryStore(),
    artifacts: memoryArtifacts(),
    admin: { mfa, store, resources: files },
    now: () => clock
  })
  const jar = new Map<string, string>()
  async function send(
    path: string,
    init: RequestInit & { form?: Record<string, string>; origin?: string | null } = {}
  ) {
    const headers = new Headers(init.headers)
    headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '))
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
  async function signInStaff() {
    await send('/login', { form: { email: STAFF.email } })
    await send('/verify', { form: { code: '123456' } })
    await send('/')
    return send('/mfa', { form: { factor: 'factor-1', code: '654321' } })
  }
  return {
    send,
    signInStaff,
    sent,
    files,
    audits,
    devices,
    jar,
    advance: (ms: number) => {
      clock += ms
    }
  }
}

describe('admin portal access', () => {
  it('lives at the root of the address: / is the portal and /login its sign-in', async () => {
    const t = setup()
    const home = await t.send('/')
    expect(home.status).toBe(303)
    expect(home.headers.get('location')).toBe('/login')
    expect((await t.send('/v1/health')).status).toBe(200)
    await t.signInStaff()
    const overview = await t.send('/')
    expect(overview.status).toBe(200)
    expect(await overview.text()).toContain('href="/users"')
    const login = await t.send('/login')
    expect(login.status).toBe(303)
    expect(login.headers.get('location')).toBe('/')
    expect((await t.send('/admin')).status).toBe(404)
  })

  it('shows the sign-in page and no data to a visitor', async () => {
    const t = setup()
    const page = await (await t.send('/login')).text()
    expect(page).toContain('Email me a code')
    expect((await t.send('/users')).status).toBe(303)
  })

  it('sends no email to an address that is not staff, but answers the same way', async () => {
    const t = setup()
    const staffPage = await (await t.send('/login', { form: { email: STAFF.email } })).text()
    const otherPage = await (await t.send('/login', { form: { email: OTHER.email } })).text()
    expect(t.sent).toEqual([STAFF.email])
    expect(otherPage.replace(OTHER.email, 'X')).toBe(staffPage.replace(STAFF.email, 'X'))
  })

  it('needs the authenticator step before any data, then lets staff in', async () => {
    const t = setup()
    await t.send('/login', { form: { email: STAFF.email } })
    await t.send('/verify', { form: { code: '123456' } })
    const mfaPage = await (await t.send(`/users/${OTHER.id}`)).text()
    expect(mfaPage).toContain('Set up two-step sign-in')
    expect(mfaPage).not.toContain(OTHER.email)
    const wrong = await t.send('/mfa', { form: { factor: 'factor-1', code: '000000' } })
    expect(wrong.status).toBe(400)
    await t.send('/mfa', { form: { factor: 'factor-1', code: '654321' } })
    const userPage = await (await t.send(`/users/${OTHER.id}`)).text()
    expect(userPage).toContain(OTHER.email)
    expect(t.audits.map((a) => a.action)).toEqual(['mfa_enrolled', 'view_user'])
    expect(t.audits[1].targetUserId).toBe(OTHER.id)
  })

  it('turns away a signed-in person who is not on the staff list', async () => {
    const t = setup()
    // Not staff, so no code is ever sent and the code cannot work.
    await t.send('/login', { form: { email: OTHER.email } })
    const response = await t.send('/verify', { form: { code: '123456' } })
    expect(response.status).toBe(400)
    expect(t.jar.has('__Host-octotek-admin')).toBe(false)
  })

  it('blocks forms posted from another site', async () => {
    const t = setup()
    await t.signInStaff()
    const blocked = await t.send('/sign-out', { form: {}, origin: 'https://evil.example' })
    expect(blocked.status).toBe(403)
    const missing = await t.send('/login', { form: { email: STAFF.email }, origin: null })
    expect(missing.status).toBe(403)
    const crossSite = await t.send('/sign-out', {
      form: {},
      origin: 'null',
      headers: { 'sec-fetch-site': 'cross-site' }
    })
    expect(crossSite.status).toBe(403)
    expect((await t.send('/staff')).status).toBe(200)
  })

  it('ends the admin session after 12 hours even while tokens refresh', async () => {
    const t = setup()
    await t.signInStaff()
    t.advance(2 * 3_600_000)
    expect((await t.send('/staff')).status).toBe(200)
    t.advance(ADMIN_SESSION_MAX_MS)
    expect(await (await t.send('/login')).text()).toContain('Email me a code')
    expect((await t.send('/staff')).status).toBe(303)
  })

  it('rejects a forged session cookie', async () => {
    const t = setup()
    t.jar.set('__Host-octotek-admin', 'not.a.sealed-value')
    expect(await (await t.send('/login')).text()).toContain('Email me a code')
  })
})

describe('device reports', () => {
  it('reads the app header and ignores junk', () => {
    expect(
      parseClientReport('v=1.4.214026; os=darwin-arm64; ch=stable; label=Mabast%E2%80%99s%20Mac%0A')
    ).toEqual({
      appVersion: '1.4.214026',
      os: 'darwin-arm64',
      channel: 'stable',
      label: 'Mabast’s Mac'
    })
    expect(parseClientReport('v=<script>; os=../../x; label=%E0%A4%A')).toEqual({})
    expect(parseClientReport(null)).toEqual({})
  })
})

describe('portal resources', () => {
  async function withVideo() {
    const t = setup()
    const data = new Uint8Array(100).map((_, i) => i)
    await t.files.put('files/vid1/demo.mp4', data.buffer, 'video/mp4')
    const entry: Resource = {
      id: 'vid1',
      title: 'Demo',
      description: '',
      type: 'video/mp4',
      fileName: 'demo.mp4',
      file: 'files/vid1/demo.mp4',
      bytes: 100,
      poster: null,
      posterType: null,
      addedAt: '2026-12-11T00:00:00Z',
      addedBy: STAFF.email,
      publicSlug: null
    }
    await t.files.saveCatalog([entry], null)
    return t
  }

  it('serves files only to signed-in staff, with byte ranges for seeking', async () => {
    const t = await withVideo()
    expect((await t.send('/resources/vid1/file')).status).toBe(303)
    await t.signInStaff()
    const part = await t.send('/resources/vid1/file', { headers: { range: 'bytes=10-19' } })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 10-19/100')
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([
      10, 11, 12, 13, 14, 15, 16, 17, 18, 19
    ])
  })

  it('opens a client link only while it is turned on', async () => {
    const t = await withVideo()
    await t.signInStaff()
    await t.send('/resources/vid1/share', { form: { on: '1' } })
    const slug = (await t.files.catalog()).resources[0].publicSlug
    expect(slug).toMatch(/^[A-Za-z0-9_-]{16}$/)
    t.jar.clear()
    expect((await t.send(`/watch/${slug}`)).status).toBe(200)
    expect((await t.send(`/watch/${slug}/file`)).status).toBe(200)
    expect((await t.send('/watch/vid1/file')).status).toBe(404)
    await t.signInStaff()
    await t.send('/resources/vid1/share', { form: { on: '0' } })
    t.jar.clear()
    expect((await t.send(`/watch/${slug}/file`)).status).toBe(404)
  })

  it('reads Range headers', () => {
    expect(parseRange('bytes=0-', 50)).toEqual({ offset: 0, length: 50 })
    expect(parseRange('bytes=-10', 50)).toEqual({ offset: 40, length: 10 })
    expect(parseRange('bytes=45-999', 50)).toEqual({ offset: 45, length: 5 })
    expect(parseRange('bytes=50-', 50)).toBe('invalid')
    expect(parseRange('items=0-1', 50)).toBeNull()
  })
})
