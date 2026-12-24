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
  as,
  type Person
} from './helpers'

afterAll(closePool)

const memberRows = (who: Person, orgId: string) =>
  as(who, (query) =>
    query<{ user_id: string; status: string }>(
      `select user_id, status from public.octotek_org_members where org_id = $1`,
      [orgId]
    )
  )

async function plantAuditRows(orgId: string, actor: Person, count: number, age: string) {
  await sql(
    `insert into public.octotek_org_audit (org_id, at, actor_type, actor_id, action)
       select $1, now() - $4::interval, 'user', $2, 'org.renamed' from generate_series(1, $3)`,
    [orgId, actor.id, count, age]
  )
}

describe('direct table reads follow the roster rules', () => {
  it('shows suspended and removed people to owners and admins only', async () => {
    const organization = await makeCompany()
    const admin = await join(organization, 'admin')
    const member = await join(organization, 'member')
    const guest = await join(organization, 'guest')
    const suspended = await join(organization, 'member')
    const removed = await join(organization, 'member')
    await rpc(organization.owner, 'octotek_org_member_set_status', {
      p_org: organization.id,
      p_user: suspended.id,
      p_status: 'suspended'
    })
    await rpc(organization.owner, 'octotek_org_member_set_status', {
      p_org: organization.id,
      p_user: removed.id,
      p_status: 'removed'
    })

    const seen = async (who: Person) =>
      (await memberRows(who, organization.id)).map((row) => row.user_id).sort()
    const active = [organization.owner.id, admin.id, member.id, guest.id].sort()
    expect(await seen(organization.owner)).toEqual([...active, suspended.id, removed.id].sort())
    expect(await seen(admin)).toEqual([...active, suspended.id, removed.id].sort())
    expect(await seen(member)).toEqual(active)
    expect(await seen(guest)).toEqual([guest.id])
    // Their own row stays visible so the console can say what happened.
    expect(await memberRows(suspended, organization.id)).toEqual([
      { user_id: suspended.id, status: 'suspended' }
    ])
    expect(await memberRows(removed, organization.id)).toEqual([
      { user_id: removed.id, status: 'removed' }
    ])
  })
})

describe('who counts as signed in', () => {
  it('treats an anonymous sign-in as signed out, so it cannot create a Personal space', async () => {
    const person = await makePerson('anonymous')
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query('set local role authenticated')
      await client.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: person.id, role: 'authenticated', is_anonymous: true })
      ])
      await expect(client.query('select public.octotek_my_orgs()')).rejects.toMatchObject({
        code: 'P0001',
        message: 'not_signed_in'
      })
    } finally {
      await client.query('rollback')
      client.release()
    }
    expect(await sql(`select 1 from public.octotek_orgs where id = $1`, [person.id])).toEqual([])
  })
})

describe('limits on what one person can add by calling the functions in a loop', () => {
  it('stops a person at 2,000 changes per organization per hour, and only that person', async () => {
    const organization = await makeCompany()
    const admin = await join(organization, 'admin')
    const rename = (who: Person, name: string) =>
      outcome(rpc(who, 'octotek_org_rename', { p_org: organization.id, p_name: name }))
    await plantAuditRows(organization.id, admin, 1998, '5 minutes')
    // The admin's own join is row 1,999; this rename is row 2,000.
    expect(await rename(admin, 'Two thousand')).toBe('ok')
    expect(await rename(admin, 'Too many')).toBe('rate_limited')
    expect(await outcome(invite(organization, admin, 'x@example.test', 'member'))).toBe(
      'rate_limited'
    )
    const [{ name }] = await sql<{ name: string }>(
      `select name from public.octotek_orgs where id = $1`,
      [organization.id]
    )
    expect(name).toBe('Two thousand')
    // The owner is not held back by it, and can remove the admin.
    expect(await rename(organization.owner, 'Owner still can')).toBe('ok')
    expect(
      await outcome(
        rpc(organization.owner, 'octotek_org_member_set_status', {
          p_org: organization.id,
          p_user: admin.id,
          p_status: 'removed'
        })
      )
    ).toBe('ok')
  })

  it('counts the last hour only', async () => {
    const organization = await makeCompany()
    await plantAuditRows(organization.id, organization.owner, 2500, '61 minutes')
    expect(
      await outcome(
        rpc(organization.owner, 'octotek_org_rename', { p_org: organization.id, p_name: 'Later' })
      )
    ).toBe('ok')
  })

  it('caps guests and pending guest invites together at max(10, 2 x seats)', async () => {
    const organization = await makeCompany(6)
    const results: string[] = []
    for (let n = 0; n < 13; n += 1) {
      results.push(
        await outcome(invite(organization, organization.owner, `guest${n}@example.test`, 'guest'))
      )
    }
    expect(results).toEqual([...Array(12).fill('ok'), 'seat_limit_reached'])
    // Guests still take no seat.
    expect(await seats(organization)).toMatchObject({ used: 1, guests: 0, pendingInvites: 0 })
    const member = await join(organization, 'member')
    expect(
      await outcome(
        rpc(organization.owner, 'octotek_org_member_set_role', {
          p_org: organization.id,
          p_user: member.id,
          p_role: 'guest'
        })
      )
    ).toBe('seat_limit_reached')
    // More seats is the way out, as for members.
    await rpc('service', 'octotek_staff_org_update', {
      ...organization.staff,
      p_org: organization.id,
      p_changes: { seatLimit: 7 }
    })
    expect(
      await outcome(invite(organization, organization.owner, 'guest13@example.test', 'guest'))
    ).toBe('ok')
  })

  it('refuses oversized text before doing any work on it', async () => {
    const organization = await makeCompany()
    const huge = 'a'.repeat(1_000_000)
    const started = Date.now()
    expect(
      await outcome(invite(organization, organization.owner, `${huge}@example.test`, 'member'))
    ).toBe('invalid_request')
    expect(
      await outcome(
        rpc(organization.owner, 'octotek_org_rename', { p_org: organization.id, p_name: huge })
      )
    ).toBe('invalid_request')
    expect(
      await outcome(
        rpc(organization.owner, 'octotek_org_support_grant', {
          p_org: organization.id,
          p_hours: 24,
          p_reason: huge
        })
      )
    ).toBe('invalid_request')
    expect(Date.now() - started).toBeLessThan(2000)
    const audit = `from public.octotek_org_audit where org_id = $1 order by id desc limit 1`
    await as(organization.owner, async (query) => {
      await query(`select public.octotek_org_rename($1, 'Short', $2)`, [
        organization.id,
        JSON.stringify({ ip: huge, userAgent: huge, requestId: huge, extra: huge })
      ])
      // Colleagues' addresses and devices stay out of what the organization can read directly.
      for (const column of ['context', 'actor_id']) {
        await query('savepoint s')
        await expect(query(`select ${column} ${audit}`, [organization.id])).rejects.toMatchObject({
          code: '42501'
        })
        await query('rollback to savepoint s')
      }
    })
    const [{ context }] = await sql<{ context: Record<string, string> }>(
      `select context ${audit}`,
      [organization.id]
    )
    expect(Object.keys(context).sort()).toEqual(['ip', 'requestId', 'userAgent'])
    expect([context.ip.length, context.userAgent.length, context.requestId.length]).toEqual([
      64, 512, 128
    ])
  })
})

describe('races', () => {
  it('lets exactly one of accept and revoke win', async () => {
    const organization = await makeCompany()
    for (let round = 0; round < 8; round += 1) {
      const person = await makePerson('racer')
      const sent = await invite(organization, organization.owner, person.email, 'member')
      const [accepted, revoked] = await Promise.all([
        outcome(rpc(person, 'octotek_org_invite_accept', { p_token_hash: sent.hash })),
        outcome(
          rpc(organization.owner, 'octotek_org_invite_revoke', {
            p_org: organization.id,
            p_invite: sent.id
          })
        )
      ])
      expect([accepted, revoked].sort()).toEqual(['invite_not_found', 'ok'])
      const rows = await sql(
        `select 1 from public.octotek_org_members where org_id = $1 and user_id = $2 and status = 'active'`,
        [organization.id, person.id]
      )
      expect(rows.length).toBe(accepted === 'ok' ? 1 : 0)
    }
  })

  it('accepts one invite once, however many times it is sent at once', async () => {
    const organization = await makeCompany()
    const person = await makePerson('twice')
    const sent = await invite(organization, organization.owner, person.email, 'member')
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        outcome(rpc(person, 'octotek_org_invite_accept', { p_token_hash: sent.hash }))
      )
    )
    expect(results.filter((result) => result === 'ok')).toHaveLength(1)
    expect(results.filter((result) => result === 'invite_not_found')).toHaveLength(5)
    expect(await seats(organization)).toMatchObject({ members: 2, pendingInvites: 0, used: 2 })
    const joined = await sql(
      `select 1 from public.octotek_org_audit where org_id = $1 and action = 'member.joined' and actor_id = $2`,
      [organization.id, person.id]
    )
    expect(joined).toHaveLength(1)
  })

  it('keeps an owner when two owners leave or demote each other at once', async () => {
    for (let round = 0; round < 6; round += 1) {
      const organization = await makeCompany()
      const second = await join(organization, 'owner')
      await rpc(organization.owner, 'octotek_org_transfer_primary', {
        p_org: organization.id,
        p_user: second.id
      })
      // Take the primary flag away, as when the primary owner's login is deleted.
      await sql(
        `update public.octotek_org_members set is_primary_owner = false where org_id = $1`,
        [organization.id]
      )
      const results = await Promise.all([
        outcome(rpc(organization.owner, 'octotek_org_leave', { p_org: organization.id })),
        round % 2
          ? outcome(rpc(second, 'octotek_org_leave', { p_org: organization.id }))
          : outcome(
              rpc(second, 'octotek_org_member_set_role', {
                p_org: organization.id,
                p_user: second.id,
                p_role: 'admin'
              })
            )
      ])
      expect(results.filter((result) => result === 'ok')).toHaveLength(1)
      const [{ owners }] = await sql<{ owners: number }>(
        `select count(*)::int as owners from public.octotek_org_members
          where org_id = $1 and role = 'owner' and status = 'active'`,
        [organization.id]
      )
      expect(owners).toBe(1)
    }
  })

  it('never ends a transfer racing a removal with a removed primary owner', async () => {
    for (let round = 0; round < 6; round += 1) {
      const organization = await makeCompany()
      const second = await join(organization, 'owner')
      const third = await join(organization, 'owner')
      await Promise.all([
        outcome(
          rpc(organization.owner, 'octotek_org_transfer_primary', {
            p_org: organization.id,
            p_user: second.id
          })
        ),
        outcome(
          rpc(third, 'octotek_org_member_set_status', {
            p_org: organization.id,
            p_user: second.id,
            p_status: 'removed'
          })
        )
      ])
      const primaries = await sql<{ status: string; role: string }>(
        `select status, role from public.octotek_org_members where org_id = $1 and is_primary_owner`,
        [organization.id]
      )
      expect(primaries).toEqual([{ status: 'active', role: 'owner' }])
    }
  })

  it('never ends below usage when staff lower the seats while an invite goes out', async () => {
    for (let round = 0; round < 6; round += 1) {
      const organization = await makeCompany(2)
      await Promise.all([
        outcome(invite(organization, organization.owner, `late${round}@example.test`, 'member')),
        outcome(
          rpc('service', 'octotek_staff_org_update', {
            ...organization.staff,
            p_org: organization.id,
            p_changes: { seatLimit: 1 }
          })
        )
      ])
      const usage = await seats(organization)
      expect(usage.used).toBeLessThanOrEqual(usage.limit)
    }
  })
})

describe('a deleted login', () => {
  it('leaves an organization without an owner, and staff can give it a new one without a grant', async () => {
    const organization = await makeCompany(2)
    const member = await join(organization, 'member')
    const sent = await invite(organization, organization.owner, 'pending@example.test', 'guest')
    await sql(`delete from auth.users where id = $1`, [organization.owner.id])

    const detail = await rpc('service', 'octotek_staff_org', { p_org: organization.id })
    expect(detail).toMatchObject({
      primaryOwnerEmail: null,
      members: 1,
      seats: { limit: 2, used: 1 }
    })
    // The log and the invite they sent outlive them.
    const log = await sql(
      `select 1 from public.octotek_org_audit where org_id = $1 and actor_id = $2`,
      [organization.id, organization.owner.id]
    )
    expect(log.length).toBeGreaterThan(0)
    expect(
      await sql(`select 1 from public.octotek_org_invites where id = $1 and status = 'pending'`, [
        sent.id
      ])
    ).toHaveLength(1)
    // The member cannot step into the gap.
    const promote = { p_org: organization.id, p_user: member.id }
    expect(
      await outcome(rpc(member, 'octotek_org_member_set_role', { ...promote, p_role: 'owner' }))
    ).toBe('forbidden')
    expect(await outcome(rpc(member, 'octotek_org_transfer_primary', promote))).toBe('forbidden')
    expect(
      await outcome(
        rpc(member, 'octotek_org_support_grant', {
          p_org: organization.id,
          p_hours: 24,
          p_reason: null
        })
      )
    ).toBe('forbidden')

    const successor = await makePerson('successor')
    const hash = tokenHash()
    await rpc('service', 'octotek_staff_org_invite_owner', {
      ...organization.staff,
      p_org: organization.id,
      p_email: successor.email,
      p_token_hash: hash,
      p_expires_at: inDays(14)
    })
    expect(await rpc(successor, 'octotek_org_invite_accept', { p_token_hash: hash })).toMatchObject(
      {
        role: 'owner',
        isPrimaryOwner: true
      }
    )
    expect(await seats({ ...organization, owner: successor })).toMatchObject({
      limit: 2,
      members: 2,
      used: 2
    })
  })

  it('removes its Personal space with it and keeps that space out of reach of a reused id', async () => {
    const person = await makePerson('gone')
    await rpc(person, 'octotek_my_orgs')
    await sql(`delete from auth.users where id = $1`, [person.id])
    expect(await sql(`select 1 from public.octotek_orgs where id = $1`, [person.id])).toEqual([])
    expect(
      await sql(`select 1 from public.octotek_org_members where user_id = $1`, [person.id])
    ).toEqual([])
    expect(await outcome(rpc(person, 'octotek_my_orgs'))).toBe('not_signed_in')
  })
})
