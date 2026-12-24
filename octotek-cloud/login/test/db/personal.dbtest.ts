import { afterAll, describe, expect, it } from 'vitest'
import {
  as,
  closePool,
  inDays,
  join,
  makeCompany,
  makePerson,
  outcome,
  rpc,
  sql,
  tokenHash
} from './helpers'

afterAll(closePool)

describe('Personal space', () => {
  it('is created once, however often and however concurrently it is asked for', async () => {
    const person = await makePerson()
    const lists = await Promise.all(Array.from({ length: 8 }, () => rpc(person, 'octotek_my_orgs')))
    await rpc(person, 'octotek_my_orgs')
    for (const list of lists) {
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({
        id: person.id,
        kind: 'personal',
        name: 'Personal',
        slug: null,
        status: 'active',
        planKey: 'individual',
        planName: 'Individual',
        role: 'owner',
        isPrimaryOwner: true,
        supportAccessUntil: null
      })
    }
    const [counts] = await sql<{ orgs: number; members: number; audits: number }>(
      `select (select count(*)::int from public.octotek_orgs where id = $1) as orgs,
              (select count(*)::int from public.octotek_org_members where org_id = $1) as members,
              (select count(*)::int from public.octotek_org_audit
                where org_id = $1 and action = 'org.created') as audits`,
      [person.id]
    )
    expect(counts).toEqual({ orgs: 1, members: 1, audits: 1 })
  })

  it('is also created by asking for it directly, with one seat and the individual limits', async () => {
    const person = await makePerson()
    const detail = await rpc(person, 'octotek_org_get', { p_org: person.id })
    expect(detail).toMatchObject({
      id: person.id,
      kind: 'personal',
      seats: { limit: 1, members: 1, pendingInvites: 0, used: 1, available: 0, guests: 0 },
      limits: { seats: 1, storage_bytes: 1073741824, documents: 500 }
    })
    expect(typeof detail.createdAt).toBe('string')
  })

  it('cannot be read by anyone else, and asking does not create it for them', async () => {
    const person = await makePerson()
    const other = await makePerson()
    await rpc(person, 'octotek_my_orgs')
    expect(await outcome(rpc(other, 'octotek_org_get', { p_org: person.id }))).toBe('org_not_found')
    const direct = await rpc(other, 'octotek_my_orgs')
    expect(direct.map((org: { id: string }) => org.id)).toEqual([other.id])
  })

  it('refuses every member, invite, seat, support, transfer and leave function', async () => {
    const person = await makePerson()
    const other = await makePerson()
    await rpc(person, 'octotek_my_orgs')
    const p_org = person.id
    const fresh = { p_token_hash: tokenHash(), p_expires_at: inDays(14) }
    const calls: Array<[string, Record<string, unknown>]> = [
      ['octotek_org_rename', { p_org, p_name: 'Mine' }],
      ['octotek_org_roster', { p_org }],
      ['octotek_org_invite_create', { p_org, p_email: other.email, p_role: 'member', ...fresh }],
      ['octotek_org_invite_resend', { p_org, p_invite: person.id, ...fresh }],
      ['octotek_org_invite_revoke', { p_org, p_invite: person.id }],
      ['octotek_org_member_set_role', { p_org, p_user: person.id, p_role: 'admin' }],
      ['octotek_org_member_set_status', { p_org, p_user: person.id, p_status: 'removed' }],
      ['octotek_org_leave', { p_org }],
      ['octotek_org_transfer_primary', { p_org, p_user: other.id }],
      ['octotek_org_support_get', { p_org }],
      ['octotek_org_support_grant', { p_org, p_hours: 24, p_reason: 'help' }],
      ['octotek_org_support_revoke', { p_org }]
    ]
    for (const [name, args] of calls) {
      expect(await outcome(rpc(person, name, args)), name).toBe('personal_org')
    }
    expect(await rpc(person, 'octotek_org_audit_list', { p_org })).toHaveLength(1)
  })

  it('sits beside an organization seat: exactly those two, Personal first', async () => {
    const organization = await makeCompany()
    const member = await join(organization, 'member')
    const list = await rpc(member, 'octotek_my_orgs')
    expect(list.map((org: { id: string }) => org.id)).toEqual([member.id, organization.id])
    expect(list[1]).toMatchObject({
      kind: 'team',
      role: 'member',
      isPrimaryOwner: false,
      slug: organization.slug
    })
    const visible = await as(member, (query) =>
      query<{ id: string }>('select id from public.octotek_orgs')
    )
    expect(visible.map((row) => row.id).sort()).toEqual([member.id, organization.id].sort())
  })

  it('treats a missing, deleted or banned login as signed out', async () => {
    const person = await makePerson()
    expect(await outcome(rpc('signed-in-without-id', 'octotek_my_orgs'))).toBe('not_signed_in')
    await sql(`update auth.users set banned_until = now() + interval '1 day' where id = $1`, [
      person.id
    ])
    expect(await outcome(rpc(person, 'octotek_my_orgs'))).toBe('not_signed_in')
    await sql(`update auth.users set banned_until = null, deleted_at = now() where id = $1`, [
      person.id
    ])
    expect(await outcome(rpc(person, 'octotek_my_orgs'))).toBe('not_signed_in')
    const ghost = { id: '00000000-0000-4000-8000-000000000001', email: 'ghost@example.test' }
    expect(await outcome(rpc(ghost, 'octotek_my_orgs'))).toBe('not_signed_in')
  })
})
