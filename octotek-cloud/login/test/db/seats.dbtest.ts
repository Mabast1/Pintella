import { afterAll, describe, expect, it } from 'vitest'
import {
  closePool,
  inDays,
  invite,
  join,
  makeCompany,
  makePerson,
  outcome,
  pool,
  rpc,
  seats,
  sql,
  tokenHash,
  type Organization,
  type Person
} from './helpers'

afterAll(closePool)

const mail = (label: string) => `${label}-${tokenHash().slice(0, 8)}@example.test`
const create = (organization: Organization, by: Person, role: string) =>
  rpc(by, 'octotek_org_invite_create', {
    p_org: organization.id,
    p_email: mail(role),
    p_role: role,
    p_token_hash: tokenHash(),
    p_expires_at: inDays(14)
  })

describe('seats', () => {
  it('counts active non-guest members plus live pending invites, and guests are free', async () => {
    const organization = await makeCompany(3)
    expect(await seats(organization)).toEqual({
      limit: 3,
      members: 1,
      pendingInvites: 0,
      used: 1,
      available: 2,
      guests: 0
    })

    const first = await makePerson('first')
    const firstInvite = await invite(organization, organization.owner, first.email, 'member')
    expect(await seats(organization)).toMatchObject({
      members: 1,
      pendingInvites: 1,
      used: 2,
      available: 1
    })

    // A pending guest invite holds no seat, and neither does a guest who joined.
    await create(organization, organization.owner, 'guest')
    await join(organization, 'guest')
    expect(await seats(organization)).toMatchObject({ pendingInvites: 1, used: 2, guests: 1 })

    const second = await invite(organization, organization.owner, mail('second'), 'admin')
    expect(await seats(organization)).toMatchObject({ pendingInvites: 2, used: 3, available: 0 })

    // Full: no more seat-taking invites, but guests are still welcome.
    expect(await outcome(create(organization, organization.owner, 'member'))).toBe(
      'seat_limit_reached'
    )
    expect(await outcome(create(organization, organization.owner, 'admin'))).toBe(
      'seat_limit_reached'
    )
    expect(await outcome(create(organization, organization.owner, 'guest'))).toBe('ok')

    // Accepting turns the held seat into a member seat: the total does not move.
    await rpc(first, 'octotek_org_invite_accept', { p_token_hash: firstInvite.hash })
    expect(await seats(organization)).toMatchObject({
      members: 2,
      pendingInvites: 1,
      used: 3,
      available: 0
    })

    // An invite past its date frees its seat without anyone touching it.
    await sql(
      `update public.octotek_org_invites set expires_at = now() - interval '1 second' where id = $1`,
      [second.id]
    )
    expect(await seats(organization)).toMatchObject({
      members: 2,
      pendingInvites: 0,
      used: 2,
      available: 1
    })
    expect(await outcome(create(organization, organization.owner, 'member'))).toBe('ok')
    const [expired] = await sql<{ status: string }>(
      'select status from public.octotek_org_invites where id = $1',
      [second.id]
    )
    expect(expired.status).toBe('expired')
    expect(await outcome(create(organization, organization.owner, 'member'))).toBe(
      'seat_limit_reached'
    )
  })

  it('frees the seat on removal, suspension, leaving and revoking an invite', async () => {
    const organization = await makeCompany(4)
    const removed = await join(organization, 'member')
    const suspended = await join(organization, 'member')
    const leaver = await join(organization, 'admin')
    expect(await seats(organization)).toMatchObject({ used: 4, available: 0 })

    const setStatus = (person: Person, status: string) =>
      rpc(organization.owner, 'octotek_org_member_set_status', {
        p_org: organization.id,
        p_user: person.id,
        p_status: status
      })
    await setStatus(removed, 'removed')
    expect(await seats(organization)).toMatchObject({ members: 3, used: 3, available: 1 })
    await setStatus(suspended, 'suspended')
    expect(await seats(organization)).toMatchObject({ members: 2, used: 2, available: 2 })
    await rpc(leaver, 'octotek_org_leave', { p_org: organization.id })
    expect(await seats(organization)).toMatchObject({ members: 1, used: 1, available: 3 })

    const sent = await invite(organization, organization.owner, mail('revoked'), 'member')
    expect(await seats(organization)).toMatchObject({ pendingInvites: 1, used: 2 })
    await rpc(organization.owner, 'octotek_org_invite_revoke', {
      p_org: organization.id,
      p_invite: sent.id
    })
    expect(await seats(organization)).toMatchObject({ pendingInvites: 0, used: 1 })
  })

  it('needs a free seat to bring someone back or to turn a guest into a member', async () => {
    const organization = await makeCompany(2)
    const member = await join(organization, 'member')
    const guest = await join(organization, 'guest')
    const setStatus = (person: Person, status: string) =>
      rpc(organization.owner, 'octotek_org_member_set_status', {
        p_org: organization.id,
        p_user: person.id,
        p_status: status
      })
    const setRole = (person: Person, role: string) =>
      rpc(organization.owner, 'octotek_org_member_set_role', {
        p_org: organization.id,
        p_user: person.id,
        p_role: role
      })

    expect(await outcome(setRole(guest, 'member'))).toBe('seat_limit_reached')
    await setStatus(member, 'suspended')
    await create(organization, organization.owner, 'member')
    expect(await outcome(setStatus(member, 'active'))).toBe('seat_limit_reached')
    await setStatus(member, 'removed')
    expect(await outcome(setStatus(member, 'active'))).toBe('seat_limit_reached')
    expect(await outcome(setRole(guest, 'admin'))).toBe('seat_limit_reached')
    // Transfer would make the guest an owner, which takes a seat too.
    expect(
      await outcome(
        rpc(organization.owner, 'octotek_org_transfer_primary', {
          p_org: organization.id,
          p_user: guest.id
        })
      )
    ).toBe('seat_limit_reached')

    await rpc('service', 'octotek_staff_org_update', {
      ...organization.staff,
      p_org: organization.id,
      p_changes: { seatLimit: 4 }
    })
    expect(await outcome(setStatus(member, 'active'))).toBe('ok')
    expect(await outcome(setRole(guest, 'member'))).toBe('ok')
    expect(await seats(organization)).toEqual({
      limit: 4,
      members: 3,
      pendingInvites: 1,
      used: 4,
      available: 0,
      guests: 0
    })
    // A member who becomes a guest gives the seat back.
    await setRole(guest, 'guest')
    expect(await seats(organization)).toMatchObject({ members: 2, used: 3, guests: 1 })
  })

  it('does not count someone twice when they are brought back while an invite to them is pending', async () => {
    const organization = await makeCompany(2)
    const member = await join(organization, 'member')
    await rpc(organization.owner, 'octotek_org_member_set_status', {
      p_org: organization.id,
      p_user: member.id,
      p_status: 'removed'
    })
    const again = await invite(organization, organization.owner, member.email, 'admin')
    expect(await seats(organization)).toMatchObject({ used: 2, available: 0 })
    await rpc(organization.owner, 'octotek_org_member_set_status', {
      p_org: organization.id,
      p_user: member.id,
      p_status: 'active'
    })
    expect(await seats(organization)).toMatchObject({ members: 2, pendingInvites: 0, used: 2 })
    expect(
      await outcome(rpc(member, 'octotek_org_invite_accept', { p_token_hash: again.hash }))
    ).toBe('invite_not_found')
  })

  it('stops staff from setting fewer seats than are in use', async () => {
    const organization = await makeCompany(5)
    await join(organization, 'member')
    await create(organization, organization.owner, 'member')
    await join(organization, 'guest')
    const update = (seatLimit: unknown) =>
      rpc('service', 'octotek_staff_org_update', {
        ...organization.staff,
        p_org: organization.id,
        p_changes: { seatLimit }
      })
    expect(await outcome(update(2))).toBe('seats_below_usage')
    expect(await outcome(update(1))).toBe('seats_below_usage')
    expect(await outcome(update(0))).toBe('invalid_request')
    expect(await outcome(update(2.5))).toBe('invalid_request')
    expect(await outcome(update('3'))).toBe('invalid_request')
    expect(await outcome(update(100001))).toBe('invalid_request')
    const detail = await update(3)
    expect(detail.seats).toEqual({
      limit: 3,
      members: 2,
      pendingInvites: 1,
      used: 3,
      available: 0,
      guests: 1
    })
    expect(detail.limits.seats).toBe(3)
  })
})

describe('the last seat under concurrency', () => {
  /** Waits until `n` sessions are blocked on a lock inside the invite function. */
  async function blocked(n: number): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt++) {
      const [row] = await sql<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and query like '%octotek_org_invite_create%' and pid <> pg_backend_pid()`
      )
      if (row.n >= n) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('the racing calls never reached the organization lock')
  }

  it('gives it to exactly one of two invites that arrive at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const organization = await makeCompany(2)
      // Hold the organization row so both calls are provably in flight together, then let go.
      const gate = await pool.connect()
      let results: string[]
      try {
        await gate.query('begin')
        await gate.query('select 1 from public.octotek_orgs where id = $1 for update', [
          organization.id
        ])
        const racers = [
          outcome(create(organization, organization.owner, 'member')),
          outcome(create(organization, organization.owner, 'admin'))
        ]
        await blocked(2)
        await gate.query('commit')
        results = await Promise.all(racers)
      } finally {
        await gate.query('rollback').catch(() => {})
        gate.release()
      }
      expect(results.sort()).toEqual(['ok', 'seat_limit_reached'])
      expect(await seats(organization)).toMatchObject({
        limit: 2,
        pendingInvites: 1,
        used: 2,
        available: 0
      })
    }
  })

  it('never oversells when many invites race freely for a few seats', async () => {
    const organization = await makeCompany(4)
    const results = await Promise.all(
      Array.from({ length: 10 }, () => outcome(create(organization, organization.owner, 'member')))
    )
    expect(results.filter((result) => result === 'ok')).toHaveLength(3)
    expect(results.filter((result) => result === 'seat_limit_reached')).toHaveLength(7)
    expect(await seats(organization)).toMatchObject({ limit: 4, used: 4, available: 0 })
  })

  it('does not let an accept and a competing invite both take the last seat', async () => {
    const organization = await makeCompany(2)
    const guest = await join(organization, 'guest')
    const results = await Promise.all([
      outcome(
        rpc(organization.owner, 'octotek_org_member_set_role', {
          p_org: organization.id,
          p_user: guest.id,
          p_role: 'member'
        })
      ),
      outcome(create(organization, organization.owner, 'member'))
    ])
    expect(results.sort()).toEqual(['ok', 'seat_limit_reached'])
    expect(await seats(organization)).toMatchObject({ used: 2 })
  })
})
