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
    const company = await makeCompany()
    const admin = await join(company, 'admin')
    const member = await join(company, 'member')
    const guest = await join(company, 'guest')
    const suspended = await join(company, 'member')
    const removed = await join(company, 'member')
    await rpc(company.owner, 'octotek_org_member_set_status', {
      p_org: company.id,
      p_user: suspended.id,
      p_status: 'suspended'
    })
    await rpc(company.owner, 'octotek_org_member_set_status', {
      p_org: company.id,
      p_user: removed.id,
      p_status: 'removed'
    })

    const seen = async (who: Person) =>
      (await memberRows(who, company.id)).map((row) => row.user_id).sort()
    const active = [company.owner.id, admin.id, member.id, guest.id].sort()
    expect(await seen(company.owner)).toEqual([...active, suspended.id, removed.id].sort())
    expect(await seen(admin)).toEqual([...active, suspended.id, removed.id].sort())
    expect(await seen(member)).toEqual(active)
    expect(await seen(guest)).toEqual([guest.id])
    // Their own row stays visible so the console can say what happened.
    expect(await memberRows(suspended, company.id)).toEqual([
      { user_id: suspended.id, status: 'suspended' }
    ])
    expect(await memberRows(removed, company.id)).toEqual([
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
    const company = await makeCompany()
    const admin = await join(company, 'admin')
    const rename = (who: Person, name: string) =>
      outcome(rpc(who, 'octotek_org_rename', { p_org: company.id, p_name: name }))
    await plantAuditRows(company.id, admin, 1998, '5 minutes')
    // The admin's own join is row 1,999; this rename is row 2,000.
    expect(await rename(admin, 'Two thousand')).toBe('ok')
    expect(await rename(admin, 'Too many')).toBe('rate_limited')
    expect(await outcome(invite(company, admin, 'x@example.test', 'member'))).toBe('rate_limited')
    const [{ name }] = await sql<{ name: string }>(
      `select name from public.octotek_orgs where id = $1`,
      [company.id]
    )
    expect(name).toBe('Two thousand')
    // The owner is not held back by it, and can remove the admin.
    expect(await rename(company.owner, 'Owner still can')).toBe('ok')
    expect(
      await outcome(
        rpc(company.owner, 'octotek_org_member_set_status', {
          p_org: company.id,
          p_user: admin.id,
          p_status: 'removed'
        })
      )
    ).toBe('ok')
  })

  it('counts the last hour only', async () => {
    const company = await makeCompany()
    await plantAuditRows(company.id, company.owner, 2500, '61 minutes')
    expect(
      await outcome(
        rpc(company.owner, 'octotek_org_rename', { p_org: company.id, p_name: 'Later' })
      )
    ).toBe('ok')
  })

  it('caps guests and pending guest invites together at max(10, 2 x seats)', async () => {
    const company = await makeCompany(6)
    const results: string[] = []
    for (let n = 0; n < 13; n += 1) {
      results.push(await outcome(invite(company, company.owner, `guest${n}@example.test`, 'guest')))
    }
    expect(results).toEqual([...Array(12).fill('ok'), 'seat_limit_reached'])
    // Guests still take no seat.
    expect(await seats(company)).toMatchObject({ used: 1, guests: 0, pendingInvites: 0 })
    const member = await join(company, 'member')
    expect(
      await outcome(
        rpc(company.owner, 'octotek_org_member_set_role', {
          p_org: company.id,
          p_user: member.id,
          p_role: 'guest'
        })
      )
    ).toBe('seat_limit_reached')
    // More seats is the way out, as for members.
    await rpc('service', 'octotek_staff_org_update', {
      ...company.staff,
      p_org: company.id,
      p_changes: { seatLimit: 7 }
    })
    expect(await outcome(invite(company, company.owner, 'guest13@example.test', 'guest'))).toBe(
      'ok'
    )
  })

  it('refuses oversized text before doing any work on it', async () => {
    const company = await makeCompany()
    const huge = 'a'.repeat(1_000_000)
    const started = Date.now()
    expect(await outcome(invite(company, company.owner, `${huge}@example.test`, 'member'))).toBe(
      'invalid_request'
    )
    expect(
      await outcome(rpc(company.owner, 'octotek_org_rename', { p_org: company.id, p_name: huge }))
    ).toBe('invalid_request')
    expect(
      await outcome(
        rpc(company.owner, 'octotek_org_support_grant', {
          p_org: company.id,
          p_hours: 24,
          p_reason: huge
        })
      )
    ).toBe('invalid_request')
    expect(Date.now() - started).toBeLessThan(2000)
    const audit = `from public.octotek_org_audit where org_id = $1 order by id desc limit 1`
    await as(company.owner, async (query) => {
      await query(`select public.octotek_org_rename($1, 'Short', $2)`, [
        company.id,
        JSON.stringify({ ip: huge, userAgent: huge, requestId: huge, extra: huge })
      ])
      // Colleagues' addresses and devices stay out of what the company can read directly.
      for (const column of ['context', 'actor_id']) {
        await query('savepoint s')
        await expect(query(`select ${column} ${audit}`, [company.id])).rejects.toMatchObject({
          code: '42501'
        })
        await query('rollback to savepoint s')
      }
    })
    const [{ context }] = await sql<{ context: Record<string, string> }>(
      `select context ${audit}`,
      [company.id]
    )
    expect(Object.keys(context).sort()).toEqual(['ip', 'requestId', 'userAgent'])
    expect([context.ip.length, context.userAgent.length, context.requestId.length]).toEqual([
      64, 512, 128
    ])
  })
})

describe('races', () => {
  it('lets exactly one of accept and revoke win', async () => {
    const company = await makeCompany()
    for (let round = 0; round < 8; round += 1) {
      const person = await makePerson('racer')
      const sent = await invite(company, company.owner, person.email, 'member')
      const [accepted, revoked] = await Promise.all([
        outcome(rpc(person, 'octotek_org_invite_accept', { p_token_hash: sent.hash })),
        outcome(
          rpc(company.owner, 'octotek_org_invite_revoke', { p_org: company.id, p_invite: sent.id })
        )
      ])
      expect([accepted, revoked].sort()).toEqual(['invite_not_found', 'ok'])
      const rows = await sql(
        `select 1 from public.octotek_org_members where org_id = $1 and user_id = $2 and status = 'active'`,
        [company.id, person.id]
      )
      expect(rows.length).toBe(accepted === 'ok' ? 1 : 0)
    }
  })

  it('accepts one invite once, however many times it is sent at once', async () => {
    const company = await makeCompany()
    const person = await makePerson('twice')
    const sent = await invite(company, company.owner, person.email, 'member')
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        outcome(rpc(person, 'octotek_org_invite_accept', { p_token_hash: sent.hash }))
      )
    )
    expect(results.filter((result) => result === 'ok')).toHaveLength(1)
    expect(results.filter((result) => result === 'invite_not_found')).toHaveLength(5)
    expect(await seats(company)).toMatchObject({ members: 2, pendingInvites: 0, used: 2 })
    const joined = await sql(
      `select 1 from public.octotek_org_audit where org_id = $1 and action = 'member.joined' and actor_id = $2`,
      [company.id, person.id]
    )
    expect(joined).toHaveLength(1)
  })

  it('keeps an owner when two owners leave or demote each other at once', async () => {
    for (let round = 0; round < 6; round += 1) {
      const company = await makeCompany()
      const second = await join(company, 'owner')
      await rpc(company.owner, 'octotek_org_transfer_primary', {
        p_org: company.id,
        p_user: second.id
      })
      // Take the primary flag away, as when the primary owner's login is deleted.
      await sql(
        `update public.octotek_org_members set is_primary_owner = false where org_id = $1`,
        [company.id]
      )
      const results = await Promise.all([
        outcome(rpc(company.owner, 'octotek_org_leave', { p_org: company.id })),
        round % 2
          ? outcome(rpc(second, 'octotek_org_leave', { p_org: company.id }))
          : outcome(
              rpc(second, 'octotek_org_member_set_role', {
                p_org: company.id,
                p_user: second.id,
                p_role: 'admin'
              })
            )
      ])
      expect(results.filter((result) => result === 'ok')).toHaveLength(1)
      const [{ owners }] = await sql<{ owners: number }>(
        `select count(*)::int as owners from public.octotek_org_members
          where org_id = $1 and role = 'owner' and status = 'active'`,
        [company.id]
      )
      expect(owners).toBe(1)
    }
  })

  it('never ends a transfer racing a removal with a removed primary owner', async () => {
    for (let round = 0; round < 6; round += 1) {
      const company = await makeCompany()
      const second = await join(company, 'owner')
      const third = await join(company, 'owner')
      await Promise.all([
        outcome(
          rpc(company.owner, 'octotek_org_transfer_primary', {
            p_org: company.id,
            p_user: second.id
          })
        ),
        outcome(
          rpc(third, 'octotek_org_member_set_status', {
            p_org: company.id,
            p_user: second.id,
            p_status: 'removed'
          })
        )
      ])
      const primaries = await sql<{ status: string; role: string }>(
        `select status, role from public.octotek_org_members where org_id = $1 and is_primary_owner`,
        [company.id]
      )
      expect(primaries).toEqual([{ status: 'active', role: 'owner' }])
    }
  })

  it('never ends below usage when staff lower the seats while an invite goes out', async () => {
    for (let round = 0; round < 6; round += 1) {
      const company = await makeCompany(2)
      await Promise.all([
        outcome(invite(company, company.owner, `late${round}@example.test`, 'member')),
        outcome(
          rpc('service', 'octotek_staff_org_update', {
            ...company.staff,
            p_org: company.id,
            p_changes: { seatLimit: 1 }
          })
        )
      ])
      const usage = await seats(company)
      expect(usage.used).toBeLessThanOrEqual(usage.limit)
    }
  })
})

describe('a deleted login', () => {
  it('leaves a company without an owner, and staff can give it a new one without a grant', async () => {
    const company = await makeCompany(2)
    const member = await join(company, 'member')
    const sent = await invite(company, company.owner, 'pending@example.test', 'guest')
    await sql(`delete from auth.users where id = $1`, [company.owner.id])

    const detail = await rpc('service', 'octotek_staff_org', { p_org: company.id })
    expect(detail).toMatchObject({
      primaryOwnerEmail: null,
      members: 1,
      seats: { limit: 2, used: 1 }
    })
    // The log and the invite they sent outlive them.
    const log = await sql(
      `select 1 from public.octotek_org_audit where org_id = $1 and actor_id = $2`,
      [company.id, company.owner.id]
    )
    expect(log.length).toBeGreaterThan(0)
    expect(
      await sql(`select 1 from public.octotek_org_invites where id = $1 and status = 'pending'`, [
        sent.id
      ])
    ).toHaveLength(1)
    // The member cannot step into the gap.
    const promote = { p_org: company.id, p_user: member.id }
    expect(
      await outcome(rpc(member, 'octotek_org_member_set_role', { ...promote, p_role: 'owner' }))
    ).toBe('forbidden')
    expect(await outcome(rpc(member, 'octotek_org_transfer_primary', promote))).toBe('forbidden')
    expect(
      await outcome(
        rpc(member, 'octotek_org_support_grant', { p_org: company.id, p_hours: 24, p_reason: null })
      )
    ).toBe('forbidden')

    const successor = await makePerson('successor')
    const hash = tokenHash()
    await rpc('service', 'octotek_staff_org_invite_owner', {
      ...company.staff,
      p_org: company.id,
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
    expect(await seats({ ...company, owner: successor })).toMatchObject({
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
