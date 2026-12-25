import { describe, expect, it } from 'vitest'
import { createHandler } from '../src/handler'
import { sha256Hex } from '../src/crypto'
import type { AdminStore, AuditEntry, MfaProvider } from '../src/admin-supabase'
import type { InviteMailer, StaffOutsideState } from '../src/orgs/types'
import { UpstreamError, type AuthProvider, type SupabaseSession } from '../src/types'
import { config, memoryArtifacts, memoryStore } from './fakes'
import { createOrgFakes } from './orgs-fakes'

const BASE = 'https://login.example.test'
const STAFF = { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'boss@octotek.io' }

const jwt = (claims: Record<string, unknown>) =>
  `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`

function setup(
  options: { enabled?: boolean; withStore?: boolean; mailer?: boolean; mcpUrl?: string } = {}
) {
  const fakes = createOrgFakes()
  let serial = 0
  let onStaffList = true
  const live = new Map<string, string>()
  const issue = (aal: string): SupabaseSession => {
    serial += 1
    const accessToken = jwt({ sub: STAFF.id, aal, n: serial })
    live.set(accessToken, aal)
    return {
      accessToken,
      refreshToken: `refresh-${serial}`,
      expiresAt: fakes.now() + 3_600_000,
      user: { id: STAFF.id, email: STAFF.email }
    }
  }
  const auth: AuthProvider = {
    async sendEmailCode() {},
    async verifyEmailCode(_email, code) {
      if (code !== '123456') throw new UpstreamError(403, 'otp_expired')
      return issue('aal1')
    },
    oauthAuthorizeUrl: () => '',
    async exchangeOAuthCode() {
      throw new UpstreamError(400, 'bad_code')
    },
    async refresh() {
      throw new UpstreamError(400, 'refresh_token_not_found')
    },
    async getUser(token) {
      if (!live.has(token)) throw new UpstreamError(401, 'bad_jwt')
      return { id: STAFF.id, email: STAFF.email }
    },
    async updateDisplayName() {},
    async logout(token) {
      live.delete(token)
    }
  }
  const mfa: MfaProvider = {
    async listFactors() {
      return [{ id: 'factor-1', type: 'totp', status: 'verified' }]
    },
    async enrollTotp() {
      return { factorId: 'factor-1', qrCode: '', secret: 'ABC' }
    },
    async unenroll() {},
    async verifyTotp(token, _factor, code) {
      if (!live.has(token) || code !== '654321') throw new UpstreamError(422, 'mfa_failed')
      return issue('aal2')
    }
  }
  const audits: AuditEntry[] = []
  const staffRow = { userId: STAFF.id, email: STAFF.email, role: 'super_admin', addedAt: '' }
  const store: AdminStore = {
    async staffByUserId(id) {
      return onStaffList && id === STAFF.id ? staffRow : null
    },
    async staffByEmail(email) {
      return onStaffList && email === STAFF.email ? staffRow : null
    },
    async listStaff() {
      return [staffRow]
    },
    async overview() {
      return {}
    },
    async users() {
      return { total: 0, users: [] }
    },
    async user() {
      return null
    },
    async audit(entry) {
      audits.push(entry)
    },
    async recentAudit() {
      return []
    },
    async recordDevice() {}
  }
  const mailed: { to: string; link: string }[] = []
  const mailer: InviteMailer = {
    async sendInvite(message) {
      mailed.push({ to: message.to, link: message.link })
    }
  }
  const outside: StaffOutsideState = {
    staffOn: false,
    orgOn: false,
    changedAt: null,
    changedBy: null,
    requestedAt: new Date(fakes.now()).toISOString(),
    requestedBy: 'owner@acme.test',
    requestNote: '<b>For sales</b>',
    connections: 0
  }
  const switched: Array<[string, string, boolean | null]> = []
  const handle = createHandler({
    config: { ...config, orgsEnabled: options.enabled ?? true, mcpUrl: options.mcpUrl ?? '' },
    auth,
    store: memoryStore(),
    artifacts: memoryArtifacts(),
    admin: { mfa, store },
    orgs:
      options.withStore === false
        ? undefined
        : {
            store: fakes.store,
            staff: fakes.staff,
            mailer: options.mailer ? mailer : undefined,
            staffOutside: {
              get: async () => outside,
              requests: async () => [
                { ...outside, orgId: 'org-1', orgName: 'Acme', requestedAt: outside.requestedAt! }
              ],
              async set(staff, orgId, on) {
                switched.push([staff.email, orgId, on])
                return Object.assign(outside, { staffOn: on ?? outside.staffOn, requestedAt: null })
              }
            }
          },
    now: fakes.now
  })
  const jar = new Map<string, string>()
  async function send(path: string, init: { form?: Record<string, string>; origin?: string } = {}) {
    const headers = new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') })
    let body: string | undefined
    if (init.form) {
      headers.set('content-type', 'application/x-www-form-urlencoded')
      headers.set('origin', init.origin ?? BASE)
      body = new URLSearchParams(init.form).toString()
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
  async function emailStep() {
    await send('/login', { form: { email: STAFF.email } })
    await send('/verify', { form: { code: '123456' } })
  }
  async function signInStaff() {
    await emailStep()
    await send('/mfa', { form: { factor: 'factor-1', code: '654321' } })
  }
  function organization(seats = 5) {
    const owner = fakes.addUser({ email: 'owner@acme.test', name: 'Olive Owner' })
    const member = fakes.addUser({ email: 'mia@acme.test', name: 'Mia Member' })
    const org = fakes.seedCompany({
      name: 'Acme',
      slug: 'acme',
      seats,
      owner,
      members: [{ user: member, role: 'member' }]
    })
    return { org, owner, member }
  }
  return {
    fakes,
    send,
    emailStep,
    signInStaff,
    organization,
    audits,
    switched,
    mailed,
    jar,
    setOnStaffList: (on: boolean) => {
      onStaffList = on
    }
  }
}

const NEW_COMPANY = {
  name: 'Northwind Traders',
  slug: '',
  plan: 'team',
  seats: '10',
  owner_email: 'Pat@Northwind.test',
  billing_email: '',
  notes: 'Invoice ref 42'
}

describe('staff organizations: outside AI apps', () => {
  it('shows who asked, allows it, and stops it again', async () => {
    const t = setup({ mcpUrl: 'https://mcp.example.test' })
    const { org } = t.organization()
    await t.signInStaff()
    const base = `/companies/${org.id}`
    const text = async (path: string) => (await t.send(path)).text()
    expect(await text('/companies')).toContain('owner@acme.test')
    const asked = await text(base)
    expect(asked).toContain('Allow access')
    expect(asked).toContain('value="close"')
    expect(asked).toContain('&lt;b&gt;For sales')
    await t.send(`${base}/outside`, { form: { on: '1' }, origin: 'https://evil.example' })
    expect(t.switched).toEqual([])
    await t.send(`${base}/outside`, { form: { on: '1' } })
    // Allowed is not on yet: the page says whose turn it is.
    expect(await text(base)).toContain('An owner or admin switches it on')
    await t.send(`${base}/outside`, { form: { on: 'close' } })
    await t.send(`${base}/outside`, { form: { on: '0' } })
    expect(t.switched).toEqual([
      [STAFF.email, org.id, true],
      [STAFF.email, org.id, null],
      [STAFF.email, org.id, false]
    ])
  })

  it('is not there until the MCP service has an address', async () => {
    const t = setup()
    const { org } = t.organization()
    await t.signInStaff()
    expect(await (await t.send(`/companies/${org.id}`)).text()).not.toContain('Outside AI apps')
    await t.send(`/companies/${org.id}/outside`, { form: { on: '1' } })
    expect(t.switched).toEqual([])
  })
})

describe('staff organizations: access', () => {
  it('needs a signed-in staff member with the authenticator step for every page and form', async () => {
    const t = setup()
    const { org, member } = t.organization()
    const base = `/companies/${org.id}`
    const pages = ['/companies', '/companies/new', base, `${base}/status/suspend`]
    const forms: [string, Record<string, string>][] = [
      ['/companies', NEW_COMPANY],
      [`${base}/plan`, { plan: 'team', seats: '50' }],
      [`${base}/details`, { name: 'Renamed' }],
      [`${base}/status`, { status: 'suspended', confirm: 'acme' }],
      [`${base}/owner-invite`, { email: 'new@acme.test' }],
      [`${base}/members/invite`, { email: 'new@acme.test', role: 'member' }],
      [`${base}/members/${member.id}/role`, { role: 'admin' }],
      [`${base}/members/${member.id}/status`, { status: 'removed' }]
    ]
    const before = JSON.stringify([...t.fakes.state.orgs.values(), t.fakes.state.members])
    const untouched = () =>
      expect(JSON.stringify([...t.fakes.state.orgs.values(), t.fakes.state.members])).toBe(before)

    for (const path of pages) {
      const response = await t.send(path)
      expect([path, response.status, response.headers.get('location')]).toEqual([
        path,
        303,
        '/login'
      ])
    }
    for (const [path, form] of forms) {
      expect([path, (await t.send(path, { form })).status]).toEqual([path, 303])
    }
    untouched()

    // Email code only: the authenticator step still stands in the way.
    await t.emailStep()
    for (const path of pages) {
      const body = await (await t.send(path)).text()
      expect(body).toContain('Two-step sign-in')
      expect(body).not.toContain('Acme')
    }
    for (const [path, form] of forms) {
      const response = await t.send(path, { form })
      expect([path, response.status, response.headers.get('location')]).toEqual([path, 303, '/'])
    }
    untouched()
    expect(t.fakes.state.invites).toHaveLength(0)

    await t.send('/mfa', { form: { factor: 'factor-1', code: '654321' } })
    expect(await (await t.send(base)).text()).toContain('owner@acme.test')
  })

  it('gives nothing to a signed-in person who is not on the staff list', async () => {
    const t = setup()
    const { org } = t.organization()
    await t.signInStaff()
    t.setOnStaffList(false)
    const page = await t.send(`/companies/${org.id}`)
    expect(page.status).toBe(403)
    expect(await page.text()).not.toContain('Acme')
    t.setOnStaffList(true)
    await t.signInStaff()
    t.setOnStaffList(false)
    const post = await t.send(`/companies/${org.id}/details`, { form: { name: 'Taken over' } })
    expect(post.status).toBe(403)
    expect(t.fakes.state.orgs.get(org.id)?.name).toBe('Acme')
  })

  it('is not served, and has no nav link, with the feature off or no store', async () => {
    for (const options of [{ enabled: false }, { withStore: false }]) {
      const t = setup(options)
      const { org } = t.organization()
      await t.signInStaff()
      expect(await (await t.send('/')).text()).not.toContain('/companies')
      expect((await t.send('/companies')).status).toBe(404)
      expect((await t.send(`/companies/${org.id}`)).status).toBe(404)
      expect((await t.send('/companies', { form: NEW_COMPANY })).status).toBe(404)
      expect(t.fakes.state.orgs.size).toBe(1)
    }
    const on = setup()
    await on.signInStaff()
    expect(await (await on.send('/')).text()).toContain('href="/companies"')
  })

  it('refuses a form posted from another site', async () => {
    const t = setup()
    const { org } = t.organization()
    await t.signInStaff()
    const create = await t.send('/companies', { form: NEW_COMPANY, origin: 'https://evil.example' })
    expect(create.status).toBe(403)
    const suspend = await t.send(`/companies/${org.id}/status`, {
      form: { status: 'suspended', confirm: 'acme' },
      origin: 'https://evil.example'
    })
    expect(suspend.status).toBe(403)
    expect(t.fakes.state.orgs.size).toBe(1)
    expect(t.fakes.state.orgs.get(org.id)?.status).toBe('active')
  })
})

describe('staff organizations: creating', () => {
  it('creates one owner invite, shows its link once, and keeps only the hash', async () => {
    const t = setup({ mailer: true })
    await t.signInStaff()
    const created = await t.send('/companies', { form: NEW_COMPANY })
    expect(created.status).toBe(303)
    const location = created.headers.get('location') ?? ''
    const [org] = [...t.fakes.state.orgs.values()]
    expect(location).toBe(`/companies/${org.id}?done=created`)
    expect(org).toMatchObject({
      name: 'Northwind Traders',
      slug: 'northwind-traders',
      seatLimit: 10
    })
    expect(t.fakes.state.invites).toHaveLength(1)
    const [invite] = t.fakes.state.invites
    expect(invite).toMatchObject({
      email: 'pat@northwind.test',
      role: 'owner',
      makePrimaryOwner: true,
      invitedByStaff: true
    })

    const first = await (await t.send(location)).text()
    const secret = /\/join\/([A-Za-z0-9_-]{32,})/.exec(first)?.[1] ?? ''
    expect(sha256Hex(secret)).toBe(invite.tokenHash)
    expect(t.mailed).toEqual([{ to: 'pat@northwind.test', link: `${BASE}/join/${secret}` }])

    expect(await (await t.send(location)).text()).not.toContain('/join/')
    expect(t.jar.has('__Host-octotek-admin-invite')).toBe(false)
    const kept = JSON.stringify([
      location,
      created.headers.getSetCookie(),
      t.audits,
      t.fakes.state.invites,
      t.fakes.state.audit
    ])
    expect(kept).not.toContain(secret)
  })

  it('keeps the form and creates nothing when the web address part is taken or invalid', async () => {
    const t = setup()
    t.organization()
    await t.signInStaff()
    const taken = await t.send('/companies', { form: { ...NEW_COMPANY, slug: 'acme' } })
    expect(taken.status).toBe(409)
    expect(await taken.text()).toContain('value="Northwind Traders"')
    const bad = await t.send('/companies', {
      form: { ...NEW_COMPANY, slug: 'No Spaces!', seats: '0', owner_email: 'nope' }
    })
    expect(bad.status).toBe(400)
    expect(t.fakes.state.orgs.size).toBe(1)
    expect(t.fakes.state.invites).toHaveLength(0)
  })
})

describe('staff organizations: changes', () => {
  it('refuses a seat limit below current use', async () => {
    const t = setup()
    const { org } = t.organization(5)
    t.fakes.seedInvite(org.id, { email: 'pending@acme.test', role: 'member' })
    await t.signInStaff()
    const low = await t.send(`/companies/${org.id}/plan`, { form: { plan: 'team', seats: '2' } })
    expect(low.status).toBe(409)
    expect(await low.text()).toContain('3 seats are in use. Free seats first.')
    expect(t.fakes.state.orgs.get(org.id)?.seatLimit).toBe(5)
    const exact = await t.send(`/companies/${org.id}/plan`, { form: { plan: 'team', seats: '3' } })
    expect(exact.status).toBe(303)
    expect(t.fakes.state.orgs.get(org.id)?.seatLimit).toBe(3)
  })

  it('suspends and schedules deletion only with the typed web address part', async () => {
    const t = setup()
    const { org } = t.organization()
    await t.signInStaff()
    const status = () => t.fakes.state.orgs.get(org.id)?.status
    for (const confirm of ['', 'Acme Inc', 'acm']) {
      const response = await t.send(`/companies/${org.id}/status`, {
        form: { status: 'suspended', confirm }
      })
      expect(response.status).toBe(400)
    }
    const noDelete = await t.send(`/companies/${org.id}/status`, {
      form: { status: 'scheduled_deletion' }
    })
    expect(noDelete.status).toBe(400)
    expect(status()).toBe('active')
    const unknown = await t.send(`/companies/${org.id}/status`, {
      form: { status: 'deleted', confirm: 'acme' }
    })
    expect(unknown.status).toBe(400)
    expect(status()).toBe('active')

    const done = await t.send(`/companies/${org.id}/status`, {
      form: { status: 'suspended', confirm: 'acme' }
    })
    expect(done.status).toBe(303)
    expect(status()).toBe('suspended')
    await t.send(`/companies/${org.id}/status`, { form: { status: 'active' } })
    expect(status()).toBe('active')
  })

  it('acts on members only while the organization has support access on', async () => {
    const t = setup()
    const { org, owner, member } = t.organization()
    await t.signInStaff()
    const base = `/companies/${org.id}`
    const crafted: [string, Record<string, string>][] = [
      [`${base}/members/invite`, { email: 'new@acme.test', role: 'member' }],
      [`${base}/members/${member.id}/role`, { role: 'admin' }],
      [`${base}/members/${member.id}/status`, { status: 'removed' }]
    ]
    const memberRow = () => t.fakes.state.members.find((m) => m.userId === member.id)

    expect(await (await t.send(base)).text()).not.toContain(`${base}/members/`)
    for (const [path, form] of crafted) {
      expect([path, (await t.send(path, { form })).status]).toEqual([path, 403])
    }
    expect(memberRow()).toMatchObject({ role: 'member', status: 'active' })
    expect(t.fakes.state.invites).toHaveLength(0)

    await t.fakes.store.grantSupportAccess(t.fakes.tokenFor(owner.id), org.id, {
      hours: 24,
      reason: 'Help with onboarding'
    })
    expect(await (await t.send(base)).text()).toContain(`${base}/members/${member.id}/role`)
    for (const [path, form] of crafted.slice(0, 2)) {
      expect([path, (await t.send(path, { form })).status]).toEqual([path, 303])
    }
    expect(memberRow()).toMatchObject({ role: 'admin', status: 'active' })
    expect(t.fakes.state.invites.map((i) => [i.email, i.invitedByStaff])).toEqual([
      ['new@acme.test', true]
    ])
    expect(t.fakes.state.audit.at(-1)).toMatchObject({
      actorType: 'staff',
      actorEmail: STAFF.email
    })

    // The grant ending closes the door again, even for a page that was already open.
    t.fakes.advance(25 * 3_600_000)
    await t.signInStaff()
    const late = await t.send(crafted[2][0], { form: crafted[2][1] })
    expect(late.status).toBe(403)
    expect(memberRow()?.status).toBe('active')
  })
})

describe('staff organizations: escaping', () => {
  it('escapes names, notes, reasons and emails that people control', async () => {
    const t = setup()
    const owner = t.fakes.addUser({
      email: '"><img src=x>@evil.test',
      name: '<script>name()</script>'
    })
    const org = t.fakes.seedCompany({ name: '<script>org()</script>', slug: 'evil-co', owner })
    t.fakes.state.orgs.get(org.id)!.notes = '</textarea><script>notes()</script>'
    t.fakes.state.orgs.get(org.id)!.billingEmail = '"><script>billing()</script>'
    t.fakes.seedInvite(org.id, { email: '<svg onload=invite()>@evil.test', role: 'member' })
    await t.fakes.store.grantSupportAccess(t.fakes.tokenFor(owner.id), org.id, {
      hours: 24,
      reason: '<script>reason()</script>'
    })
    await t.signInStaff()
    const pages = [
      await (await t.send('/companies')).text(),
      await (await t.send('/companies?q=%3Cscript%3Esearch()%3C/script%3E')).text(),
      await (await t.send(`/companies/${org.id}`)).text(),
      await (await t.send(`/companies/${org.id}/status/suspend`)).text(),
      await (
        await t.send('/companies', {
          form: { ...NEW_COMPANY, name: '"><script>form()</script>', slug: '"><b>', seats: '<i>' }
        })
      ).text()
    ]
    for (const body of pages) {
      expect(body).not.toMatch(/<script>[a-z]+\(\)/)
      expect(body).not.toContain('<img src=x>')
      expect(body).not.toContain('<svg onload')
      expect(body).not.toContain('"><u>')
    }
    expect(pages[2]).toContain('&lt;script&gt;reason()&lt;/script&gt;')
  })
})
