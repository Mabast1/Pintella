import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHandler } from '../src/handler'
import { sha256Hex } from '../src/crypto'
import { INVITE_CALLS_PER_MINUTE } from '../src/orgs/api'
import { createResendMailer, inviteEmail } from '../src/orgs/mailer'
import { INVITE_TTL_MS, OrgError, type InviteMailer } from '../src/orgs/types'
import { config, fakeAuth, memoryArtifacts, memoryStore } from './fakes'
import { STAFF, createOrgFakes, type OrgFakes } from './orgs-fakes'

const BASE = 'https://login.example.test'
const NOBODY = '00000000-0000-4000-8000-000000000000'

type Sent = Parameters<InviteMailer['sendInvite']>[0]

function setup(options: { enabled?: boolean; wired?: boolean; mailer?: InviteMailer } = {}) {
  const fakes = createOrgFakes()
  const handle = createHandler({
    config: { ...config, orgsEnabled: options.enabled ?? true },
    auth: { ...fakeAuth(), getUser: fakes.getUser },
    store: memoryStore(),
    artifacts: memoryArtifacts(),
    orgs:
      options.wired === false
        ? undefined
        : { store: fakes.store, staff: fakes.staff, mailer: options.mailer },
    now: fakes.now
  })
  const owner = fakes.addUser({ email: 'olivia@acme.test', name: 'Olivia Owner' })
  const acme = fakes.seedCompany({ name: 'Acme', slug: 'acme', seats: 5, owner })
  const call = async (
    method: string,
    path: string,
    token?: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ) => {
    const response = await handle(
      new Request(`${BASE}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...headers
        },
        body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body)
      })
    )
    return { status: response.status, body: (await response.json()) as any, response }
  }
  return { fakes, handle, call, owner, acme, ownerToken: fakes.tokenFor(owner.id) }
}

function person(fakes: OrgFakes, email: string) {
  const user = fakes.addUser({ email })
  return { user, token: fakes.tokenFor(user.id) }
}

function dump(fakes: OrgFakes): string {
  const { users, tokens, orgs, ...rows } = fakes.state
  return JSON.stringify({ users: [...users], orgs: [...orgs], ...rows })
}

const secretOf = (link: string) => link.slice(link.lastIndexOf('/') + 1)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('organizations flag', () => {
  it('keeps the routes at 404 and the capability absent unless enabled and wired', async () => {
    for (const options of [{ enabled: false }, { enabled: true, wired: false }]) {
      const { call, ownerToken, acme } = setup(options)
      for (const [method, path] of [
        ['GET', '/v1/orgs'],
        ['GET', `/v1/orgs/${acme.id}`],
        ['POST', '/v1/invites/accept']
      ]) {
        const answer = await call(method, path, ownerToken, method === 'POST' ? {} : undefined)
        expect([answer.status, answer.body]).toEqual([404, { error: 'not_found' }])
      }
      const caps = await call('POST', '/v1/desktop/auth/capabilities', ownerToken, {})
      expect(caps.status).toBe(200)
      expect('octotek.orgs' in caps.body.capabilities.flags).toBe(false)
    }
  })

  it('adds the capability when on, without changing the session organization list', async () => {
    const { call, ownerToken, owner } = setup()
    const caps = await call('POST', '/v1/desktop/auth/capabilities', ownerToken, {})
    expect(caps.body.capabilities.flags['octotek.orgs']).toBe(true)
    expect(caps.body.organizations).toEqual([{ orgId: owner.id, name: 'Personal', role: 'owner' }])
  })
})

describe('authentication and methods', () => {
  it('answers 401 without a live token and 405 for a wrong method', async () => {
    const { call, ownerToken, acme } = setup()
    for (const [method, path] of [
      ['GET', '/v1/orgs'],
      ['GET', `/v1/orgs/${acme.id}/members`],
      ['POST', `/v1/orgs/${acme.id}/invites`],
      ['POST', '/v1/invites/accept']
    ]) {
      expect((await call(method, path, undefined, {})).status).toBe(401)
      expect((await call(method, path, 'bogus', {})).status).toBe(401)
    }
    const wrong = await call('PUT', `/v1/orgs/${acme.id}`, ownerToken, {})
    expect([wrong.status, wrong.body]).toEqual([405, { error: 'method_not_allowed' }])
    expect((await call('GET', '/v1/invites/accept', ownerToken)).status).toBe(405)
    expect((await call('GET', `/v1/orgs/${acme.id}/nope`, ownerToken)).status).toBe(404)
  })

  it('lists Personal first and never caches', async () => {
    const { call, ownerToken, owner } = setup()
    const list = await call('GET', '/v1/orgs', ownerToken)
    expect(list.response.headers.get('cache-control')).toBe('no-store')
    expect(list.body.organizations.map((o: any) => [o.kind, o.name, o.role])).toEqual([
      ['personal', 'Personal', 'owner'],
      ['team', 'Acme', 'owner']
    ])
    expect(list.body.organizations[0].id).toBe(owner.id)
  })
})

describe('isolation between organizations', () => {
  it('answers a non-member exactly as it answers for an id that does not exist', async () => {
    const { fakes, call, acme, owner } = setup()
    const rival = person(fakes, 'rita@rival.test')
    fakes.seedCompany({ name: 'Rival', owner: rival.user })
    const { invite } = fakes.seedInvite(acme.id, { email: 'new@acme.test', role: 'member' })
    const routes = (org: string): [string, string, unknown?][] => [
      ['GET', `/v1/orgs/${org}`],
      ['PATCH', `/v1/orgs/${org}`, { name: 'Taken over' }],
      ['GET', `/v1/orgs/${org}/members`],
      ['POST', `/v1/orgs/${org}/invites`, { email: 'spy@rival.test', role: 'member' }],
      ['POST', `/v1/orgs/${org}/invites/${invite.id}/resend`],
      ['DELETE', `/v1/orgs/${org}/invites/${invite.id}`],
      ['PATCH', `/v1/orgs/${org}/members/${owner.id}`, { role: 'guest' }],
      ['PATCH', `/v1/orgs/${org}/members/${owner.id}`, { status: 'suspended' }],
      ['DELETE', `/v1/orgs/${org}/members/${owner.id}`],
      ['POST', `/v1/orgs/${org}/leave`],
      ['POST', `/v1/orgs/${org}/transfer`, { userId: rival.user.id }],
      ['GET', `/v1/orgs/${org}/support-access`],
      ['POST', `/v1/orgs/${org}/support-access`, { hours: 24, reason: 'let me in' }],
      ['DELETE', `/v1/orgs/${org}/support-access`],
      ['GET', `/v1/orgs/${org}/audit`]
    ]
    const before = dump(fakes)
    const real = routes(acme.id)
    const missing = routes(NOBODY)
    for (let i = 0; i < real.length; i += 1) {
      const [method, path, body] = real[i]
      const mine = await call(method, path, rival.token, body)
      const none = await call(missing[i][0], missing[i][1], rival.token, missing[i][2])
      expect([method, path, mine.status, mine.body]).toEqual([
        method,
        path,
        404,
        { error: 'org_not_found' }
      ])
      expect([none.status, none.body]).toEqual([mine.status, mine.body])
    }
    expect(dump(fakes)).toBe(before)
    const list = await call('GET', '/v1/orgs', rival.token)
    expect(list.body.organizations.map((o: any) => o.name)).toEqual(['Personal', 'Rival'])
  })

  it('ends access on the very next request after removal', async () => {
    const { fakes, call, acme, ownerToken } = setup()
    const member = person(fakes, 'mia@acme.test')
    fakes.seedMember(acme.id, member.user.id, 'member')
    expect((await call('GET', `/v1/orgs/${acme.id}`, member.token)).status).toBe(200)
    const removed = await call(
      'DELETE',
      `/v1/orgs/${acme.id}/members/${member.user.id}`,
      ownerToken
    )
    expect(removed.body.status).toBe('removed')
    expect((await call('GET', `/v1/orgs/${acme.id}`, member.token)).status).toBe(404)
    expect((await call('GET', `/v1/orgs/${acme.id}/members`, member.token)).status).toBe(404)
  })

  it('shows a guest only their own membership and hides seats from members', async () => {
    const { fakes, call, acme } = setup()
    const guest = person(fakes, 'gus@other.test')
    const member = person(fakes, 'mia@acme.test')
    fakes.seedMember(acme.id, guest.user.id, 'guest')
    fakes.seedMember(acme.id, member.user.id, 'member')
    fakes.seedInvite(acme.id, { email: 'new@acme.test', role: 'member' })
    const seen = await call('GET', `/v1/orgs/${acme.id}/members`, guest.token)
    expect(seen.body.members.map((m: any) => m.email)).toEqual(['gus@other.test'])
    const asMember = await call('GET', `/v1/orgs/${acme.id}/members`, member.token)
    expect(asMember.body.members).toHaveLength(3)
    expect(asMember.body.invites).toEqual([])
    expect((await call('GET', `/v1/orgs/${acme.id}`, member.token)).body.seats).toBeNull()
    expect((await call('GET', `/v1/orgs/${acme.id}/audit`, member.token)).status).toBe(403)
  })
})

describe('invites', () => {
  it('works once, only for the invited email, and stores only the hash', async () => {
    const { fakes, call, acme, ownerToken } = setup()
    const created = await call('POST', `/v1/orgs/${acme.id}/invites`, ownerToken, {
      email: '  New.Person@Acme.test ',
      role: 'member'
    })
    expect(created.status).toBe(201)
    expect(created.body.emailed).toBe(false)
    expect(created.body.invite.email).toBe('new.person@acme.test')
    const secret = secretOf(created.body.link)
    expect(created.body.link).toBe(`${BASE}/join/${secret}`)
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(JSON.stringify(created.body.invite)).not.toContain(secret)

    const stored = fakes.state.invites[0]
    expect(stored.tokenHash).toBe(sha256Hex(secret))
    expect(stored.expiresAt).toBe(fakes.now() + INVITE_TTL_MS)
    expect(dump(fakes)).not.toContain(secret)

    const stranger = person(fakes, 'eve@elsewhere.test')
    const stolen = await call('POST', '/v1/invites/accept', stranger.token, { token: secret })
    expect([stolen.status, stolen.body]).toEqual([403, { error: 'invite_email_mismatch' }])
    expect((await call('GET', `/v1/orgs/${acme.id}`, stranger.token)).status).toBe(404)

    const invited = person(fakes, 'new.person@acme.test')
    const joined = await call('POST', '/v1/invites/accept', invited.token, { token: secret })
    expect(joined.status).toBe(200)
    expect(joined.body.organization).toMatchObject({ id: acme.id, name: 'Acme', role: 'member' })
    expect((await call('GET', `/v1/orgs/${acme.id}`, invited.token)).status).toBe(200)

    const again = await call('POST', '/v1/invites/accept', invited.token, { token: secret })
    expect([again.status, again.body]).toEqual([404, { error: 'invite_not_found' }])
    expect(dump(fakes)).not.toContain(secret)
  })

  it('stops the old link when resent, and refuses revoked and expired links', async () => {
    const { fakes, call, acme, ownerToken } = setup()
    const invited = person(fakes, 'new@acme.test')
    const first = await call('POST', `/v1/orgs/${acme.id}/invites`, ownerToken, {
      email: 'new@acme.test',
      role: 'member'
    })
    const id = first.body.invite.id
    const resent = await call('POST', `/v1/orgs/${acme.id}/invites/${id}/resend`, ownerToken)
    expect(resent.status).toBe(200)
    const [oldSecret, newSecret] = [secretOf(first.body.link), secretOf(resent.body.link)]
    expect(newSecret).not.toBe(oldSecret)
    const stale = await call('POST', '/v1/invites/accept', invited.token, { token: oldSecret })
    expect(stale.status).toBe(404)

    fakes.advance(INVITE_TTL_MS + 1)
    const late = await call('POST', '/v1/invites/accept', invited.token, { token: newSecret })
    expect([late.status, late.body]).toEqual([404, { error: 'invite_not_found' }])

    const second = await call('POST', `/v1/orgs/${acme.id}/invites`, ownerToken, {
      email: 'new@acme.test',
      role: 'member'
    })
    expect(second.status).toBe(201)
    const revoked = await call(
      'DELETE',
      `/v1/orgs/${acme.id}/invites/${second.body.invite.id}`,
      ownerToken
    )
    expect(revoked.body).toEqual({ ok: true })
    const dead = await call('POST', '/v1/invites/accept', invited.token, {
      token: secretOf(second.body.link)
    })
    expect(dead.status).toBe(404)
    expect((await call('GET', `/v1/orgs/${acme.id}`, invited.token)).status).toBe(404)
  })

  it('holds a seat for a pending invite and refuses past the limit', async () => {
    const { fakes, call, acme, ownerToken } = setup()
    fakes.state.orgs.get(acme.id)!.seatLimit = 2
    const invite = (email: string, role = 'member') =>
      call('POST', `/v1/orgs/${acme.id}/invites`, ownerToken, { email, role })
    const first = await invite('a@acme.test')
    expect(first.status).toBe(201)
    const full = await invite('b@acme.test')
    expect([full.status, full.body]).toEqual([409, { error: 'seat_limit_reached' }])
    expect((await invite('a@acme.test')).body).toEqual({ error: 'already_invited' })
    expect((await invite('olivia@acme.test')).body).toEqual({ error: 'already_member' })

    const guest = await invite('guest@other.test', 'guest')
    expect(guest.status).toBe(201)
    const detail = await call('GET', `/v1/orgs/${acme.id}`, ownerToken)
    expect(detail.body.seats).toEqual({
      limit: 2,
      members: 1,
      pendingInvites: 1,
      used: 2,
      available: 0,
      guests: 0
    })

    const guestUser = person(fakes, 'guest@other.test')
    await call('POST', '/v1/invites/accept', guestUser.token, {
      token: secretOf(guest.body.link)
    })
    const promote = await call(
      'PATCH',
      `/v1/orgs/${acme.id}/members/${guestUser.user.id}`,
      ownerToken,
      { role: 'member' }
    )
    expect([promote.status, promote.body]).toEqual([409, { error: 'seat_limit_reached' }])

    await call('DELETE', `/v1/orgs/${acme.id}/invites/${first.body.invite.id}`, ownerToken)
    expect((await invite('b@acme.test')).status).toBe(201)
  })

  it('limits how many invites one person can send per minute', async () => {
    const { fakes, call, acme, ownerToken } = setup()
    // Guests are capped at max(10, 2 x seats); this is about the per-minute limit, not that one.
    fakes.state.orgs.get(acme.id)!.seatLimit = INVITE_CALLS_PER_MINUTE
    const invite = (n: number, token = ownerToken) =>
      call('POST', `/v1/orgs/${acme.id}/invites`, token, {
        email: `guest${n}@other.test`,
        role: 'guest'
      })
    for (let n = 0; n < INVITE_CALLS_PER_MINUTE; n += 1) {
      expect((await invite(n)).status).toBe(201)
    }
    const limited = await invite(100)
    expect([limited.status, limited.body]).toEqual([429, { error: 'rate_limited' }])
    expect(limited.response.headers.get('retry-after')).toBe('60')
    const id = fakes.state.invites[0].id
    const resend = await call('POST', `/v1/orgs/${acme.id}/invites/${id}/resend`, ownerToken)
    expect(resend.status).toBe(429)
    expect(fakes.state.invites).toHaveLength(INVITE_CALLS_PER_MINUTE)

    const admin = person(fakes, 'adam@acme.test')
    fakes.seedMember(acme.id, admin.user.id, 'admin')
    expect((await invite(101, admin.token)).status).toBe(201)
    fakes.advance(60_001)
    expect((await invite(102)).status).toBe(201)
  })

  it('sends the email when it can and still answers when the mailer fails', async () => {
    const sent: Sent[] = []
    const working = setup({ mailer: { sendInvite: async (message) => void sent.push(message) } })
    const ok = await working.call(
      'POST',
      `/v1/orgs/${working.acme.id}/invites`,
      working.ownerToken,
      {
        email: 'new@acme.test',
        role: 'admin'
      }
    )
    expect(ok.body.emailed).toBe(true)
    expect(sent).toEqual([
      {
        to: 'new@acme.test',
        orgName: 'Acme',
        role: 'admin',
        invitedBy: 'olivia@acme.test',
        link: ok.body.link,
        expiresAt: working.fakes.now() + INVITE_TTL_MS
      }
    ])

    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken = setup({
      mailer: {
        sendInvite: async (message) => {
          throw new Error(`smtp down for ${message.to}`)
        }
      }
    })
    const failed = await broken.call(
      'POST',
      `/v1/orgs/${broken.acme.id}/invites`,
      broken.ownerToken,
      { email: 'new@acme.test', role: 'member' }
    )
    expect(failed.status).toBe(201)
    expect(failed.body.emailed).toBe(false)
    expect(broken.fakes.state.invites).toHaveLength(1)
    expect(logged).toHaveBeenCalled()
    expect(JSON.stringify(logged.mock.calls)).not.toContain(secretOf(failed.body.link))
  })
})

describe('roles', () => {
  async function team() {
    const base = setup()
    const admin = person(base.fakes, 'adam@acme.test')
    const member = person(base.fakes, 'mia@acme.test')
    const coOwner = person(base.fakes, 'cora@acme.test')
    base.fakes.seedMember(base.acme.id, admin.user.id, 'admin')
    base.fakes.seedMember(base.acme.id, member.user.id, 'member')
    base.fakes.seedMember(base.acme.id, coOwner.user.id, 'owner')
    const at = (suffix: string) => `/v1/orgs/${base.acme.id}${suffix}`
    return { ...base, admin, member, coOwner, at }
  }

  it('lets only owners and admins manage, and nobody reach above their own role', async () => {
    const { call, at, admin, member, coOwner, owner } = await team()
    const refused = async (
      token: string,
      method: string,
      path: string,
      body: unknown,
      status: number,
      error: string
    ) => {
      const answer = await call(method, path, token, body)
      expect([method, path, answer.status, answer.body]).toEqual([method, path, status, { error }])
    }
    const invite = { email: 'x@acme.test', role: 'member' }
    await refused(member.token, 'POST', at('/invites'), invite, 403, 'forbidden')
    await refused(member.token, 'PATCH', at(''), { name: 'Mine' }, 403, 'forbidden')
    await refused(
      member.token,
      'PATCH',
      at(`/members/${admin.user.id}`),
      { role: 'guest' },
      403,
      'forbidden'
    )
    await refused(
      member.token,
      'POST',
      at('/support-access'),
      { hours: 24, reason: '' },
      403,
      'forbidden'
    )
    await refused(
      admin.token,
      'POST',
      at('/invites'),
      { email: 'x@acme.test', role: 'owner' },
      403,
      'role_not_allowed'
    )
    await refused(
      admin.token,
      'PATCH',
      at(`/members/${coOwner.user.id}`),
      { role: 'member' },
      403,
      'role_not_allowed'
    )
    await refused(
      admin.token,
      'DELETE',
      at(`/members/${coOwner.user.id}`),
      undefined,
      403,
      'role_not_allowed'
    )
    await refused(
      admin.token,
      'PATCH',
      at(`/members/${member.user.id}`),
      { role: 'owner' },
      403,
      'role_not_allowed'
    )
    await refused(admin.token, 'POST', at('/transfer'), { userId: admin.user.id }, 403, 'forbidden')
    await refused(
      admin.token,
      'DELETE',
      at(`/members/${NOBODY}`),
      undefined,
      404,
      'member_not_found'
    )
    const promoted = await call('PATCH', at(`/members/${member.user.id}`), admin.token, {
      role: 'admin'
    })
    expect(promoted.body).toMatchObject({ userId: member.user.id, role: 'admin' })
    expect((await call('GET', at(`/members`), admin.token)).body.members).toContainEqual(
      expect.objectContaining({ userId: owner.id, role: 'owner', isPrimaryOwner: true })
    )
  })

  it('protects the primary owner until ownership is transferred', async () => {
    const { call, at, owner, ownerToken, coOwner } = await team()
    const self = at(`/members/${owner.id}`)
    for (const [method, path, token, body] of [
      ['DELETE', self, coOwner.token, undefined],
      ['PATCH', self, coOwner.token, { status: 'suspended' }],
      ['PATCH', self, coOwner.token, { role: 'admin' }],
      ['POST', at('/leave'), ownerToken, undefined]
    ] as const) {
      const answer = await call(method, path, token, body)
      expect([answer.status, answer.body]).toEqual([409, { error: 'primary_owner_protected' }])
    }
    const moved = await call('POST', at('/transfer'), ownerToken, { userId: coOwner.user.id })
    expect(moved.body).toEqual({ ok: true })
    const roster = (await call('GET', at('/members'), coOwner.token)).body.members
    expect(roster.filter((m: any) => m.isPrimaryOwner).map((m: any) => m.userId)).toEqual([
      coOwner.user.id
    ])
    expect(roster.find((m: any) => m.userId === owner.id).role).toBe('owner')
    expect((await call('POST', at('/leave'), ownerToken)).body).toEqual({ ok: true })
    expect((await call('GET', at(''), ownerToken)).status).toBe(404)
  })

  it('always keeps one active owner', async () => {
    const { fakes, call, acme, owner, ownerToken } = setup()
    // The primary owner has its own rule; this one holds for an organization that has lost its primary.
    fakes.state.members.find((m) => m.userId === owner.id)!.isPrimaryOwner = false
    const self = `/v1/orgs/${acme.id}/members/${owner.id}`
    for (const [method, path, body] of [
      ['PATCH', self, { role: 'admin' }],
      ['POST', `/v1/orgs/${acme.id}/leave`, undefined]
    ] as const) {
      const answer = await call(method, path, ownerToken, body)
      expect([answer.status, answer.body]).toEqual([409, { error: 'last_owner' }])
    }
    // Nobody changes their own status; leaving is its own action.
    for (const [method, body] of [
      ['PATCH', { status: 'suspended' }],
      ['DELETE', undefined]
    ] as const) {
      const answer = await call(method, self, ownerToken, body)
      expect([answer.status, answer.body]).toEqual([403, { error: 'forbidden' }])
    }
    await fakes.store.grantSupportAccess(ownerToken, acme.id, { hours: 24, reason: '' })
    for (const status of ['suspended', 'removed'] as const) {
      await expect(fakes.staff.setMemberStatus(STAFF, acme.id, owner.id, status)).rejects.toEqual(
        new OrgError('role_not_allowed')
      )
    }
  })

  it('refuses member management on a Personal space and changes on a suspended organization', async () => {
    const { fakes, call, acme, owner, ownerToken } = setup()
    await call('GET', '/v1/orgs', ownerToken)
    const personal = await call('POST', `/v1/orgs/${owner.id}/invites`, ownerToken, {
      email: 'x@acme.test',
      role: 'member'
    })
    expect([personal.status, personal.body]).toEqual([400, { error: 'personal_org' }])
    expect((await call('POST', `/v1/orgs/${owner.id}/leave`, ownerToken)).status).toBe(400)

    await fakes.staff.setStatus(STAFF, acme.id, 'suspended')
    const blocked = await call('POST', `/v1/orgs/${acme.id}/invites`, ownerToken, {
      email: 'x@acme.test',
      role: 'member'
    })
    expect([blocked.status, blocked.body]).toEqual([403, { error: 'org_suspended' }])
    expect((await call('GET', `/v1/orgs/${acme.id}`, ownerToken)).body.status).toBe('suspended')
  })
})

describe('support access', () => {
  it('opens staff member actions only while a grant is live', async () => {
    const { fakes, call, acme, ownerToken } = setup()
    const member = person(fakes, 'mia@acme.test')
    fakes.seedMember(acme.id, member.user.id, 'member')
    const path = `/v1/orgs/${acme.id}/support-access`
    const staffActs = () => fakes.staff.setMemberRole(STAFF, acme.id, member.user.id, 'admin')
    const required = new OrgError('support_access_required')

    expect((await call('GET', path, ownerToken)).body).toEqual({ grant: null })
    await expect(staffActs()).rejects.toEqual(required)

    const granted = await call('POST', path, ownerToken, { hours: 24, reason: 'Ticket 42' })
    expect(granted.status).toBe(200)
    expect(granted.body.grant).toMatchObject({
      grantedByEmail: 'olivia@acme.test',
      reason: 'Ticket 42',
      expiresAt: new Date(fakes.now() + 24 * 3_600_000).toISOString(),
      revokedAt: null
    })
    const summary = (await call('GET', `/v1/orgs/${acme.id}`, ownerToken)).body
    expect(summary.supportAccessUntil).toBe(granted.body.grant.expiresAt)
    expect((await staffActs()).role).toBe('admin')

    expect((await call('DELETE', path, ownerToken)).body).toEqual({ ok: true })
    expect((await call('GET', path, ownerToken)).body).toEqual({ grant: null })
    await expect(
      fakes.staff.setMemberStatus(STAFF, acme.id, member.user.id, 'suspended')
    ).rejects.toEqual(required)

    await call('POST', path, ownerToken, { hours: 168 })
    fakes.advance(168 * 3_600_000 + 1)
    expect((await call('GET', path, ownerToken)).body).toEqual({ grant: null })
    await expect(staffActs()).rejects.toEqual(required)
  })

  it('records who did what, from where, newest first', async () => {
    const { fakes, call, acme, ownerToken } = setup()
    const headers = {
      'x-forwarded-for': '203.0.113.7, 10.0.0.1',
      'user-agent': `Browser/${'x'.repeat(400)}`,
      'cf-ray': 'ray-123'
    }
    await call('PATCH', `/v1/orgs/${acme.id}`, ownerToken, { name: ' Acme  Labs ' }, headers)
    await call('POST', `/v1/orgs/${acme.id}/support-access`, ownerToken, { hours: 24 }, headers)
    const staffInvite = await fakes.staff.inviteMember(STAFF, acme.id, {
      email: 'new@acme.test',
      role: 'member',
      tokenHash: sha256Hex('s'),
      expiresAt: fakes.now() + INVITE_TTL_MS
    })
    expect(staffInvite.invitedByStaff).toBe(true)

    const context = fakes.state.audit[0].context!
    expect(context.ip).toBe('203.0.113.7')
    expect(context.requestId).toBe('ray-123')
    expect(context.userAgent).toHaveLength(256)

    const log = await call('GET', `/v1/orgs/${acme.id}/audit?limit=2`, ownerToken)
    expect(log.body.entries.map((e: any) => [e.actorType, e.actorEmail, e.action])).toEqual([
      ['staff', STAFF.email, 'member.invited'],
      ['user', 'olivia@acme.test', 'support_access.granted']
    ])
    const older = await call(
      'GET',
      `/v1/orgs/${acme.id}/audit?before=${log.body.entries[1].id}`,
      ownerToken
    )
    expect(older.body.entries.map((e: any) => [e.action, e.before, e.after])).toEqual([
      ['org.renamed', { name: 'Acme' }, { name: 'Acme Labs' }]
    ])
    expect(JSON.stringify(log.body)).not.toContain('203.0.113.7')
  })
})

describe('input validation', () => {
  it('answers 400 before anything reaches the store', async () => {
    const { fakes, call, acme, owner, ownerToken } = setup()
    const org = `/v1/orgs/${acme.id}`
    const before = dump(fakes)
    const bad: [string, string, unknown?][] = [
      ['GET', '/v1/orgs/not-a-uuid'],
      ['DELETE', `${org}/members/42`],
      ['DELETE', `${org}/invites/42`],
      ['POST', `${org}/invites/42/resend`],
      ['PATCH', org, { name: '' }],
      ['PATCH', org, { name: 'x'.repeat(81) }],
      ['PATCH', org, { name: 42 }],
      ['PATCH', org, []],
      ['POST', `${org}/invites`, { email: 'not-an-email', role: 'member' }],
      ['POST', `${org}/invites`, { email: `${'a'.repeat(250)}@acme.test`, role: 'member' }],
      ['POST', `${org}/invites`, { email: 'a@acme.test, b@acme.test', role: 'member' }],
      ['POST', `${org}/invites`, { email: 'a@acme.test', role: 'superuser' }],
      ['POST', `${org}/invites`, { email: 'a@acme.test' }],
      ['PATCH', `${org}/members/${owner.id}`, {}],
      ['PATCH', `${org}/members/${owner.id}`, { role: 'admin', status: 'active' }],
      ['PATCH', `${org}/members/${owner.id}`, { status: 'deleted' }],
      ['POST', `${org}/transfer`, { userId: 'someone' }],
      ['POST', `${org}/support-access`, { hours: 1, reason: 'short' }],
      ['POST', `${org}/support-access`, { hours: '24', reason: 'text' }],
      ['POST', `${org}/support-access`, { hours: 24, reason: 'x'.repeat(501) }],
      ['GET', `${org}/audit?limit=0`],
      ['GET', `${org}/audit?limit=201`],
      ['GET', `${org}/audit?before=abc`],
      ['POST', '/v1/invites/accept', {}],
      ['POST', '/v1/invites/accept', { token: 'short' }],
      ['POST', '/v1/invites/accept', { token: `${'a'.repeat(42)}/` }]
    ]
    for (const [method, path, body] of bad) {
      const answer = await call(method, path, ownerToken, body)
      expect([method, path, body, answer.status, answer.body]).toEqual([
        method,
        path,
        body,
        400,
        { error: 'invalid_request' }
      ])
    }
    const notJson = await call('POST', `${org}/invites`, ownerToken, undefined)
    expect(notJson.status).toBe(400)
    expect(dump(fakes)).toBe(before)
  })
})

describe('invite email', () => {
  const message: Sent = {
    to: 'new@acme.test',
    orgName: 'Acme',
    role: 'admin',
    invitedBy: 'Olivia Owner',
    link: 'https://portal.octotek.io/join/abc_DEF-123',
    expiresAt: Date.UTC(2027, 0, 6, 12)
  }

  it('says who, what, and the terms of the link', () => {
    const { subject, html, text } = inviteEmail(message)
    expect(subject).toBe('Join Acme on Pintella™')
    for (const body of [html, text]) {
      expect(body).toContain('Olivia Owner invited you to join Acme on Pintella™ as an admin')
      expect(body).toContain('https://portal.octotek.io/join/abc_DEF-123')
      expect(body).toContain('works once, only for new@acme.test, and until January 6, 2027')
      expect(body).not.toContain('—')
    }
    expect(html).toContain('href="https://portal.octotek.io/join/abc_DEF-123"')
    expect(inviteEmail({ ...message, invitedBy: null }).text).toContain('OctoTEK invited you')
  })

  it('escapes every value it interpolates', () => {
    const hostile = inviteEmail({
      ...message,
      to: '"><img src=x onerror=1>@acme.test',
      orgName: '<script>alert(1)</script>\r\nBcc: all@acme.test',
      invitedBy: 'Eve <b onclick="x">&amp;</b>',
      link: 'https://portal.octotek.io/join/abc"><script>alert(2)</script>'
    })
    expect(hostile.html).not.toMatch(/<script|<img src=x|<b |onclick="/)
    expect(hostile.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(hostile.html).toContain('Eve &lt;b onclick=&quot;x&quot;&gt;&amp;amp;&lt;/b&gt;')
    expect(hostile.subject).not.toMatch(/[\r\n]/)
    const href = /<a href="([^"]*)"/.exec(hostile.html)![1]
    expect(href).not.toMatch(/[<>]/)
    expect(inviteEmail({ ...message, link: 'javascript:alert(1)' }).html).not.toContain(
      'javascript:'
    )
  })

  it('posts to Resend with the key and reports a refusal without the body', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    let status = 200
    const mailer = createResendMailer({
      apiKey: 're_test',
      from: 'Pintella <login@octotek.io>',
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({ url, init })
        return new Response(JSON.stringify({ echo: message.link }), { status })
      }) as typeof fetch
    })
    await mailer.sendInvite(message)
    expect(calls[0].url).toBe('https://api.resend.com/emails')
    expect(new Headers(calls[0].init.headers).get('authorization')).toBe('Bearer re_test')
    const sent = JSON.parse(String(calls[0].init.body))
    expect(sent).toMatchObject({
      from: 'Pintella <login@octotek.io>',
      to: ['new@acme.test'],
      subject: 'Join Acme on Pintella™'
    })
    expect(sent.html).toContain(message.link)
    expect(sent.text).toContain(message.link)
    status = 422
    await expect(mailer.sendInvite(message)).rejects.toThrow(/^resend_422$/)
  })
})
