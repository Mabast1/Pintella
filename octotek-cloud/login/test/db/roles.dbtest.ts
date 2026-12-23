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
  type Company,
  type Person
} from './helpers'

afterAll(closePool)

const setRole = (by: Person, company: Company, target: Person, role: string) =>
  rpc(by, 'octotek_org_member_set_role', { p_org: company.id, p_user: target.id, p_role: role })
const setStatus = (by: Person, company: Company, target: Person, status: string) =>
  rpc(by, 'octotek_org_member_set_status', {
    p_org: company.id,
    p_user: target.id,
    p_status: status
  })
const transfer = (by: Person, company: Company, target: Person) =>
  rpc(by, 'octotek_org_transfer_primary', { p_org: company.id, p_user: target.id })
const create = (by: Person, company: Company, role: string) =>
  rpc(by, 'octotek_org_invite_create', {
    p_org: company.id,
    p_email: `${role}-${tokenHash().slice(0, 8)}@example.test`,
    p_role: role,
    p_token_hash: tokenHash(),
    p_expires_at: inDays(14)
  })
const roleOf = async (company: Company, person: Person) => {
  const [row] = await sql<{ role: string; status: string; is_primary_owner: boolean }>(
    'select role, status, is_primary_owner from public.octotek_org_members where org_id = $1 and user_id = $2',
    [company.id, person.id]
  )
  return row
}

describe('role rules', () => {
  it('lets only owners and admins manage people', async () => {
    const company = await makeCompany()
    const member = await join(company, 'member')
    const guest = await join(company, 'guest')
    const other = await join(company, 'member')
    for (const low of [member, guest]) {
      expect(await outcome(create(low, company, 'guest'))).toBe('forbidden')
      expect(await outcome(setRole(low, company, other, 'guest'))).toBe('forbidden')
      expect(await outcome(setStatus(low, company, other, 'removed'))).toBe('forbidden')
      expect(await outcome(setRole(low, company, low, 'owner'))).toBe('forbidden')
      expect(await outcome(setRole(low, company, low, 'admin'))).toBe('forbidden')
      expect(await outcome(transfer(low, company, low))).toBe('forbidden')
      expect(
        await outcome(rpc(low, 'octotek_org_rename', { p_org: company.id, p_name: 'Mine now' }))
      ).toBe('forbidden')
      expect(
        await outcome(
          rpc(low, 'octotek_org_support_grant', { p_org: company.id, p_hours: 24, p_reason: '' })
        )
      ).toBe('forbidden')
      expect(await outcome(rpc(low, 'octotek_org_support_revoke', { p_org: company.id }))).toBe(
        'forbidden'
      )
    }
    expect(await roleOf(company, member)).toMatchObject({ role: 'member', status: 'active' })
    expect(await roleOf(company, other)).toMatchObject({ role: 'member', status: 'active' })
  })

  it('stops an admin from touching an owner, making one, or becoming one', async () => {
    const company = await makeCompany()
    const admin = await join(company, 'admin')
    const secondOwner = await join(company, 'owner')
    const member = await join(company, 'member')

    expect(await outcome(setRole(admin, company, secondOwner, 'member'))).toBe('role_not_allowed')
    expect(await outcome(setStatus(admin, company, secondOwner, 'suspended'))).toBe(
      'role_not_allowed'
    )
    expect(await outcome(setStatus(admin, company, secondOwner, 'removed'))).toBe(
      'role_not_allowed'
    )
    expect(await outcome(setRole(admin, company, company.owner, 'admin'))).toBe('role_not_allowed')
    expect(await outcome(setRole(admin, company, member, 'owner'))).toBe('role_not_allowed')
    expect(await outcome(setRole(admin, company, admin, 'owner'))).toBe('role_not_allowed')
    expect(await outcome(create(admin, company, 'owner'))).toBe('role_not_allowed')
    expect(await outcome(transfer(admin, company, admin))).toBe('forbidden')

    // Nor may an admin cancel or reissue an owner's pending invite.
    const ownerInvite = await invite(company, company.owner, 'next-owner@example.test', 'owner')
    expect(
      await outcome(
        rpc(admin, 'octotek_org_invite_revoke', { p_org: company.id, p_invite: ownerInvite.id })
      )
    ).toBe('role_not_allowed')
    expect(
      await outcome(
        rpc(admin, 'octotek_org_invite_resend', {
          p_org: company.id,
          p_invite: ownerInvite.id,
          p_token_hash: tokenHash(),
          p_expires_at: inDays(14)
        })
      )
    ).toBe('role_not_allowed')

    // A removed owner cannot be brought back by an admin either.
    await setStatus(company.owner, company, secondOwner, 'removed')
    expect(await outcome(setStatus(admin, company, secondOwner, 'active'))).toBe('role_not_allowed')

    // What an admin may do: manage admins, members and guests.
    expect(await outcome(setRole(admin, company, member, 'admin'))).toBe('ok')
    expect(await outcome(setRole(admin, company, member, 'guest'))).toBe('ok')
    expect(await outcome(setStatus(admin, company, member, 'suspended'))).toBe('ok')
    expect(await outcome(create(admin, company, 'admin'))).toBe('ok')
    expect(await roleOf(company, company.owner)).toMatchObject({
      role: 'owner',
      is_primary_owner: true
    })
    expect(await roleOf(company, admin)).toMatchObject({ role: 'admin' })
  })

  it('rejects roles and statuses that do not exist', async () => {
    const company = await makeCompany()
    const member = await join(company, 'member')
    expect(await outcome(setRole(company.owner, company, member, 'superuser'))).toBe(
      'invalid_request'
    )
    expect(await outcome(setStatus(company.owner, company, member, 'deleted'))).toBe(
      'invalid_request'
    )
    expect(await outcome(create(company.owner, company, 'root'))).toBe('invalid_request')
  })

  it('protects the primary owner until they transfer', async () => {
    const company = await makeCompany()
    const secondOwner = await join(company, 'owner')
    const primary = company.owner

    expect(await outcome(setRole(secondOwner, company, primary, 'admin'))).toBe(
      'primary_owner_protected'
    )
    expect(await outcome(setRole(primary, company, primary, 'member'))).toBe(
      'primary_owner_protected'
    )
    expect(await outcome(setStatus(secondOwner, company, primary, 'suspended'))).toBe(
      'primary_owner_protected'
    )
    expect(await outcome(setStatus(secondOwner, company, primary, 'removed'))).toBe(
      'primary_owner_protected'
    )
    expect(await outcome(rpc(primary, 'octotek_org_leave', { p_org: company.id }))).toBe(
      'primary_owner_protected'
    )
    expect(await roleOf(company, primary)).toEqual({
      role: 'owner',
      status: 'active',
      is_primary_owner: true
    })
  })

  it('transfers primary ownership only from the primary owner, and keeps them an owner', async () => {
    const company = await makeCompany()
    const secondOwner = await join(company, 'owner')
    const member = await join(company, 'member')
    const stranger = await makePerson('stranger')
    const removed = await join(company, 'member')
    await setStatus(company.owner, company, removed, 'removed')

    expect(await outcome(transfer(secondOwner, company, secondOwner))).toBe('forbidden')
    expect(await outcome(transfer(secondOwner, company, member))).toBe('forbidden')
    expect(await outcome(transfer(company.owner, company, stranger))).toBe('member_not_found')
    expect(await outcome(transfer(company.owner, company, removed))).toBe('member_not_found')
    expect(await outcome(transfer(company.owner, company, company.owner))).toBe('invalid_request')

    expect(await outcome(transfer(company.owner, company, member))).toBe('ok')
    expect(await roleOf(company, member)).toEqual({
      role: 'owner',
      status: 'active',
      is_primary_owner: true
    })
    expect(await roleOf(company, company.owner)).toEqual({
      role: 'owner',
      status: 'active',
      is_primary_owner: false
    })
    const [{ n }] = await sql<{ n: number }>(
      'select count(*)::int as n from public.octotek_org_members where org_id = $1 and is_primary_owner',
      [company.id]
    )
    expect(n).toBe(1)

    // The previous primary owner is now an ordinary owner: no longer protected, no longer able to transfer.
    expect(await outcome(transfer(company.owner, company, secondOwner))).toBe('forbidden')
    expect(await outcome(setRole(member, company, company.owner, 'admin'))).toBe('ok')
    const mine = await rpc(member, 'octotek_my_orgs')
    expect(mine.find((org: { id: string }) => org.id === company.id)).toMatchObject({
      role: 'owner',
      isPrimaryOwner: true
    })
  })

  it('always keeps one active owner', async () => {
    // The only way to have a lone owner who is not primary is for the primary owner's login to
    // be deleted, which must itself work despite the append-only audit log.
    const company = await makeCompany()
    const lone = await join(company, 'owner')
    const admin = await join(company, 'admin')
    await sql('delete from auth.users where id = $1', [company.owner.id])
    expect(await roleOf(company, lone)).toEqual({
      role: 'owner',
      status: 'active',
      is_primary_owner: false
    })

    expect(await outcome(rpc(lone, 'octotek_org_leave', { p_org: company.id }))).toBe('last_owner')
    expect(await outcome(setRole(lone, company, lone, 'admin'))).toBe('last_owner')
    expect(await outcome(setRole(admin, company, lone, 'admin'))).toBe('role_not_allowed')

    // With no primary owner left, an owner may take it (or hand it on).
    expect(await outcome(transfer(lone, company, lone))).toBe('ok')
    expect(await roleOf(company, lone)).toMatchObject({ is_primary_owner: true })

    // Two owners: either may step down, but not both.
    const second = await join(company, 'owner', lone)
    expect(await outcome(setStatus(lone, company, second, 'suspended'))).toBe('ok')
    expect(await outcome(setStatus(lone, company, second, 'active'))).toBe('ok')
    expect(await outcome(rpc(second, 'octotek_org_leave', { p_org: company.id }))).toBe('ok')
    expect(await roleOf(company, second)).toMatchObject({ status: 'removed' })
  })

  it('does not let anyone change their own status', async () => {
    const company = await makeCompany()
    const admin = await join(company, 'admin')
    for (const status of ['suspended', 'removed', 'active']) {
      expect(await outcome(setStatus(admin, company, admin, status))).toBe('forbidden')
    }
    expect(await roleOf(company, admin)).toMatchObject({ status: 'active' })
  })

  it('lets a member leave, ending access at once while the company keeps its records', async () => {
    const company = await makeCompany()
    const member = await join(company, 'member')
    await rpc(member, 'octotek_org_leave', { p_org: company.id })
    expect(await roleOf(company, member)).toMatchObject({ status: 'removed' })
    expect(await outcome(rpc(member, 'octotek_org_get', { p_org: company.id }))).toBe(
      'org_not_found'
    )
    expect(await outcome(rpc(member, 'octotek_org_leave', { p_org: company.id }))).toBe(
      'org_not_found'
    )
    const roster = await rpc(company.owner, 'octotek_org_roster', { p_org: company.id })
    expect(roster.members.find((m: { userId: string }) => m.userId === member.id)).toMatchObject({
      status: 'removed',
      email: member.email
    })
  })

  it('returns members in the shape the consoles expect', async () => {
    const company = await makeCompany()
    const member = await join(company, 'member')
    const changed = await setRole(company.owner, company, member, 'admin')
    expect(changed).toMatchObject({
      userId: member.id,
      email: member.email,
      role: 'admin',
      isPrimaryOwner: false,
      status: 'active'
    })
    expect(typeof changed.name).toBe('string')
    expect(Number.isNaN(Date.parse(changed.joinedAt))).toBe(false)
    const roster = await rpc(company.owner, 'octotek_org_roster', { p_org: company.id })
    expect(roster.members.map((m: { userId: string }) => m.userId)).toEqual([
      company.owner.id,
      member.id
    ])
  })

  it('do not let an admin cancel an owner invite by reactivating the invited person', async () => {
    const company = await makeCompany(6)
    const admin = await join(company, 'admin')
    const member = await join(company, 'member')
    const status = (by: Person, value: string) =>
      rpc(by, 'octotek_org_member_set_status', {
        p_org: company.id,
        p_user: member.id,
        p_status: value
      })
    await status(company.owner, 'removed')
    const sent = await invite(company, company.owner, member.email, 'owner')
    expect(await outcome(status(admin, 'active'))).toBe('role_not_allowed')
    expect(
      await rpc(member, 'octotek_org_invite_accept', { p_token_hash: sent.hash })
    ).toMatchObject({ role: 'owner' })
  })
})
