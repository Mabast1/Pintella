import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  auditActions,
  closePool,
  inDays,
  join,
  makeCompany,
  makePerson,
  makeStaff,
  outcome,
  rpc,
  sql,
  tokenHash,
  type Staff
} from './helpers'

afterAll(closePool)

let staff: Staff
beforeAll(async () => {
  staff = await makeStaff()
})

const slugOf = () => `acme-${tokenHash().slice(0, 8)}`
const createArgs = (overrides: Record<string, unknown> = {}) => ({
  ...staff,
  p_name: 'Acme Ltd',
  p_slug: slugOf(),
  p_plan_key: 'team',
  p_seat_limit: 5,
  p_owner_email: `owner-${tokenHash().slice(0, 8)}@example.test`,
  p_billing_email: null,
  p_notes: null,
  p_token_hash: tokenHash(),
  p_expires_at: inDays(14),
  ...overrides
})
const platformLog = async (staffUser: string) =>
  sql<{ action: string; detail: string; target_user_id: string | null }>(
    'select action, detail, target_user_id from public.octotek_admin_audit where staff_user_id = $1 order by id',
    [staffUser]
  )

describe('staff console functions', () => {
  it('refuse anyone who is not in the staff table, and a mismatched id and email', async () => {
    const stranger = await makePerson('stranger')
    const other = await makeStaff()
    const organization = await makeCompany(5, staff)
    const impostors = [
      { p_staff_user: stranger.id, p_staff_email: stranger.email },
      { p_staff_user: stranger.id, p_staff_email: staff.p_staff_email },
      { p_staff_user: staff.p_staff_user, p_staff_email: other.p_staff_email },
      { p_staff_user: staff.p_staff_user, p_staff_email: null },
      { p_staff_user: null, p_staff_email: staff.p_staff_email }
    ]
    const fresh = { p_token_hash: tokenHash(), p_expires_at: inDays(14) }
    for (const who of impostors) {
      const calls: Array<[string, Record<string, unknown>]> = [
        ['octotek_staff_org_create', createArgs(who)],
        [
          'octotek_staff_org_update',
          { ...who, p_org: organization.id, p_changes: { seatLimit: 99 } }
        ],
        ['octotek_staff_org_set_status', { ...who, p_org: organization.id, p_status: 'suspended' }],
        [
          'octotek_staff_org_invite_owner',
          { ...who, p_org: organization.id, p_email: 'x@example.test', ...fresh }
        ],
        [
          'octotek_staff_org_invite_member',
          { ...who, p_org: organization.id, p_email: 'x@example.test', p_role: 'member', ...fresh }
        ],
        [
          'octotek_staff_org_member_set_role',
          { ...who, p_org: organization.id, p_user: organization.owner.id, p_role: 'guest' }
        ],
        [
          'octotek_staff_org_member_set_status',
          { ...who, p_org: organization.id, p_user: organization.owner.id, p_status: 'removed' }
        ]
      ]
      for (const [name, args] of calls) {
        expect(await outcome(rpc('service', name, args)), name).toBe('forbidden')
      }
    }
    expect((await rpc('service', 'octotek_staff_org', { p_org: organization.id })).seatLimit).toBe(
      5
    )
  })

  it('create an organization with its first owner invite in one step', async () => {
    const mine = await makeStaff()
    const args = createArgs({
      ...mine,
      p_name: '  Globex   Corp ',
      p_slug: slugOf().toUpperCase(),
      p_owner_email: 'Founder@Globex.Example',
      p_billing_email: 'Accounts@Globex.Example',
      p_notes: 'Invoice ref 42'
    })
    const detail = await rpc('service', 'octotek_staff_org_create', args)
    expect(detail).toMatchObject({
      name: 'Globex Corp',
      slug: String(args.p_slug).toLowerCase(),
      status: 'active',
      planKey: 'team',
      planName: 'Team',
      seatLimit: 5,
      seatsUsed: 1,
      members: 0,
      primaryOwnerEmail: null,
      pendingOwnerEmail: 'founder@globex.example',
      supportAccessUntil: null,
      seats: { limit: 5, members: 0, pendingInvites: 1, used: 1, available: 4, guests: 0 },
      billingEmail: 'accounts@globex.example',
      notes: 'Invoice ref 42',
      limits: { seats: 5, storage_bytes: 107374182400, documents: 50000 },
      supportGrant: null
    })
    expect(detail.roster.members).toEqual([])
    expect(detail.roster.invites).toHaveLength(1)
    expect(detail.roster.invites[0]).toMatchObject({
      email: 'founder@globex.example',
      role: 'owner',
      status: 'pending',
      invitedByStaff: true,
      invitedByEmail: mine.p_staff_email
    })
    expect(detail.recentAudit.map((entry: { action: string }) => entry.action)).toEqual([
      'member.invited',
      'org.created'
    ])
    expect(
      detail.recentAudit.every((entry: { actorType: string }) => entry.actorType === 'staff')
    ).toBe(true)
    expect(JSON.stringify(detail)).not.toContain(String(args.p_token_hash))
    expect(await platformLog(mine.p_staff_user)).toEqual([
      { action: 'org.create', detail: `Globex Corp (${detail.slug})`, target_user_id: null }
    ])

    // The founder accepts and becomes primary owner.
    const [founder] = await sql<{ id: string }>(
      `insert into auth.users (email, email_confirmed_at) values ('founder@globex.example', now()) returning id`
    )
    await rpc({ id: founder.id, email: 'founder@globex.example' }, 'octotek_org_invite_accept', {
      p_token_hash: args.p_token_hash
    })
    const after = await rpc('service', 'octotek_staff_org', { p_org: detail.id })
    expect(after).toMatchObject({
      primaryOwnerEmail: 'founder@globex.example',
      pendingOwnerEmail: null,
      members: 1
    })
    await sql('delete from auth.users where id = $1', [founder.id])
  })

  it('validate everything about a new organization and leave nothing behind when refused', async () => {
    const taken = await makeCompany(3, staff)
    const [{ n: before }] = await sql<{ n: number }>(
      'select count(*)::int as n from public.octotek_orgs'
    )
    const refusals: Array<[Record<string, unknown>, string]> = [
      [{ p_slug: 'a' }, 'invalid_request'],
      [{ p_slug: '-leading' }, 'invalid_request'],
      [{ p_slug: 'trailing-' }, 'invalid_request'],
      [{ p_slug: 'has space' }, 'invalid_request'],
      [{ p_slug: 'x'.repeat(41) }, 'invalid_request'],
      [{ p_slug: taken.slug }, 'slug_taken'],
      [{ p_slug: taken.slug.toUpperCase() }, 'slug_taken'],
      ...[
        'admin',
        'api',
        'app',
        'join',
        'login',
        'company',
        'octotek',
        'pintella',
        'support',
        'www'
      ].map(
        (reserved) => [{ p_slug: reserved }, 'slug_taken'] as [Record<string, unknown>, string]
      ),
      [{ p_name: '' }, 'invalid_request'],
      [{ p_name: '   ' }, 'invalid_request'],
      [{ p_name: 'x'.repeat(81) }, 'invalid_request'],
      [{ p_name: 'Evil\u202eCorp' }, 'invalid_request'],
      [{ p_plan_key: 'individual' }, 'invalid_request'],
      [{ p_plan_key: 'enterprise' }, 'invalid_request'],
      [{ p_seat_limit: 0 }, 'invalid_request'],
      [{ p_seat_limit: 100001 }, 'invalid_request'],
      [{ p_seat_limit: null }, 'invalid_request'],
      [{ p_owner_email: 'nobody' }, 'invalid_request'],
      [{ p_billing_email: 'nobody' }, 'invalid_request'],
      [{ p_notes: 'x'.repeat(2001) }, 'invalid_request'],
      [{ p_token_hash: 'abc' }, 'invalid_request'],
      [{ p_expires_at: inDays(-1) }, 'invalid_request']
    ]
    for (const [overrides, expected] of refusals) {
      expect(
        await outcome(rpc('service', 'octotek_staff_org_create', createArgs(overrides))),
        JSON.stringify(overrides)
      ).toBe(expected)
    }
    const [{ n: after }] = await sql<{ n: number }>(
      'select count(*)::int as n from public.octotek_orgs'
    )
    expect(after).toBe(before)
    await sql(`update public.octotek_plans set active = false where key = 'team'`)
    try {
      expect(await outcome(rpc('service', 'octotek_staff_org_create', createArgs()))).toBe(
        'invalid_request'
      )
    } finally {
      await sql(`update public.octotek_plans set active = true where key = 'team'`)
    }
  })

  it('update only the fields named, and tell "leave alone" from "clear"', async () => {
    const mine = await makeStaff()
    const organization = await makeCompany(5, mine)
    const update = (p_changes: unknown) =>
      rpc('service', 'octotek_staff_org_update', { ...mine, p_org: organization.id, p_changes })

    let detail = await update({ notes: 'Contact: Sam', billingEmail: 'Bills@Example.Test' })
    expect(detail).toMatchObject({
      notes: 'Contact: Sam',
      billingEmail: 'bills@example.test',
      name: organization.name,
      seatLimit: 5
    })
    detail = await update({ name: 'New Name' })
    expect(detail).toMatchObject({
      notes: 'Contact: Sam',
      billingEmail: 'bills@example.test',
      name: 'New Name'
    })
    detail = await update({ notes: null })
    expect(detail).toMatchObject({ notes: null, billingEmail: 'bills@example.test' })
    detail = await update({ billingEmail: null, seatLimit: 7 })
    expect(detail).toMatchObject({
      notes: null,
      billingEmail: null,
      seatLimit: 7,
      name: 'New Name'
    })

    for (const bad of [
      null,
      [],
      '"text"',
      { slug: 'other' },
      { name: 5 },
      { name: '' },
      { planKey: 'individual' },
      { planKey: null },
      { billingEmail: 'nope' },
      { billingEmail: 5 },
      { notes: 5 },
      { seatLimit: null },
      { status: 'suspended' }
    ]) {
      expect(await outcome(update(bad === null ? null : bad)), JSON.stringify(bad)).toBe(
        'invalid_request'
      )
    }
    expect(await rpc('service', 'octotek_staff_org', { p_org: organization.id })).toMatchObject({
      name: 'New Name',
      seatLimit: 7
    })

    // The organization sees what changed about it, but never the staff notes.
    const audit = await rpc(organization.owner, 'octotek_org_audit_list', {
      p_org: organization.id
    })
    expect(JSON.stringify(audit)).not.toContain('Contact: Sam')
    expect(
      audit
        .filter((entry: { actorType: string }) => entry.actorType === 'staff')
        .map((entry: { action: string }) => entry.action)
    ).toEqual([
      'org.billing_changed',
      'org.seats_changed',
      'org.renamed',
      'org.billing_changed',
      'member.invited',
      'org.created'
    ])
    const log = await platformLog(mine.p_staff_user)
    expect(log.map((row) => row.action)).toEqual([
      'org.create',
      'org.update',
      'org.update',
      'org.update',
      'org.update'
    ])
    expect(log[1].detail).toContain('notes')
    expect(log[1].detail).not.toContain('Sam')
  })

  it('suspend, schedule deletion and reactivate, each in both logs', async () => {
    const mine = await makeStaff()
    const organization = await makeCompany(5, mine)
    const setStatus = (p_status: string) =>
      rpc('service', 'octotek_staff_org_set_status', { ...mine, p_org: organization.id, p_status })
    expect(await outcome(setStatus('gone'))).toBe('invalid_request')
    expect((await setStatus('suspended')).status).toBe('suspended')
    expect((await setStatus('suspended')).status).toBe('suspended')
    expect((await setStatus('scheduled_deletion')).status).toBe('scheduled_deletion')
    const [scheduled] = await sql<{ delete_after: Date | null }>(
      'select delete_after from public.octotek_orgs where id = $1',
      [organization.id]
    )
    expect(scheduled.delete_after).not.toBeNull()
    expect((await setStatus('active')).status).toBe('active')
    const [active] = await sql<{ delete_after: Date | null }>(
      'select delete_after from public.octotek_orgs where id = $1',
      [organization.id]
    )
    expect(active.delete_after).toBeNull()
    expect(
      (await auditActions(organization.id)).filter((action) => action === 'org.status_changed')
    ).toHaveLength(3)
    expect(
      (await platformLog(mine.p_staff_user)).filter((row) => row.action === 'org.status')
    ).toHaveLength(3)
    expect(
      await outcome(
        rpc('service', 'octotek_staff_org_set_status', {
          ...mine,
          p_org: '11111111-1111-4111-8111-111111111111',
          p_status: 'suspended'
        })
      )
    ).toBe('org_not_found')
  })

  it('reissue the owner invite freely until an owner exists, then only with support access', async () => {
    const mine = await makeStaff()
    const first = createArgs({ ...mine, p_seat_limit: 1 })
    const detail = await rpc('service', 'octotek_staff_org_create', first)
    const inviteOwner = (email: string, hash = tokenHash()) =>
      rpc('service', 'octotek_staff_org_invite_owner', {
        ...mine,
        p_org: detail.id,
        p_email: email,
        p_token_hash: hash,
        p_expires_at: inDays(14)
      })

    // A typo in the first invite: the new one replaces it, even with a single seat.
    const owner = await makePerson('realowner')
    const hash = tokenHash()
    const reissued = await inviteOwner(owner.email, hash)
    expect(reissued).toMatchObject({
      email: owner.email,
      role: 'owner',
      invitedByStaff: true,
      status: 'pending'
    })
    const typo = { id: owner.id, email: String(first.p_owner_email) }
    expect(
      await outcome(rpc(typo, 'octotek_org_invite_accept', { p_token_hash: first.p_token_hash }))
    ).toBe('invite_not_found')
    expect(
      (await rpc('service', 'octotek_staff_org', { p_org: detail.id })).pendingOwnerEmail
    ).toBe(owner.email)

    const joined = await rpc(owner, 'octotek_org_invite_accept', { p_token_hash: hash })
    expect(joined).toMatchObject({ role: 'owner', isPrimaryOwner: true })

    // Now the organization has an owner: staff cannot add another without being let in.
    expect(await outcome(inviteOwner('second@example.test'))).toBe('support_access_required')
    await rpc('service', 'octotek_staff_org_update', {
      ...mine,
      p_org: detail.id,
      p_changes: { seatLimit: 3 }
    })
    await rpc(owner, 'octotek_org_support_grant', {
      p_org: detail.id,
      p_hours: 24,
      p_reason: 'add a second owner'
    })
    const second = await makePerson('second')
    const secondHash = tokenHash()
    // Staff act at admin level: once an organization has an owner, only its owners make more.
    expect(await outcome(inviteOwner(second.email, secondHash))).toBe('role_not_allowed')
    expect(
      (await platformLog(mine.p_staff_user)).filter((row) => row.action === 'org.invite_owner')
    ).toHaveLength(1)
  })

  it('act on members only while the organization has support access switched on', async () => {
    const mine = await makeStaff()
    const organization = await makeCompany(6, mine)
    const p_org = organization.id
    const member = await join(organization, 'member')
    const secondOwner = await join(organization, 'owner')
    const fresh = () => ({ p_token_hash: tokenHash(), p_expires_at: inDays(14) })
    const inviteMember = (role = 'member') =>
      rpc('service', 'octotek_staff_org_invite_member', {
        ...mine,
        p_org,
        p_email: `staff-added-${tokenHash().slice(0, 6)}@example.test`,
        p_role: role,
        ...fresh()
      })
    const setRole = (user: string, role: string) =>
      rpc('service', 'octotek_staff_org_member_set_role', {
        ...mine,
        p_org,
        p_user: user,
        p_role: role
      })
    const setStatus = (user: string, status: string) =>
      rpc('service', 'octotek_staff_org_member_set_status', {
        ...mine,
        p_org,
        p_user: user,
        p_status: status
      })
    const all = async () => [
      await outcome(inviteMember()),
      await outcome(setRole(member.id, 'admin')),
      await outcome(setStatus(member.id, 'suspended'))
    ]

    const before = await auditActions(p_org)
    expect(await all()).toEqual([
      'support_access_required',
      'support_access_required',
      'support_access_required'
    ])
    expect(await auditActions(p_org)).toEqual(before)

    const grant = await rpc(organization.owner, 'octotek_org_support_grant', {
      p_org,
      p_hours: 168,
      p_reason: '  onboarding help  '
    })
    expect(grant).toMatchObject({
      grantedByEmail: organization.owner.email,
      reason: 'onboarding help',
      revokedAt: null
    })
    expect(Date.parse(grant.expiresAt) - Date.parse(grant.startsAt)).toBe(168 * 3600_000)
    expect(await rpc(organization.owner, 'octotek_org_support_get', { p_org })).toEqual(grant)
    const detail = await rpc('service', 'octotek_staff_org', { p_org })
    expect(detail.supportGrant).toEqual(grant)
    expect(detail.supportAccessUntil).toBe(grant.expiresAt)
    expect((await rpc(member, 'octotek_org_get', { p_org })).supportAccessUntil).toBe(
      grant.expiresAt
    )

    expect(await all()).toEqual(['ok', 'ok', 'ok'])
    expect(await setStatus(member.id, 'active')).toMatchObject({
      userId: member.id,
      role: 'admin',
      status: 'active'
    })

    // Staff act with an admin's rank: owners are out of reach, and nobody is made one.
    expect(await outcome(setRole(organization.owner.id, 'admin'))).toBe('role_not_allowed')
    expect(await outcome(setStatus(organization.owner.id, 'removed'))).toBe('role_not_allowed')
    expect(await outcome(setRole(secondOwner.id, 'member'))).toBe('role_not_allowed')
    expect(await outcome(setRole(member.id, 'owner'))).toBe('role_not_allowed')
    expect(await outcome(setRole('11111111-1111-4111-8111-111111111111', 'member'))).toBe(
      'member_not_found'
    )
    await rpc('service', 'octotek_staff_org_update', {
      ...mine,
      p_org,
      p_changes: { seatLimit: 4 }
    })
    expect(await outcome(inviteMember())).toBe('seat_limit_reached')
    expect(await outcome(inviteMember('guest'))).toBe('ok')

    // In the organization's own log, as staff, by name.
    const audit = await rpc(organization.owner, 'octotek_org_audit_list', { p_org, p_limit: 200 })
    const byStaff = audit.filter((entry: { actorType: string }) => entry.actorType === 'staff')
    expect(
      byStaff.every((entry: { actorEmail: string }) => entry.actorEmail === mine.p_staff_email)
    ).toBe(true)
    expect(byStaff.map((entry: { action: string }) => entry.action).reverse()).toEqual([
      'org.created',
      'member.invited',
      'member.invited',
      'member.role_changed',
      'member.suspended',
      'member.reactivated',
      'org.seats_changed',
      'member.invited'
    ])
    const actions = (await platformLog(mine.p_staff_user)).map((row) => row.action)
    expect(actions).toEqual([
      'org.create',
      'org.invite_member',
      'org.member_role',
      'org.member_status',
      'org.member_status',
      'org.update',
      'org.invite_member'
    ])

    // Switched off again, or run out: the door closes at once.
    await rpc(organization.owner, 'octotek_org_support_revoke', { p_org })
    expect(await rpc(organization.owner, 'octotek_org_support_get', { p_org })).toBeNull()
    expect(await all()).toEqual([
      'support_access_required',
      'support_access_required',
      'support_access_required'
    ])
    await rpc(organization.owner, 'octotek_org_support_grant', {
      p_org,
      p_hours: 24,
      p_reason: null
    })
    await sql(
      `update public.octotek_org_support_grants
          set starts_at = now() - interval '2 days', expires_at = now() - interval '1 second'
        where org_id = $1 and revoked_at is null`,
      [p_org]
    )
    expect(await all()).toEqual([
      'support_access_required',
      'support_access_required',
      'support_access_required'
    ])
    expect((await rpc('service', 'octotek_staff_org', { p_org })).supportAccessUntil).toBeNull()
  })

  it('accept only the three support durations and a short reason', async () => {
    const organization = await makeCompany(3, staff)
    const grant = (p_hours: unknown, p_reason: unknown = 'x') =>
      rpc(organization.owner, 'octotek_org_support_grant', {
        p_org: organization.id,
        p_hours,
        p_reason
      })
    for (const hours of [0, 1, 23, 25, 48, 673, 100000, -24, null]) {
      expect(await outcome(grant(hours)), String(hours)).toBe('invalid_request')
    }
    expect(await outcome(grant(24, 'x'.repeat(501)))).toBe('invalid_request')
    expect(await outcome(grant(24, 'x'.repeat(500)))).toBe('ok')
    // A new grant replaces the live one: exactly one is ever live.
    const second = await grant(672, 'longer')
    const [{ live }] = await sql<{ live: number }>(
      `select count(*)::int as live from public.octotek_org_support_grants
        where org_id = $1 and revoked_at is null and expires_at > now()`,
      [organization.id]
    )
    expect(live).toBe(1)
    expect(
      (await rpc(organization.owner, 'octotek_org_support_get', { p_org: organization.id })).id
    ).toBe(second.id)
    // Revoking twice is fine.
    await rpc(organization.owner, 'octotek_org_support_revoke', { p_org: organization.id })
    expect(
      await outcome(
        rpc(organization.owner, 'octotek_org_support_revoke', { p_org: organization.id })
      )
    ).toBe('ok')
  })

  it('list and search organizations by name, address part or owner email', async () => {
    const mine = await makeStaff()
    const tag = tokenHash().slice(0, 10)
    const ownerEmail = `boss-${tag}@example.test`
    const one = await rpc(
      'service',
      'octotek_staff_org_create',
      createArgs({
        ...mine,
        p_name: `Zeta ${tag} One`,
        p_slug: `one-${tag}`,
        p_owner_email: ownerEmail
      })
    )
    const two = await rpc(
      'service',
      'octotek_staff_org_create',
      createArgs({
        ...mine,
        p_name: `Zeta ${tag} Two`,
        p_slug: `two-${tag}`
      })
    )
    const search = (p_search: string | null, extra: Record<string, unknown> = {}) =>
      rpc('service', 'octotek_staff_orgs', { p_search, ...extra })

    const byName = await search(`zeta ${tag}`)
    expect(byName.total).toBe(2)
    expect(byName.orgs.map((org: { id: string }) => org.id)).toEqual([two.id, one.id])
    expect(Object.keys(byName.orgs[0]).sort()).toEqual([
      'createdAt',
      'id',
      'members',
      'name',
      'pendingOwnerEmail',
      'planKey',
      'planName',
      'primaryOwnerEmail',
      'seatLimit',
      'seatsUsed',
      'slug',
      'status',
      'supportAccessUntil'
    ])
    expect((await search(`ONE-${tag}`)).orgs.map((org: { id: string }) => org.id)).toEqual([one.id])
    expect(
      (await search(ownerEmail.toUpperCase())).orgs.map((org: { id: string }) => org.id)
    ).toEqual([one.id])
    expect(await search(`no-such-${tag}`)).toEqual({ total: 0, orgs: [] })
    // Wildcards typed into the box are matched as themselves.
    expect((await search(`%${tag}%_`)).total).toBe(0)

    const paged = await search(`zeta ${tag}`, { p_limit: 1, p_offset: 1 })
    expect(paged.total).toBe(2)
    expect(paged.orgs.map((org: { id: string }) => org.id)).toEqual([one.id])
    expect((await search(`zeta ${tag}`, { p_limit: 0 })).orgs).toHaveLength(1)
    expect((await search(`zeta ${tag}`, { p_limit: -1, p_offset: -10 })).orgs).toHaveLength(1)

    // Personal spaces are not organizations: never listed, never opened.
    const person = await makePerson('solo')
    await rpc(person, 'octotek_my_orgs')
    const everything = await search(null, { p_limit: 100000 })
    expect(everything.orgs.length).toBeLessThanOrEqual(200)
    expect(everything.orgs.every((org: { slug: string | null }) => org.slug !== null)).toBe(true)
    expect(await rpc('service', 'octotek_staff_org', { p_org: person.id })).toBeNull()
    expect(
      await rpc('service', 'octotek_staff_org', { p_org: '11111111-1111-4111-8111-111111111111' })
    ).toBeNull()
    expect(
      await outcome(
        rpc('service', 'octotek_staff_org_update', {
          ...mine,
          p_org: person.id,
          p_changes: { seatLimit: 50 }
        })
      )
    ).toBe('personal_org')
  })

  it('list the plans and preview an invite link', async () => {
    const plans = await rpc('service', 'octotek_staff_plans')
    expect(plans).toEqual([
      {
        key: 'individual',
        name: 'Individual',
        kind: 'individual',
        limits: { seats: 1, storage_bytes: 1073741824, documents: 500 }
      },
      {
        key: 'team',
        name: 'Team',
        kind: 'team',
        limits: { storage_bytes: 107374182400, documents: 50000 }
      }
    ])

    const args = createArgs()
    const detail = await rpc('service', 'octotek_staff_org_create', args)
    const preview = await rpc('service', 'octotek_staff_invite_preview', {
      p_token_hash: args.p_token_hash
    })
    expect(preview).toMatchObject({
      orgName: 'Acme Ltd',
      orgSlug: detail.slug,
      email: args.p_owner_email,
      role: 'owner',
      status: 'pending'
    })
    expect(Object.keys(preview).sort()).toEqual([
      'email',
      'expiresAt',
      'orgName',
      'orgSlug',
      'role',
      'status'
    ])
    expect(
      await rpc('service', 'octotek_staff_invite_preview', { p_token_hash: tokenHash() })
    ).toBeNull()
    await sql(
      `update public.octotek_org_invites set expires_at = now() - interval '1 second' where token_hash = $1`,
      [args.p_token_hash]
    )
    expect(
      (await rpc('service', 'octotek_staff_invite_preview', { p_token_hash: args.p_token_hash }))
        .status
    ).toBe('expired')
  })

  it('resolve limits as plan defaults, then the organization overrides, then its seats', async () => {
    const organization = await makeCompany(8, staff)
    await sql(
      `update public.octotek_orgs set limit_overrides = '{"documents": 99, "seats": 1, "junk": "text"}' where id = $1`,
      [organization.id]
    )
    const detail = await rpc(organization.owner, 'octotek_org_get', { p_org: organization.id })
    expect(detail.limits).toEqual({ seats: 8, storage_bytes: 107374182400, documents: 99 })
  })
})
