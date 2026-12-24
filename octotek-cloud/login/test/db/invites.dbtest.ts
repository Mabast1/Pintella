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

const accept = (person: Person, hash: string) =>
  rpc(person, 'octotek_org_invite_accept', { p_token_hash: hash })
const create = (organization: Organization, args: Record<string, unknown>) =>
  rpc(organization.owner, 'octotek_org_invite_create', {
    p_org: organization.id,
    p_email: 'someone@example.test',
    p_role: 'member',
    p_token_hash: tokenHash(),
    p_expires_at: inDays(14),
    ...args
  })
const membership = async (organization: Organization, person: Person) => {
  const rows = await sql<{ role: string; status: string }>(
    'select role, status from public.octotek_org_members where org_id = $1 and user_id = $2',
    [organization.id, person.id]
  )
  return rows[0] ?? null
}

describe('invites', () => {
  it('returns the invite without its token and normalizes the address', async () => {
    const organization = await makeCompany()
    const hash = tokenHash()
    const created = await create(organization, {
      p_email: '  New.Person@Example.TEST ',
      p_token_hash: hash
    })
    expect(created).toMatchObject({
      email: 'new.person@example.test',
      role: 'member',
      status: 'pending',
      invitedByEmail: organization.owner.email,
      invitedByStaff: false
    })
    expect(Object.keys(created).sort()).toEqual([
      'createdAt',
      'email',
      'expiresAt',
      'id',
      'invitedByEmail',
      'invitedByStaff',
      'lastSentAt',
      'role',
      'status'
    ])
    expect(JSON.stringify(created)).not.toContain(hash)
  })

  it('checks every input itself, because the function can be called directly', async () => {
    const organization = await makeCompany()
    const bad: Array<Record<string, unknown>> = [
      { p_email: 'not-an-address' },
      { p_email: 'a@b' },
      { p_email: 'two@@example.test' },
      { p_email: 'spoof\u202e@example.test' },
      { p_email: null },
      { p_email: `${'x'.repeat(250)}@example.test` },
      { p_token_hash: 'short' },
      { p_token_hash: tokenHash().toUpperCase() },
      { p_token_hash: null },
      { p_expires_at: new Date(Date.now() - 1000).toISOString() },
      { p_expires_at: inDays(16) },
      { p_expires_at: null },
      { p_role: null }
    ]
    for (const args of bad) {
      expect(await outcome(create(organization, args)), JSON.stringify(args)).toBe(
        'invalid_request'
      )
    }
    const [{ n }] = await sql<{ n: number }>(
      'select count(*)::int as n from public.octotek_org_invites where org_id = $1 and invited_by = $2',
      [organization.id, organization.owner.id]
    )
    expect(n).toBe(0)
  })

  it('refuses a second invite to the same address and an invite to a current member', async () => {
    const organization = await makeCompany()
    const member = await join(organization, 'member')
    const suspended = await join(organization, 'member')
    await rpc(organization.owner, 'octotek_org_member_set_status', {
      p_org: organization.id,
      p_user: suspended.id,
      p_status: 'suspended'
    })
    await create(organization, { p_email: 'twice@example.test' })
    expect(await outcome(create(organization, { p_email: 'TWICE@example.test' }))).toBe(
      'already_invited'
    )
    expect(await outcome(create(organization, { p_email: member.email.toUpperCase() }))).toBe(
      'already_member'
    )
    expect(await outcome(create(organization, { p_email: suspended.email }))).toBe('already_member')
    expect(await outcome(create(organization, { p_email: organization.owner.email }))).toBe(
      'already_member'
    )
  })

  it('is bound to the invited, confirmed address', async () => {
    const organization = await makeCompany()
    const invited = await makePerson('invited')
    const thief = await makePerson('thief')
    const sent = await invite(organization, organization.owner, invited.email, 'admin')

    expect(await outcome(accept(thief, sent.hash))).toBe('invite_email_mismatch')
    expect(await outcome(accept(organization.owner, sent.hash))).toBe('invite_email_mismatch')
    expect(await membership(organization, thief)).toBeNull()

    // Someone who signed up with the address but never proved it is theirs.
    const unconfirmed = await makePerson('unconfirmed', false)
    const other = await invite(organization, organization.owner, unconfirmed.email, 'member')
    expect(await outcome(accept(unconfirmed, other.hash))).toBe('invite_email_mismatch')
    expect(await membership(organization, unconfirmed)).toBeNull()

    const joined = await accept(invited, sent.hash)
    expect(joined).toMatchObject({
      id: organization.id,
      kind: 'team',
      role: 'admin',
      isPrimaryOwner: false,
      slug: organization.slug
    })
    expect(await membership(organization, invited)).toEqual({ role: 'admin', status: 'active' })
  })

  it('works once', async () => {
    const organization = await makeCompany()
    const invited = await makePerson('invited')
    const sent = await invite(organization, organization.owner, invited.email, 'member')
    await accept(invited, sent.hash)
    expect(await outcome(accept(invited, sent.hash))).toBe('invite_not_found')
    // Even after they leave, the used link does not let them back in.
    await rpc(invited, 'octotek_org_leave', { p_org: organization.id })
    expect(await outcome(accept(invited, sent.hash))).toBe('invite_not_found')
    expect(await membership(organization, invited)).toEqual({ role: 'member', status: 'removed' })
  })

  it('stops working when it expires, is revoked, or was never issued', async () => {
    const organization = await makeCompany()
    const invited = await makePerson('invited')

    expect(await outcome(accept(invited, tokenHash()))).toBe('invite_not_found')
    expect(await outcome(accept(invited, 'nonsense'))).toBe('invite_not_found')

    const expired = await invite(organization, organization.owner, invited.email, 'member')
    await sql(
      `update public.octotek_org_invites set expires_at = now() - interval '1 second' where id = $1`,
      [expired.id]
    )
    expect(await outcome(accept(invited, expired.hash))).toBe('invite_not_found')
    for (const name of ['octotek_org_invite_revoke', 'octotek_org_invite_resend']) {
      expect(
        await outcome(
          rpc(organization.owner, name, {
            p_org: organization.id,
            p_invite: expired.id,
            ...(name.endsWith('resend')
              ? { p_token_hash: tokenHash(), p_expires_at: inDays(14) }
              : {})
          })
        ),
        name
      ).toBe('invite_not_found')
    }
    const roster = await rpc(organization.owner, 'octotek_org_roster', { p_org: organization.id })
    expect(roster.invites).toEqual([])

    // The expired one no longer blocks a new invite to the same address.
    const revoked = await invite(organization, organization.owner, invited.email, 'member')
    await rpc(organization.owner, 'octotek_org_invite_revoke', {
      p_org: organization.id,
      p_invite: revoked.id
    })
    expect(await outcome(accept(invited, revoked.hash))).toBe('invite_not_found')
    expect(
      await outcome(
        rpc(organization.owner, 'octotek_org_invite_revoke', {
          p_org: organization.id,
          p_invite: revoked.id
        })
      )
    ).toBe('invite_not_found')
    expect(await membership(organization, invited)).toBeNull()

    const good = await invite(organization, organization.owner, invited.email, 'member')
    expect(await outcome(accept(invited, good.hash))).toBe('ok')
  })

  it('resending issues a new link and the old one stops working', async () => {
    const organization = await makeCompany()
    const invited = await makePerson('invited')
    const sent = await invite(organization, organization.owner, invited.email, 'member')
    const freshHash = tokenHash()
    const resent = await rpc(organization.owner, 'octotek_org_invite_resend', {
      p_org: organization.id,
      p_invite: sent.id,
      p_token_hash: freshHash,
      p_expires_at: inDays(14)
    })
    expect(resent).toMatchObject({ id: sent.id, email: invited.email, status: 'pending' })
    const [row] = await sql<{ send_count: number }>(
      'select send_count from public.octotek_org_invites where id = $1',
      [sent.id]
    )
    expect(row.send_count).toBe(2)

    expect(await outcome(accept(invited, sent.hash))).toBe('invite_not_found')
    expect(await outcome(accept(invited, freshHash))).toBe('ok')
    expect(
      await outcome(
        rpc(organization.owner, 'octotek_org_invite_resend', {
          p_org: organization.id,
          p_invite: sent.id,
          p_token_hash: tokenHash(),
          p_expires_at: inDays(14)
        })
      )
    ).toBe('invite_not_found')
  })

  it('brings a removed member back with the role on the invite, not the one they had', async () => {
    const organization = await makeCompany()
    const former = await join(organization, 'admin')
    await rpc(organization.owner, 'octotek_org_member_set_status', {
      p_org: organization.id,
      p_user: former.id,
      p_status: 'removed'
    })
    const sent = await invite(organization, organization.owner, former.email, 'guest')
    expect(await accept(former, sent.hash)).toMatchObject({ role: 'guest' })
    expect(await membership(organization, former)).toEqual({ role: 'guest', status: 'active' })
  })

  it('is not a way around a suspension, and never changes the role of someone already in', async () => {
    const organization = await makeCompany()
    const member = await join(organization, 'member')
    // Planted directly: the functions refuse to invite a current member in the first place.
    const plant = async () => {
      const hash = tokenHash()
      await sql(
        `insert into public.octotek_org_invites (org_id, email, role, token_hash, expires_at)
           values ($1, $2, 'owner', $3, now() + interval '1 day')`,
        [organization.id, member.email, hash]
      )
      return hash
    }
    const whileActive = await plant()
    expect(await accept(member, whileActive)).toMatchObject({ id: organization.id, role: 'member' })
    expect(await membership(organization, member)).toEqual({ role: 'member', status: 'active' })
    expect(await outcome(accept(member, whileActive))).toBe('invite_not_found')

    await rpc(organization.owner, 'octotek_org_member_set_status', {
      p_org: organization.id,
      p_user: member.id,
      p_status: 'suspended'
    })
    const whileSuspended = await plant()
    expect(await outcome(accept(member, whileSuspended))).toBe('forbidden')
    expect(await membership(organization, member)).toEqual({ role: 'member', status: 'suspended' })
  })

  it('makes the first owner primary, and only the first', async () => {
    const organization = await makeCompany()
    const [first] = await sql<{ is_primary_owner: boolean; role: string }>(
      'select is_primary_owner, role from public.octotek_org_members where org_id = $1 and user_id = $2',
      [organization.id, organization.owner.id]
    )
    expect(first).toEqual({ is_primary_owner: true, role: 'owner' })
    const second = await join(organization, 'owner')
    const [row] = await sql<{ is_primary_owner: boolean }>(
      'select is_primary_owner from public.octotek_org_members where org_id = $1 and user_id = $2',
      [organization.id, second.id]
    )
    expect(row.is_primary_owner).toBe(false)
  })
})
