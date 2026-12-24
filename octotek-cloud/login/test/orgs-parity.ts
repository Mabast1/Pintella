import { randomBytes, randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import {
  INVITE_TTL_MS,
  OrgError,
  type OrgAuditEntry,
  type OrgRole,
  type OrgStore,
  type StaffActor,
  type StaffOrgStore
} from '../src/orgs/types'

// One scenario, two runs: against the in-memory fake (npm test) and against the real SQL through
// the real store (npm run test:db). Every expectation is written once, here, so the fake the
// console tests rely on cannot drift from the database rules.

export type ParityPerson = { id: string; email: string; token: string }

export type ParityWorld = {
  store: OrgStore
  staff: StaffOrgStore
  staffActor: StaffActor
  now(): number
  /** A signed-in person with a login of their own. */
  person(label: string, options?: { confirmed?: boolean }): Promise<ParityPerson>
  /** A pending invite put in place without the rules, for states the functions never produce. */
  plantInvite(
    orgId: string,
    email: string,
    role: OrgRole
  ): Promise<{ id: string; tokenHash: string }>
  expireInvite(inviteId: string): Promise<void>
  /** Deletes the login the way Supabase Auth does: memberships and Personal space go with it. */
  deletePerson(id: string): Promise<void>
}

const DAY_MS = 24 * 60 * 60_000
const hash = (): string => randomBytes(32).toString('hex')

async function code(work: Promise<unknown>): Promise<string> {
  try {
    await work
    return 'ok'
  } catch (error) {
    if (error instanceof OrgError) {
      return error.code
    }
    throw error
  }
}

async function auditTrail(
  world: ParityWorld,
  token: string,
  orgId: string
): Promise<OrgAuditEntry[]> {
  const all: OrgAuditEntry[] = []
  for (;;) {
    const page = await world.store.audit(token, orgId, { limit: 200, beforeId: all.at(-1)?.id })
    all.push(...page)
    if (page.length < 200) {
      return all.reverse()
    }
  }
}

export async function runParityScenario(world: ParityWorld): Promise<void> {
  const { store, staff, staffActor: by } = world
  const run = randomBytes(4).toString('hex')
  const slug = `parity-${run}`
  const inTwoWeeks = () => world.now() + INVITE_TTL_MS
  const address = (label: string) => `${label}.${run}@parity.test`
  const olive = await world.person(`olive.${run}`)
  const adam = await world.person(`adam.${run}`)
  const mia = await world.person(`mia.${run}`)
  const gus = await world.person(`gus.${run}`)
  const sam = await world.person(`sam.${run}`)
  const oscar = await world.person(`oscar.${run}`)
  const otto = await world.person(`otto.${run}`)
  const uma = await world.person(`uma.${run}`, { confirmed: false })

  // ---- staff create an organization: every input is checked, and a refusal leaves nothing behind

  const base = {
    name: `Parity ${run}`,
    slug,
    planKey: 'team',
    seatLimit: 4,
    ownerEmail: olive.email,
    tokenHash: hash(),
    expiresAt: inTwoWeeks()
  }
  expect(await code(staff.create(by, { ...base, slug: 'No Spaces' }))).toBe('invalid_request')
  expect(await code(staff.create(by, { ...base, slug: 'admin' }))).toBe('slug_taken')
  expect(await code(staff.create(by, { ...base, planKey: 'individual' }))).toBe('invalid_request')
  expect(await code(staff.create(by, { ...base, seatLimit: 0 }))).toBe('invalid_request')
  expect(await code(staff.create(by, { ...base, seatLimit: 100_001 }))).toBe('invalid_request')
  expect(await code(staff.create(by, { ...base, name: 'a\u202eb' }))).toBe('invalid_request')
  expect(await code(staff.create(by, { ...base, billingEmail: 'nope' }))).toBe('invalid_request')
  expect(await code(staff.create(by, { ...base, ownerEmail: 'nope' }))).toBe('invalid_request')
  expect(await code(staff.create(by, { ...base, tokenHash: 'short' }))).toBe('invalid_request')
  expect(await code(staff.create(by, { ...base, expiresAt: world.now() + 31 * DAY_MS }))).toBe(
    'invalid_request'
  )
  expect((await staff.list(slug, 10, 0)).total).toBe(0)

  const created = await staff.create(by, { ...base, name: `  Parity   ${run} `, notes: ' first ' })
  const org = created.id
  expect(created).toMatchObject({
    name: `Parity ${run}`,
    slug,
    status: 'active',
    planKey: 'team',
    planName: 'Team',
    seatLimit: 4,
    seatsUsed: 1,
    members: 0,
    primaryOwnerEmail: null,
    pendingOwnerEmail: olive.email,
    supportAccessUntil: null,
    billingEmail: null,
    notes: 'first',
    supportGrant: null,
    seats: { limit: 4, members: 0, pendingInvites: 1, used: 1, available: 3, guests: 0 },
    limits: { seats: 4, storage_bytes: 107374182400, documents: 50000 }
  })
  expect(created.roster.members).toEqual([])
  expect(created.roster.invites).toMatchObject([
    { email: olive.email, role: 'owner', status: 'pending', invitedByStaff: true }
  ])
  expect(await code(staff.create(by, { ...base, tokenHash: hash() }))).toBe('slug_taken')
  expect((await staff.plans()).map((plan) => [plan.key, plan.kind, plan.limits])).toEqual([
    ['individual', 'individual', { seats: 1, storage_bytes: 1073741824, documents: 500 }],
    ['team', 'team', { storage_bytes: 107374182400, documents: 50000 }]
  ])

  // ---- the owner invite: bound to its address, single use

  expect(await staff.invitePreview(base.tokenHash)).toMatchObject({
    orgName: `Parity ${run}`,
    orgSlug: slug,
    email: olive.email,
    role: 'owner',
    status: 'pending'
  })
  expect(await staff.invitePreview(hash())).toBeNull()
  expect(await code(store.acceptInvite(sam.token, base.tokenHash))).toBe('invite_email_mismatch')
  expect(await code(store.acceptInvite(sam.token, hash()))).toBe('invite_not_found')
  expect(
    await store.acceptInvite(olive.token, base.tokenHash, { ip: '198.51.100.7' })
  ).toMatchObject({
    id: org,
    kind: 'team',
    role: 'owner',
    isPrimaryOwner: true
  })
  expect(await code(store.acceptInvite(olive.token, base.tokenHash))).toBe('invite_not_found')
  expect((await staff.invitePreview(base.tokenHash))?.status).toBe('accepted')

  // ---- Personal space: made on first use, nothing in it to manage

  expect((await store.listMine(olive.token)).map((o) => [o.kind, o.name, o.role])).toEqual([
    ['personal', 'Personal', 'owner'],
    ['team', `Parity ${run}`, 'owner']
  ])
  expect(await store.get(olive.token, olive.id)).toMatchObject({
    kind: 'personal',
    slug: null,
    planKey: 'individual',
    isPrimaryOwner: true,
    seats: { limit: 1, members: 1, used: 1 },
    limits: { seats: 1, documents: 500 }
  })
  // Asking for your own Personal space also creates it; nobody else's can be reached.
  expect((await store.get(sam.token, sam.id)).kind).toBe('personal')
  expect(await code(store.get(sam.token, olive.id))).toBe('org_not_found')
  for (const refused of [
    () => store.rename(olive.token, olive.id, 'Mine'),
    () => store.roster(olive.token, olive.id),
    () =>
      store.createInvite(olive.token, olive.id, {
        email: address('x'),
        role: 'member',
        tokenHash: hash(),
        expiresAt: inTwoWeeks()
      }),
    () => store.setMemberRole(olive.token, olive.id, olive.id, 'admin'),
    () => store.setMemberStatus(olive.token, olive.id, olive.id, 'removed'),
    () => store.leave(olive.token, olive.id),
    () => store.transferPrimaryOwner(olive.token, olive.id, olive.id),
    () => store.supportAccess(olive.token, olive.id),
    () => store.grantSupportAccess(olive.token, olive.id, { hours: 24, reason: '' }),
    () => store.revokeSupportAccess(olive.token, olive.id)
  ]) {
    expect(await code(refused())).toBe('personal_org')
  }
  expect((await store.audit(olive.token, olive.id, { limit: 10 })).map((e) => e.action)).toEqual([
    'org.created'
  ])
  expect(await staff.get(olive.id)).toBeNull()
  expect(await code(staff.update(by, olive.id, { seatLimit: 5 }))).toBe('personal_org')
  expect(await code(staff.update(by, randomUUID(), { seatLimit: 5 }))).toBe('org_not_found')

  // ---- an outsider learns nothing, whatever they call

  const invite = (token: string, email: string, role: OrgRole, tokenHash = hash()) =>
    store.createInvite(token, org, { email, role, tokenHash, expiresAt: inTwoWeeks() })
  expect(await store.getBySlug(sam.token, slug)).toBeNull()
  expect(await store.getBySlug(sam.token, `nowhere-${run}`)).toBeNull()
  for (const refused of [
    () => store.get(sam.token, org),
    () => store.rename(sam.token, org, 'Taken'),
    () => store.roster(sam.token, org),
    () => invite(sam.token, address('x'), 'member'),
    () =>
      store.resendInvite(sam.token, org, randomUUID(), {
        tokenHash: hash(),
        expiresAt: inTwoWeeks()
      }),
    () => store.revokeInvite(sam.token, org, randomUUID()),
    () => store.setMemberRole(sam.token, org, olive.id, 'member'),
    () => store.setMemberStatus(sam.token, org, olive.id, 'removed'),
    () => store.leave(sam.token, org),
    () => store.transferPrimaryOwner(sam.token, org, sam.id),
    () => store.supportAccess(sam.token, org),
    () => store.grantSupportAccess(sam.token, org, { hours: 24, reason: '' }),
    () => store.revokeSupportAccess(sam.token, org),
    () => store.audit(sam.token, org, { limit: 10 })
  ]) {
    expect(await code(refused())).toBe('org_not_found')
  }
  expect(await code(store.listMine('not-a-token'))).toBe('not_signed_in')

  // ---- rename: cleaned, checked, and logged only when it changes something

  expect((await store.getBySlug(olive.token, `  ${slug.toUpperCase()} `))?.id).toBe(org)
  expect((await store.rename(olive.token, org, `  Parity   Co ${run} `)).name).toBe(
    `Parity Co ${run}`
  )
  expect((await store.rename(olive.token, org, `Parity Co ${run}`)).name).toBe(`Parity Co ${run}`)
  for (const bad of ['', '   ', 'x'.repeat(81), 'tab\there\u0007', 'right\u202eleft']) {
    expect(await code(store.rename(olive.token, org, bad))).toBe('invalid_request')
  }

  // ---- invites: input checks, one per address, seats, resend limits

  const miaInvite = await invite(olive.token, `  ${mia.email.toUpperCase()} `, 'member')
  expect(miaInvite).toMatchObject({
    email: mia.email,
    role: 'member',
    status: 'pending',
    invitedByEmail: olive.email,
    invitedByStaff: false
  })
  expect(await code(invite(olive.token, mia.email, 'guest'))).toBe('already_invited')
  expect(await code(invite(olive.token, olive.email, 'member'))).toBe('already_member')
  const badLinks: [string, number][] = [
    ['not-a-hash', inTwoWeeks()],
    [hash().toUpperCase(), inTwoWeeks()],
    [hash(), world.now() - 1000],
    [hash(), world.now() + 31 * DAY_MS]
  ]
  for (const [tokenHash, expiresAt] of badLinks) {
    const fresh = { tokenHash, expiresAt }
    expect(
      await code(
        store.createInvite(olive.token, org, { email: address('x'), role: 'member', ...fresh })
      )
    ).toBe('invalid_request')
    expect(await code(store.resendInvite(olive.token, org, miaInvite.id, fresh))).toBe(
      'invalid_request'
    )
  }
  expect(await code(invite(olive.token, 'not an address', 'member'))).toBe('invalid_request')
  expect(await code(invite(olive.token, address('x'), 'boss' as OrgRole))).toBe('invalid_request')
  // A link secret already in use anywhere is refused without saying why.
  expect(await code(invite(olive.token, address('x'), 'member', base.tokenHash))).toBe(
    'invalid_request'
  )

  const adamHash = hash()
  await invite(olive.token, adam.email, 'admin', adamHash)
  const xenaInvite = await invite(olive.token, address('xena'), 'member')
  expect((await store.get(olive.token, org)).seats).toEqual({
    limit: 4,
    members: 1,
    pendingInvites: 3,
    used: 4,
    available: 0,
    guests: 0
  })
  expect(await code(invite(olive.token, address('zed'), 'member'))).toBe('seat_limit_reached')
  const gusHash = hash()
  await invite(olive.token, gus.email, 'guest', gusHash)
  expect((await store.get(olive.token, org)).seats).toMatchObject({ used: 4, guests: 0 })
  await store.revokeInvite(olive.token, org, xenaInvite.id)
  expect(await code(store.revokeInvite(olive.token, org, xenaInvite.id))).toBe('invite_not_found')
  expect(
    await code(
      store.resendInvite(olive.token, org, xenaInvite.id, {
        tokenHash: hash(),
        expiresAt: inTwoWeeks()
      })
    )
  ).toBe('invite_not_found')
  expect(await code(store.revokeInvite(olive.token, org, randomUUID()))).toBe('invite_not_found')

  let miaHash = ''
  for (let sent = 0; sent < 3; sent += 1) {
    miaHash = hash()
    const resent = await store.resendInvite(olive.token, org, miaInvite.id, {
      tokenHash: miaHash,
      expiresAt: inTwoWeeks()
    })
    expect(resent.id).toBe(miaInvite.id)
  }
  expect(
    await code(
      store.resendInvite(olive.token, org, miaInvite.id, {
        tokenHash: hash(),
        expiresAt: inTwoWeeks()
      })
    )
  ).toBe('rate_limited')
  expect(await store.acceptInvite(mia.token, miaHash)).toMatchObject({
    role: 'member',
    isPrimaryOwner: false
  })
  expect(await store.acceptInvite(adam.token, adamHash)).toMatchObject({ role: 'admin' })
  expect(await store.acceptInvite(gus.token, gusHash)).toMatchObject({ role: 'guest' })
  expect((await store.get(olive.token, org)).seats).toEqual({
    limit: 4,
    members: 3,
    pendingInvites: 0,
    used: 3,
    available: 1,
    guests: 1
  })

  // ---- who sees what

  const people = async (token: string) =>
    (await store.roster(token, org)).members.map((m) => [m.email, m.role, m.status])
  const everyone = [
    [olive.email, 'owner', 'active'],
    [adam.email, 'admin', 'active'],
    [mia.email, 'member', 'active'],
    [gus.email, 'guest', 'active']
  ]
  expect(await people(olive.token)).toEqual(everyone)
  expect(await people(mia.token)).toEqual(everyone)
  expect(await people(gus.token)).toEqual([[gus.email, 'guest', 'active']])
  expect((await store.roster(olive.token, org)).members[0]).toMatchObject({
    userId: olive.id,
    isPrimaryOwner: true,
    name: null
  })
  expect((await store.get(adam.token, org)).seats).not.toBeNull()
  expect((await store.get(mia.token, org)).seats).toBeNull()
  expect((await store.get(gus.token, org)).seats).toBeNull()
  expect((await store.get(gus.token, org)).limits).toMatchObject({ seats: 4 })

  // ---- role order: nobody acts on, or grants, a role above their own

  for (const refused of [
    () => invite(mia.token, address('x'), 'guest'),
    () => store.rename(mia.token, org, 'Mine now'),
    () => store.setMemberRole(mia.token, org, gus.id, 'member'),
    () => store.setMemberStatus(gus.token, org, mia.id, 'removed'),
    () => store.transferPrimaryOwner(mia.token, org, mia.id),
    () => store.transferPrimaryOwner(adam.token, org, adam.id),
    () => store.supportAccess(mia.token, org),
    () => store.grantSupportAccess(mia.token, org, { hours: 24, reason: '' }),
    () => store.revokeSupportAccess(gus.token, org),
    () => store.audit(mia.token, org, { limit: 10 })
  ]) {
    expect(await code(refused())).toBe('forbidden')
  }
  for (const refused of [
    () => invite(adam.token, address('x'), 'owner'),
    () => store.setMemberRole(adam.token, org, mia.id, 'owner'),
    () => store.setMemberRole(adam.token, org, olive.id, 'admin'),
    () => store.setMemberStatus(adam.token, org, olive.id, 'suspended')
  ]) {
    expect(await code(refused())).toBe('role_not_allowed')
  }
  expect(await code(store.setMemberRole(olive.token, org, sam.id, 'member'))).toBe(
    'member_not_found'
  )
  expect(await code(store.setMemberStatus(olive.token, org, sam.id, 'removed'))).toBe(
    'member_not_found'
  )
  expect(await code(store.setMemberRole(olive.token, org, mia.id, 'boss' as OrgRole))).toBe(
    'invalid_request'
  )
  expect(await code(store.setMemberStatus(olive.token, org, mia.id, 'gone' as 'removed'))).toBe(
    'invalid_request'
  )
  // Nobody changes their own status: leaving is its own action.
  expect(await code(store.setMemberStatus(adam.token, org, adam.id, 'suspended'))).toBe('forbidden')
  expect(await code(store.setMemberStatus(olive.token, org, olive.id, 'removed'))).toBe('forbidden')

  // ---- suspend, remove, bring back: seats follow

  expect(await store.setMemberStatus(adam.token, org, mia.id, 'suspended')).toMatchObject({
    userId: mia.id,
    status: 'suspended',
    role: 'member'
  })
  expect(await code(store.get(mia.token, org))).toBe('org_not_found')
  expect((await store.listMine(mia.token)).map((o) => o.kind)).toEqual(['personal'])
  expect(await code(invite(olive.token, mia.email, 'member'))).toBe('already_member')
  await invite(olive.token, address('xena'), 'member')
  const zedInvite = await invite(olive.token, address('zed'), 'member')
  expect(await code(store.setMemberStatus(olive.token, org, mia.id, 'active'))).toBe(
    'seat_limit_reached'
  )
  await store.revokeInvite(olive.token, org, zedInvite.id)
  expect((await store.setMemberStatus(olive.token, org, mia.id, 'active')).status).toBe('active')
  expect((await store.setMemberStatus(olive.token, org, mia.id, 'removed')).status).toBe('removed')
  expect(await code(store.get(mia.token, org))).toBe('org_not_found')
  expect(await code(store.setMemberStatus(olive.token, org, mia.id, 'suspended'))).toBe(
    'invalid_request'
  )
  expect(await code(store.setMemberRole(olive.token, org, mia.id, 'admin'))).toBe(
    'member_not_found'
  )
  // Someone who was removed can be invited again and comes back with the invite's role.
  const miaBack = hash()
  await invite(olive.token, mia.email, 'guest', miaBack)
  expect(await store.acceptInvite(mia.token, miaBack)).toMatchObject({ role: 'guest' })
  expect((await store.setMemberRole(olive.token, org, mia.id, 'member')).role).toBe('member')
  expect((await store.get(olive.token, org)).seats).toMatchObject({
    members: 3,
    pendingInvites: 1,
    used: 4
  })
  expect(await code(store.setMemberRole(olive.token, org, gus.id, 'member'))).toBe(
    'seat_limit_reached'
  )

  await store.setMemberStatus(olive.token, org, gus.id, 'suspended')
  expect(await code(store.roster(gus.token, org))).toBe('org_not_found')
  // Members see active people only; owners and admins also see who was suspended or removed.
  expect(await people(mia.token)).toEqual([
    [olive.email, 'owner', 'active'],
    [adam.email, 'admin', 'active'],
    [mia.email, 'member', 'active']
  ])
  expect(await people(adam.token)).toEqual([
    [olive.email, 'owner', 'active'],
    [adam.email, 'admin', 'active'],
    [mia.email, 'member', 'active'],
    [gus.email, 'guest', 'suspended']
  ])
  expect((await store.roster(mia.token, org)).invites).toEqual([])
  expect((await store.roster(adam.token, org)).invites.map((i) => i.email)).toEqual([
    address('xena')
  ])
  await store.setMemberStatus(olive.token, org, gus.id, 'removed')
  // Bringing someone back revokes a pending invite to them, so they are not counted twice.
  const gusBack = hash()
  await invite(olive.token, gus.email, 'guest', gusBack)
  expect((await store.setMemberStatus(olive.token, org, gus.id, 'active')).status).toBe('active')
  expect((await store.roster(olive.token, org)).invites.map((i) => i.email)).toEqual([
    address('xena')
  ])
  expect(await code(store.acceptInvite(gus.token, gusBack))).toBe('invite_not_found')
  expect((await staff.invitePreview(gusBack))?.status).toBe('revoked')

  // ---- owners: the primary owner is protected until they hand over

  const xena = (await store.roster(olive.token, org)).invites[0]
  await store.revokeInvite(olive.token, org, xena.id)
  expect((await store.setMemberRole(olive.token, org, adam.id, 'owner')).role).toBe('owner')
  for (const refused of [
    () => store.setMemberRole(adam.token, org, olive.id, 'admin'),
    () => store.setMemberStatus(adam.token, org, olive.id, 'suspended'),
    () => store.setMemberStatus(adam.token, org, olive.id, 'removed'),
    () => store.leave(olive.token, org)
  ]) {
    expect(await code(refused())).toBe('primary_owner_protected')
  }
  expect(await code(store.transferPrimaryOwner(adam.token, org, adam.id))).toBe('forbidden')
  expect(await code(store.transferPrimaryOwner(olive.token, org, sam.id))).toBe('member_not_found')
  expect(await code(store.transferPrimaryOwner(olive.token, org, olive.id))).toBe('invalid_request')
  await store.transferPrimaryOwner(olive.token, org, adam.id)
  expect((await store.get(adam.token, org)).isPrimaryOwner).toBe(true)
  expect(await store.get(olive.token, org)).toMatchObject({ role: 'owner', isPrimaryOwner: false })
  await store.leave(olive.token, org)
  expect(await code(store.get(olive.token, org))).toBe('org_not_found')
  expect(await code(store.setMemberRole(adam.token, org, adam.id, 'admin'))).toBe(
    'primary_owner_protected'
  )
  expect(await code(store.leave(adam.token, org))).toBe('primary_owner_protected')

  // ---- an organization that lost its owner: staff can send a new owner invite without a grant

  const staffInvite = (email: string, tokenHash: string) =>
    staff.inviteOwner(by, org, { email, tokenHash, expiresAt: inTwoWeeks() })
  expect(await code(staffInvite(oscar.email, hash()))).toBe('support_access_required')
  expect(
    await code(
      staff.inviteMember(by, org, {
        email: address('x'),
        role: 'member',
        tokenHash: hash(),
        expiresAt: inTwoWeeks()
      })
    )
  ).toBe('support_access_required')
  expect(await code(staff.setMemberRole(by, org, mia.id, 'admin'))).toBe('support_access_required')
  expect(await code(staff.setMemberStatus(by, org, mia.id, 'removed'))).toBe(
    'support_access_required'
  )
  await world.deletePerson(adam.id)
  expect(await staff.get(org)).toMatchObject({
    members: 2,
    seatsUsed: 1,
    primaryOwnerEmail: null,
    pendingOwnerEmail: null
  })
  expect(await people(mia.token)).toEqual([
    [mia.email, 'member', 'active'],
    [gus.email, 'guest', 'active']
  ])
  const firstTry = hash()
  await staffInvite(address('wrong'), firstTry)
  expect((await staff.get(org))?.pendingOwnerEmail).toBe(address('wrong'))
  const oscarHash = hash()
  expect(await staffInvite(oscar.email, oscarHash)).toMatchObject({
    email: oscar.email,
    role: 'owner',
    invitedByStaff: true,
    invitedByEmail: by.email
  })
  // The earlier staff-sent owner invite is replaced, not left open.
  expect((await staff.invitePreview(firstTry))?.status).toBe('revoked')
  expect((await staff.get(org))?.roster.invites.map((i) => i.email)).toEqual([oscar.email])
  expect(await store.acceptInvite(oscar.token, oscarHash)).toMatchObject({
    role: 'owner',
    isPrimaryOwner: true
  })
  expect(await code(staffInvite(address('late'), hash()))).toBe('support_access_required')

  // ---- the last owner stays; with no primary owner, any owner can take the place

  const ottoHash = hash()
  await invite(oscar.token, otto.email, 'owner', ottoHash)
  expect(await store.acceptInvite(otto.token, ottoHash)).toMatchObject({
    role: 'owner',
    isPrimaryOwner: false
  })
  await world.deletePerson(oscar.id)
  expect(await code(store.setMemberRole(otto.token, org, otto.id, 'admin'))).toBe('last_owner')
  expect(await code(store.leave(otto.token, org))).toBe('last_owner')
  await store.transferPrimaryOwner(otto.token, org, otto.id)
  expect((await store.get(otto.token, org)).isPrimaryOwner).toBe(true)
  expect(await code(store.leave(otto.token, org))).toBe('primary_owner_protected')

  // ---- support access: off by default, time boxed, and what opens staff member actions

  expect(await store.supportAccess(otto.token, org)).toBeNull()
  for (const bad of [
    { hours: 5, reason: '' },
    { hours: 24, reason: 'x'.repeat(501) },
    { hours: 24, reason: 'please \u202e look' }
  ]) {
    expect(await code(store.grantSupportAccess(otto.token, org, bad))).toBe('invalid_request')
  }
  const grant = await store.grantSupportAccess(otto.token, org, {
    hours: 24,
    reason: '  help us\nplease '
  })
  expect(grant).toMatchObject({
    grantedByEmail: otto.email,
    reason: 'help us\nplease',
    revokedAt: null
  })
  expect(Date.parse(grant.expiresAt) - Date.parse(grant.startsAt)).toBe(DAY_MS)
  expect(await store.supportAccess(otto.token, org)).toEqual(grant)
  expect((await store.get(mia.token, org)).supportAccessUntil).toBe(grant.expiresAt)
  expect((await staff.get(org))?.supportGrant).toEqual(grant)
  expect((await staff.setMemberRole(by, org, mia.id, 'admin')).role).toBe('admin')
  expect((await staff.setMemberStatus(by, org, gus.id, 'suspended')).status).toBe('suspended')
  expect(
    await staff.inviteMember(by, org, {
      email: address('zed'),
      role: 'guest',
      tokenHash: hash(),
      expiresAt: inTwoWeeks()
    })
  ).toMatchObject({ role: 'guest', invitedByStaff: true })
  // Staff follow the organization's own rules.
  expect(await code(staff.setMemberStatus(by, org, otto.id, 'removed'))).toBe('role_not_allowed')
  expect(await code(staff.setMemberRole(by, org, otto.id, 'admin'))).toBe('role_not_allowed')
  expect(await code(staff.setMemberRole(by, org, mia.id, 'owner'))).toBe('role_not_allowed')
  expect(await code(staff.setMemberRole(by, org, sam.id, 'admin'))).toBe('member_not_found')
  await store.revokeSupportAccess(mia.token, org)
  await store.revokeSupportAccess(mia.token, org)
  expect(await store.supportAccess(otto.token, org)).toBeNull()
  expect(await code(staff.setMemberRole(by, org, mia.id, 'member'))).toBe('support_access_required')
  // At most 10 grants per organization per day.
  for (let n = 0; n < 9; n += 1) {
    await store.grantSupportAccess(otto.token, org, { hours: n % 2 ? 168 : 672, reason: '' })
  }
  expect(await code(store.grantSupportAccess(otto.token, org, { hours: 24, reason: '' }))).toBe(
    'rate_limited'
  )
  const detail = await staff.get(org)
  // With it, staff see everyone who ever held a place, like owners.
  expect(detail?.roster.members.map((m) => [m.email, m.role, m.status])).toEqual([
    [otto.email, 'owner', 'active'],
    [olive.email, 'owner', 'removed'],
    [mia.email, 'admin', 'active'],
    [gus.email, 'guest', 'suspended']
  ])
  expect(detail?.recentAudit).toHaveLength(20)
  await store.revokeSupportAccess(otto.token, org)
  // Without support access staff see numbers and their own actions, never names.
  const closed = await staff.get(org)
  expect(closed?.roster.members).toEqual([])
  expect(closed?.roster.invites.every((i) => i.invitedByStaff)).toBe(true)
  expect(closed?.recentAudit.every((entry) => entry.actorType === 'staff')).toBe(true)
  expect(closed?.seats.members).toBeGreaterThan(0)

  // ---- guests take no seat but have a ceiling of their own: max(10, 2 x seats)

  let guestsInvited = 0
  while ((await code(invite(otto.token, address(`guest${guestsInvited}`), 'guest'))) === 'ok') {
    guestsInvited += 1
    expect(guestsInvited).toBeLessThan(20)
  }
  // One guest invite from staff is already pending, so nine more fit.
  expect(guestsInvited).toBe(9)
  expect(await code(invite(otto.token, address('guest-more'), 'guest'))).toBe('seat_limit_reached')
  expect(await code(store.setMemberStatus(otto.token, org, gus.id, 'active'))).toBe(
    'seat_limit_reached'
  )
  expect(await code(store.setMemberRole(otto.token, org, mia.id, 'guest'))).toBe(
    'seat_limit_reached'
  )
  expect((await store.get(otto.token, org)).seats).toMatchObject({
    members: 2,
    pendingInvites: 0,
    used: 2,
    guests: 0
  })

  // One address gets at most 5 invites per organization per day, however often they are revoked.
  for (let n = 0; n < 5; n += 1) {
    const again = await invite(otto.token, address('again'), 'member')
    await store.revokeInvite(otto.token, org, again.id)
  }
  expect(await code(invite(otto.token, address('again'), 'member'))).toBe('rate_limited')

  // ---- staff settings: each change is checked and logged under its own name

  for (const [changes, refusal] of [
    [{ seatLimit: 1 }, 'seats_below_usage'],
    [{ seatLimit: 2.5 }, 'invalid_request'],
    [{ seatLimit: 0 }, 'invalid_request'],
    [{ planKey: 'individual' }, 'invalid_request'],
    [{ planKey: 'nope' }, 'invalid_request'],
    [{ billingEmail: 'nope' }, 'invalid_request'],
    [{ name: ' ' }, 'invalid_request'],
    [{ notes: 'x'.repeat(2001) }, 'invalid_request'],
    // One bad value refuses the whole update.
    [{ name: 'Half done', seatLimit: 1 }, 'seats_below_usage']
  ] as const) {
    expect(await code(staff.update(by, org, changes))).toBe(refusal)
  }
  const settings = {
    name: `Parity Ltd ${run}`,
    seatLimit: 6,
    billingEmail: ` Pay.${run}@Parity.test `,
    notes: ' invoice 7 '
  }
  expect(await staff.update(by, org, settings)).toMatchObject({
    name: `Parity Ltd ${run}`,
    seatLimit: 6,
    billingEmail: `pay.${run}@parity.test`,
    notes: 'invoice 7',
    limits: { seats: 6 }
  })
  await staff.update(by, org, settings)
  await staff.update(by, org, { planKey: 'team', seatLimit: 6 })
  expect(await staff.update(by, org, { billingEmail: null, notes: null })).toMatchObject({
    billingEmail: null,
    notes: null,
    seatLimit: 6
  })

  // ---- invites the functions would never create: unconfirmed, suspended, already in, expired

  const forUma = await world.plantInvite(org, uma.email, 'member')
  expect(await code(store.acceptInvite(uma.token, forUma.tokenHash))).toBe('invite_email_mismatch')
  const forGus = await world.plantInvite(org, gus.email, 'member')
  // An invite is not a way around a suspension.
  expect(await code(store.acceptInvite(gus.token, forGus.tokenHash))).toBe('forbidden')
  const forMia = await world.plantInvite(org, mia.email, 'owner')
  expect(await store.acceptInvite(mia.token, forMia.tokenHash)).toMatchObject({
    role: 'admin',
    isPrimaryOwner: false
  })
  expect(await code(store.acceptInvite(mia.token, forMia.tokenHash))).toBe('invite_not_found')
  expect((await store.get(mia.token, org)).role).toBe('admin')
  const forSam = await world.plantInvite(org, sam.email, 'member')
  expect((await store.get(otto.token, org)).seats).toMatchObject({
    members: 2,
    pendingInvites: 3,
    used: 5
  })
  await world.expireInvite(forSam.id)
  expect(await code(store.acceptInvite(sam.token, forSam.tokenHash))).toBe('invite_not_found')
  expect((await staff.invitePreview(forSam.tokenHash))?.status).toBe('expired')
  expect((await store.get(otto.token, org)).seats).toMatchObject({ pendingInvites: 2, used: 4 })
  expect(
    await code(
      store.resendInvite(otto.token, org, forSam.id, { tokenHash: hash(), expiresAt: inTwoWeeks() })
    )
  ).toBe('invite_not_found')

  // ---- a suspended organization: reads answer, changes do not, staff still can

  expect((await staff.setStatus(by, org, 'suspended')).status).toBe('suspended')
  expect((await staff.setStatus(by, org, 'suspended')).status).toBe('suspended')
  expect((await store.get(otto.token, org)).status).toBe('suspended')
  expect((await store.roster(mia.token, org)).members).toHaveLength(4)
  expect((await store.audit(otto.token, org, { limit: 1 })).map((e) => e.action)).toEqual([
    'org.status_changed'
  ])
  for (const refused of [
    () => store.rename(otto.token, org, 'Still here'),
    () => invite(otto.token, address('x'), 'member'),
    () => store.setMemberRole(otto.token, org, mia.id, 'member'),
    () => store.leave(mia.token, org),
    () => store.grantSupportAccess(otto.token, org, { hours: 24, reason: '' }),
    () =>
      store.acceptInvite(uma.token, forUma.tokenHash).catch((error) => {
        // The address check comes first, so use an invite whose address does match.
        expect((error as OrgError).code).toBe('invite_email_mismatch')
        return store.acceptInvite(gus.token, forGus.tokenHash)
      })
  ]) {
    expect(await code(refused())).toBe('org_suspended')
  }
  // Ending support access is never blocked by a suspension.
  await store.revokeSupportAccess(otto.token, org)
  expect((await staff.update(by, org, { seatLimit: 7 })).seatLimit).toBe(7)
  expect((await staff.setStatus(by, org, 'active')).status).toBe('active')

  // ---- what staff see

  const listed = await staff.list(`  ${slug.toUpperCase()} `, 10, 0)
  expect(listed.total).toBe(1)
  expect(listed.orgs[0]).toMatchObject({
    id: org,
    name: `Parity Ltd ${run}`,
    seatLimit: 7,
    seatsUsed: 4,
    members: 2,
    primaryOwnerEmail: otto.email,
    pendingOwnerEmail: null
  })
  expect((await staff.list(otto.email, 10, 0)).orgs.map((o) => o.id)).toEqual([org])
  expect((await staff.list(mia.email, 10, 0)).total).toBe(0)
  expect((await staff.list(`100%_${run}`, 10, 0)).total).toBe(0)
  expect((await staff.list(slug, 10, 1)).orgs).toEqual([])
  // ---- the audit log: one row per change, under the same names in both worlds

  expect(await store.audit(otto.token, org, { limit: 0 })).toHaveLength(1)
  const trail = await auditTrail(world, otto.token, org)
  expect(await store.audit(otto.token, org, { limit: 100_000 })).toHaveLength(
    Math.min(trail.length, 200)
  )
  const counts: Record<string, number> = {}
  for (const entry of trail) {
    const key = `${entry.actorType} ${entry.action}`
    counts[key] = (counts[key] ?? 0) + 1
  }
  expect(counts).toEqual(EXPECTED_AUDIT_COUNTS)
  expect(
    trail.slice(0, 5).map((e) => [e.actorType, e.actorEmail, e.action, e.targetType, e.targetLabel])
  ).toEqual([
    ['staff', by.email, 'org.created', 'org', `Parity ${run}`],
    ['staff', by.email, 'member.invited', 'invite', olive.email],
    ['user', olive.email, 'member.joined', 'member', olive.email],
    ['user', olive.email, 'org.renamed', 'org', `Parity Co ${run}`],
    ['user', olive.email, 'member.invited', 'invite', mia.email]
  ])
  const first = (action: string) => trail.find((entry) => entry.action === action)
  expect(trail[0].after).toEqual({ name: `Parity ${run}`, slug, planKey: 'team', seatLimit: 4 })
  expect(trail[1].after).toEqual({ role: 'owner' })
  expect(trail[2].after).toMatchObject({ role: 'owner', isPrimaryOwner: true })
  expect([trail[3].before, trail[3].after]).toEqual([
    { name: `Parity ${run}` },
    { name: `Parity Co ${run}` }
  ])
  expect([first('invite.revoked')?.before, first('invite.revoked')?.after]).toEqual([
    { role: 'member' },
    null
  ])
  expect(first('invite.resent')?.after).toEqual({ role: 'member', sendCount: 2 })
  expect([first('member.suspended')?.before, first('member.suspended')?.after]).toEqual([
    { status: 'active', role: 'member' },
    { status: 'suspended' }
  ])
  expect([first('member.role_changed')?.before, first('member.role_changed')?.after]).toEqual([
    { role: 'guest' },
    { role: 'member' }
  ])
  expect(first('owner.primary_transferred')).toMatchObject({
    targetType: 'member',
    targetLabel: adam.email,
    before: { primaryOwner: olive.email, role: 'owner' },
    after: { primaryOwner: adam.email, role: 'owner' }
  })
  expect([first('member.left')?.before, first('member.left')?.after]).toEqual([
    { status: 'active', role: 'owner' },
    { status: 'removed' }
  ])
  expect(first('support_access.granted')).toMatchObject({
    targetType: 'support_grant',
    targetLabel: 'OctoTEK Support',
    before: null,
    after: { hours: 24, reason: 'help us\nplease' }
  })
  expect(first('support_access.revoked')).toMatchObject({
    targetLabel: 'OctoTEK Support',
    after: null
  })
  expect(first('org.seats_changed')).toMatchObject({
    actorType: 'staff',
    targetLabel: `Parity Co ${run}`,
    before: { seatLimit: 4 },
    after: { seatLimit: 6 }
  })
  expect(first('org.billing_changed')).toMatchObject({
    before: { billingEmail: null },
    after: { billingEmail: `pay.${run}@parity.test` }
  })
  expect(
    trail.filter((e) => e.action === 'invite.revoked' && e.after !== null).map((e) => e.after)
  ).toEqual([{ reason: 'member_reactivated' }])
  expect([trail.at(-1)?.before, trail.at(-1)?.after]).toEqual([
    { status: 'suspended' },
    { status: 'active' }
  ])
}

// Changes that were refused, changed nothing, or touched staff-only notes are not in here.
const EXPECTED_AUDIT_COUNTS: Record<string, number> = {
  'staff invite.revoked': 1,
  'staff member.invited': 4,
  'staff member.role_changed': 1,
  'staff member.suspended': 1,
  'staff org.billing_changed': 2,
  'staff org.created': 1,
  'staff org.renamed': 1,
  'staff org.seats_changed': 2,
  'staff org.status_changed': 2,
  'user invite.resent': 3,
  'user invite.revoked': 9,
  'user member.invited': 23,
  'user member.joined': 7,
  'user member.left': 1,
  'user member.reactivated': 2,
  'user member.removed': 2,
  'user member.role_changed': 2,
  'user member.suspended': 2,
  'user org.renamed': 1,
  'user owner.primary_transferred': 2,
  'user support_access.granted': 10,
  'user support_access.revoked': 2
}
