import { afterAll, describe, expect, it } from 'vitest'
import {
  closePool,
  inDays,
  invite,
  join,
  makeCompany,
  makePerson,
  outcome,
  rpc,
  sql,
  tokenHash,
  type Organization,
  type Person
} from './helpers'

afterAll(closePool)

const setRole = (by: Person, organization: Organization, target: Person, role: string) =>
  rpc(by, 'octotek_org_member_set_role', {
    p_org: organization.id,
    p_user: target.id,
    p_role: role
  })
const setStatus = (by: Person, organization: Organization, target: Person, status: string) =>
  rpc(by, 'octotek_org_member_set_status', {
    p_org: organization.id,
    p_user: target.id,
    p_status: status
  })
const transfer = (by: Person, organization: Organization, target: Person) =>
  rpc(by, 'octotek_org_transfer_primary', { p_org: organization.id, p_user: target.id })
const create = (by: Person, organization: Organization, role: string) =>
  rpc(by, 'octotek_org_invite_create', {
    p_org: organization.id,
    p_email: `${role}-${tokenHash().slice(0, 8)}@example.test`,
    p_role: role,
    p_token_hash: tokenHash(),
    p_expires_at: inDays(14)
  })
const roleOf = async (organization: Organization, person: Person) => {
  const [row] = await sql<{ role: string; status: string; is_primary_owner: boolean }>(
    'select role, status, is_primary_owner from public.octotek_org_members where org_id = $1 and user_id = $2',
    [organization.id, person.id]
  )
  return row
}

describe('role rules', () => {
  it('lets only owners and admins manage people', async () => {
    const organization = await makeCompany()
    const member = await join(organization, 'member')
    const guest = await join(organization, 'guest')
    const other = await join(organization, 'member')
    for (const low of [member, guest]) {
      expect(await outcome(create(low, organization, 'guest'))).toBe('forbidden')
      expect(await outcome(setRole(low, organization, other, 'guest'))).toBe('forbidden')
      expect(await outcome(setStatus(low, organization, other, 'removed'))).toBe('forbidden')
      expect(await outcome(setRole(low, organization, low, 'owner'))).toBe('forbidden')
      expect(await outcome(setRole(low, organization, low, 'admin'))).toBe('forbidden')
      expect(await outcome(transfer(low, organization, low))).toBe('forbidden')
      expect(
        await outcome(
          rpc(low, 'octotek_org_rename', { p_org: organization.id, p_name: 'Mine now' })
        )
      ).toBe('forbidden')
      expect(
        await outcome(
          rpc(low, 'octotek_org_support_grant', {
            p_org: organization.id,
            p_hours: 24,
            p_reason: ''
          })
        )
      ).toBe('forbidden')
      expect(
        await outcome(rpc(low, 'octotek_org_support_revoke', { p_org: organization.id }))
      ).toBe('forbidden')
    }
    expect(await roleOf(organization, member)).toMatchObject({ role: 'member', status: 'active' })
    expect(await roleOf(organization, other)).toMatchObject({ role: 'member', status: 'active' })
  })

  it('stops an admin from touching an owner, making one, or becoming one', async () => {
    const organization = await makeCompany()
    const admin = await join(organization, 'admin')
    const secondOwner = await join(organization, 'owner')
    const member = await join(organization, 'member')

    expect(await outcome(setRole(admin, organization, secondOwner, 'member'))).toBe(
      'role_not_allowed'
    )
    expect(await outcome(setStatus(admin, organization, secondOwner, 'suspended'))).toBe(
      'role_not_allowed'
    )
    expect(await outcome(setStatus(admin, organization, secondOwner, 'removed'))).toBe(
      'role_not_allowed'
    )
    expect(await outcome(setRole(admin, organization, organization.owner, 'admin'))).toBe(
      'role_not_allowed'
    )
    expect(await outcome(setRole(admin, organization, member, 'owner'))).toBe('role_not_allowed')
    expect(await outcome(setRole(admin, organization, admin, 'owner'))).toBe('role_not_allowed')
    expect(await outcome(create(admin, organization, 'owner'))).toBe('role_not_allowed')
    expect(await outcome(transfer(admin, organization, admin))).toBe('forbidden')

    // Nor may an admin cancel or reissue an owner's pending invite.
    const ownerInvite = await invite(
      organization,
      organization.owner,
      'next-owner@example.test',
      'owner'
    )
    expect(
      await outcome(
        rpc(admin, 'octotek_org_invite_revoke', {
          p_org: organization.id,
          p_invite: ownerInvite.id
        })
      )
    ).toBe('role_not_allowed')
    expect(
      await outcome(
        rpc(admin, 'octotek_org_invite_resend', {
          p_org: organization.id,
          p_invite: ownerInvite.id,
          p_token_hash: tokenHash(),
          p_expires_at: inDays(14)
        })
      )
    ).toBe('role_not_allowed')

    // A removed owner cannot be brought back by an admin either.
    await setStatus(organization.owner, organization, secondOwner, 'removed')
    expect(await outcome(setStatus(admin, organization, secondOwner, 'active'))).toBe(
      'role_not_allowed'
    )

    // What an admin may do: manage admins, members and guests.
    expect(await outcome(setRole(admin, organization, member, 'admin'))).toBe('ok')
    expect(await outcome(setRole(admin, organization, member, 'guest'))).toBe('ok')
    expect(await outcome(setStatus(admin, organization, member, 'suspended'))).toBe('ok')
    expect(await outcome(create(admin, organization, 'admin'))).toBe('ok')
    expect(await roleOf(organization, organization.owner)).toMatchObject({
      role: 'owner',
      is_primary_owner: true
    })
    expect(await roleOf(organization, admin)).toMatchObject({ role: 'admin' })
  })

  it('rejects roles and statuses that do not exist', async () => {
    const organization = await makeCompany()
    const member = await join(organization, 'member')
    expect(await outcome(setRole(organization.owner, organization, member, 'superuser'))).toBe(
      'invalid_request'
    )
    expect(await outcome(setStatus(organization.owner, organization, member, 'deleted'))).toBe(
      'invalid_request'
    )
    expect(await outcome(create(organization.owner, organization, 'root'))).toBe('invalid_request')
  })

  it('protects the primary owner until they transfer', async () => {
    const organization = await makeCompany()
    const secondOwner = await join(organization, 'owner')
    const primary = organization.owner

    expect(await outcome(setRole(secondOwner, organization, primary, 'admin'))).toBe(
      'primary_owner_protected'
    )
    expect(await outcome(setRole(primary, organization, primary, 'member'))).toBe(
      'primary_owner_protected'
    )
    expect(await outcome(setStatus(secondOwner, organization, primary, 'suspended'))).toBe(
      'primary_owner_protected'
    )
    expect(await outcome(setStatus(secondOwner, organization, primary, 'removed'))).toBe(
      'primary_owner_protected'
    )
    expect(await outcome(rpc(primary, 'octotek_org_leave', { p_org: organization.id }))).toBe(
      'primary_owner_protected'
    )
    expect(await roleOf(organization, primary)).toEqual({
      role: 'owner',
      status: 'active',
      is_primary_owner: true
    })
  })

  it('transfers primary ownership only from the primary owner, and keeps them an owner', async () => {
    const organization = await makeCompany()
    const secondOwner = await join(organization, 'owner')
    const member = await join(organization, 'member')
    const stranger = await makePerson('stranger')
    const removed = await join(organization, 'member')
    await setStatus(organization.owner, organization, removed, 'removed')

    expect(await outcome(transfer(secondOwner, organization, secondOwner))).toBe('forbidden')
    expect(await outcome(transfer(secondOwner, organization, member))).toBe('forbidden')
    expect(await outcome(transfer(organization.owner, organization, stranger))).toBe(
      'member_not_found'
    )
    expect(await outcome(transfer(organization.owner, organization, removed))).toBe(
      'member_not_found'
    )
    expect(await outcome(transfer(organization.owner, organization, organization.owner))).toBe(
      'invalid_request'
    )

    expect(await outcome(transfer(organization.owner, organization, member))).toBe('ok')
    expect(await roleOf(organization, member)).toEqual({
      role: 'owner',
      status: 'active',
      is_primary_owner: true
    })
    expect(await roleOf(organization, organization.owner)).toEqual({
      role: 'owner',
      status: 'active',
      is_primary_owner: false
    })
    const [{ n }] = await sql<{ n: number }>(
      'select count(*)::int as n from public.octotek_org_members where org_id = $1 and is_primary_owner',
      [organization.id]
    )
    expect(n).toBe(1)

    // The previous primary owner is now an ordinary owner: no longer protected, no longer able to transfer.
    expect(await outcome(transfer(organization.owner, organization, secondOwner))).toBe('forbidden')
    expect(await outcome(setRole(member, organization, organization.owner, 'admin'))).toBe('ok')
    const mine = await rpc(member, 'octotek_my_orgs')
    expect(mine.find((org: { id: string }) => org.id === organization.id)).toMatchObject({
      role: 'owner',
      isPrimaryOwner: true
    })
  })

  it('always keeps one active owner', async () => {
    // The only way to have a lone owner who is not primary is for the primary owner's login to
    // be deleted, which must itself work despite the append-only audit log.
    const organization = await makeCompany()
    const lone = await join(organization, 'owner')
    const admin = await join(organization, 'admin')
    await sql('delete from auth.users where id = $1', [organization.owner.id])
    expect(await roleOf(organization, lone)).toEqual({
      role: 'owner',
      status: 'active',
      is_primary_owner: false
    })

    expect(await outcome(rpc(lone, 'octotek_org_leave', { p_org: organization.id }))).toBe(
      'last_owner'
    )
    expect(await outcome(setRole(lone, organization, lone, 'admin'))).toBe('last_owner')
    expect(await outcome(setRole(admin, organization, lone, 'admin'))).toBe('role_not_allowed')

    // With no primary owner left, an owner may take it (or hand it on).
    expect(await outcome(transfer(lone, organization, lone))).toBe('ok')
    expect(await roleOf(organization, lone)).toMatchObject({ is_primary_owner: true })

    // Two owners: either may step down, but not both.
    const second = await join(organization, 'owner', lone)
    expect(await outcome(setStatus(lone, organization, second, 'suspended'))).toBe('ok')
    expect(await outcome(setStatus(lone, organization, second, 'active'))).toBe('ok')
    expect(await outcome(rpc(second, 'octotek_org_leave', { p_org: organization.id }))).toBe('ok')
    expect(await roleOf(organization, second)).toMatchObject({ status: 'removed' })
  })

  it('does not let anyone change their own status', async () => {
    const organization = await makeCompany()
    const admin = await join(organization, 'admin')
    for (const status of ['suspended', 'removed', 'active']) {
      expect(await outcome(setStatus(admin, organization, admin, status))).toBe('forbidden')
    }
    expect(await roleOf(organization, admin)).toMatchObject({ status: 'active' })
  })

  it('lets a member leave, ending access at once while the organization keeps its records', async () => {
    const organization = await makeCompany()
    const member = await join(organization, 'member')
    await rpc(member, 'octotek_org_leave', { p_org: organization.id })
    expect(await roleOf(organization, member)).toMatchObject({ status: 'removed' })
    expect(await outcome(rpc(member, 'octotek_org_get', { p_org: organization.id }))).toBe(
      'org_not_found'
    )
    expect(await outcome(rpc(member, 'octotek_org_leave', { p_org: organization.id }))).toBe(
      'org_not_found'
    )
    const roster = await rpc(organization.owner, 'octotek_org_roster', { p_org: organization.id })
    expect(roster.members.find((m: { userId: string }) => m.userId === member.id)).toMatchObject({
      status: 'removed',
      email: member.email
    })
  })

  it('returns members in the shape the consoles expect', async () => {
    const organization = await makeCompany()
    const member = await join(organization, 'member')
    const changed = await setRole(organization.owner, organization, member, 'admin')
    expect(changed).toMatchObject({
      userId: member.id,
      email: member.email,
      role: 'admin',
      isPrimaryOwner: false,
      status: 'active'
    })
    expect(typeof changed.name).toBe('string')
    expect(Number.isNaN(Date.parse(changed.joinedAt))).toBe(false)
    const roster = await rpc(organization.owner, 'octotek_org_roster', { p_org: organization.id })
    expect(roster.members.map((m: { userId: string }) => m.userId)).toEqual([
      organization.owner.id,
      member.id
    ])
  })

  it('do not let an admin cancel an owner invite by reactivating the invited person', async () => {
    const organization = await makeCompany(6)
    const admin = await join(organization, 'admin')
    const member = await join(organization, 'member')
    const status = (by: Person, value: string) =>
      rpc(by, 'octotek_org_member_set_status', {
        p_org: organization.id,
        p_user: member.id,
        p_status: value
      })
    await status(organization.owner, 'removed')
    const sent = await invite(organization, organization.owner, member.email, 'owner')
    expect(await outcome(status(admin, 'active'))).toBe('role_not_allowed')
    expect(
      await rpc(member, 'octotek_org_invite_accept', { p_token_hash: sent.hash })
    ).toMatchObject({ role: 'owner' })
  })
})
