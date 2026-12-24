import { afterAll, describe, expect, it } from 'vitest'
import {
  as,
  auditActions,
  closePool,
  inDays,
  invite,
  join,
  makeCompany,
  makePerson,
  outcome,
  rpc,
  sql,
  tokenHash
} from './helpers'

afterAll(closePool)

describe('audit log', () => {
  it('records every change, in order, with the right action name', async () => {
    const organization = await makeCompany(10)
    const p_org = organization.id
    const owner = organization.owner
    expect(await auditActions(p_org)).toEqual(['org.created', 'member.invited', 'member.joined'])

    await rpc(owner, 'octotek_org_rename', { p_org, p_name: 'Renamed Organization' })
    const person = await makePerson('audited')
    const sent = await invite(organization, owner, person.email, 'member')
    await rpc(owner, 'octotek_org_invite_resend', {
      p_org,
      p_invite: sent.id,
      p_token_hash: sent.hash.replace(/^./, 'f').replace(/.$/, '0'),
      p_expires_at: inDays(7)
    })
    await rpc(owner, 'octotek_org_invite_revoke', { p_org, p_invite: sent.id })
    const again = await invite(organization, owner, person.email, 'member')
    await rpc(person, 'octotek_org_invite_accept', { p_token_hash: again.hash })
    await rpc(owner, 'octotek_org_member_set_role', { p_org, p_user: person.id, p_role: 'admin' })
    await rpc(owner, 'octotek_org_member_set_status', {
      p_org,
      p_user: person.id,
      p_status: 'suspended'
    })
    await rpc(owner, 'octotek_org_member_set_status', {
      p_org,
      p_user: person.id,
      p_status: 'active'
    })
    await rpc(owner, 'octotek_org_member_set_status', {
      p_org,
      p_user: person.id,
      p_status: 'removed'
    })
    const leaver = await join(organization, 'owner')
    await rpc(owner, 'octotek_org_transfer_primary', { p_org, p_user: leaver.id })
    await rpc(owner, 'octotek_org_leave', { p_org })
    await rpc(leaver, 'octotek_org_support_grant', { p_org, p_hours: 24, p_reason: 'first' })
    await rpc(leaver, 'octotek_org_support_grant', { p_org, p_hours: 168, p_reason: 'longer' })
    await rpc(leaver, 'octotek_org_support_revoke', { p_org })
    const staff = organization.staff
    await rpc('service', 'octotek_staff_org_update', {
      ...staff,
      p_org,
      p_changes: {
        name: 'Staff Named',
        seatLimit: 12,
        planKey: 'team',
        billingEmail: 'pay@example.test'
      }
    })
    await rpc('service', 'octotek_staff_org_set_status', { ...staff, p_org, p_status: 'suspended' })

    expect(await auditActions(p_org)).toEqual([
      'org.created',
      'member.invited',
      'member.joined',
      'org.renamed',
      'member.invited',
      'invite.resent',
      'invite.revoked',
      'member.invited',
      'member.joined',
      'member.role_changed',
      'member.suspended',
      'member.reactivated',
      'member.removed',
      'member.invited',
      'member.joined',
      'owner.primary_transferred',
      'member.left',
      'support_access.granted',
      'support_access.granted',
      'support_access.revoked',
      'org.renamed',
      'org.seats_changed',
      'org.billing_changed',
      'org.status_changed'
    ])
  })

  it('writes nothing when nothing changed or the call was refused', async () => {
    const organization = await makeCompany()
    const member = await join(organization, 'member')
    const before = await auditActions(organization.id)
    await rpc(organization.owner, 'octotek_org_rename', {
      p_org: organization.id,
      p_name: organization.name
    })
    await rpc(organization.owner, 'octotek_org_member_set_role', {
      p_org: organization.id,
      p_user: member.id,
      p_role: 'member'
    })
    await rpc(organization.owner, 'octotek_org_member_set_status', {
      p_org: organization.id,
      p_user: member.id,
      p_status: 'active'
    })
    await rpc(organization.owner, 'octotek_org_support_revoke', { p_org: organization.id })
    await rpc('service', 'octotek_staff_org_update', {
      ...organization.staff,
      p_org: organization.id,
      p_changes: {}
    })
    await outcome(rpc(member, 'octotek_org_rename', { p_org: organization.id, p_name: 'Nope' }))
    await outcome(
      rpc(organization.owner, 'octotek_org_member_set_role', {
        p_org: organization.id,
        p_user: organization.owner.id,
        p_role: 'guest'
      })
    )
    expect(await auditActions(organization.id)).toEqual(before)
  })

  it('records who, what and where from, with before and after', async () => {
    const organization = await makeCompany()
    const member = await join(organization, 'member')
    await rpc(organization.owner, 'octotek_org_member_set_role', {
      p_org: organization.id,
      p_user: member.id,
      p_role: 'admin',
      p_context: {
        ip: '203.0.113.9',
        userAgent: 'x'.repeat(2000),
        requestId: 'req-1',
        actorEmail: 'forged@example.test',
        extra: { nested: true }
      }
    })
    const [row] = await sql<Record<string, any>>(
      `select * from public.octotek_org_audit where org_id = $1 order by id desc limit 1`,
      [organization.id]
    )
    expect(row).toMatchObject({
      actor_type: 'user',
      actor_id: organization.owner.id,
      actor_email: organization.owner.email,
      action: 'member.role_changed',
      target_type: 'member',
      target_id: member.id,
      target_label: member.email,
      before: { role: 'member' },
      after: { role: 'admin' }
    })
    // Only the three known keys are kept, and each is cut to size.
    expect(Object.keys(row.context).sort()).toEqual(['ip', 'requestId', 'userAgent'])
    expect(row.context.userAgent).toHaveLength(512)

    // Context of the wrong shape is dropped, not stored and not an error.
    for (const context of [['a'], 'text', 7, { ip: 5 }]) {
      await rpc(organization.owner, 'octotek_org_rename', {
        p_org: organization.id,
        p_name: `Name ${tokenHash().slice(0, 6)}`,
        p_context: JSON.stringify(context)
      })
      const [last] = await sql<{ context: unknown }>(
        `select context from public.octotek_org_audit where org_id = $1 order by id desc limit 1`,
        [organization.id]
      )
      expect(last.context).toBeNull()
    }
  })

  it('cannot be changed, deleted or emptied by anyone, including the role the functions run as', async () => {
    const organization = await makeCompany()
    const [{ id }] = await sql<{ id: string }>(
      'select id from public.octotek_org_audit where org_id = $1 limit 1',
      [organization.id]
    )
    const attempts = [
      [`update public.octotek_org_audit set action = 'org.hidden' where id = $1`, [id]],
      [`delete from public.octotek_org_audit where id = $1`, [id]],
      [`truncate public.octotek_org_audit`, []]
    ] as const
    for (const who of ['owner', 'superuser'] as const) {
      for (const [statement, params] of attempts) {
        expect(
          await outcome(as(who, (query) => query(statement, [...params]))),
          `${who}: ${statement}`
        ).toBe('pg:55000')
      }
    }
    for (const who of ['service', organization.owner, 'anon'] as const) {
      for (const [statement, params] of attempts) {
        expect(await outcome(as(who, (query) => query(statement, [...params]))), statement).toBe(
          'pg:42501'
        )
      }
      expect(
        await outcome(
          as(who, (query) =>
            query(
              `insert into public.octotek_org_audit (org_id, actor_type, action) values ($1, 'system', 'org.forged')`,
              [organization.id]
            )
          )
        )
      ).toBe('pg:42501')
    }
    const [{ n }] = await sql<{ n: number }>(
      'select count(*)::int as n from public.octotek_org_audit where org_id = $1',
      [organization.id]
    )
    expect(n).toBe(3)
  })

  it('pages newest first and clamps the page size to 1..200', async () => {
    const organization = await makeCompany()
    await sql(
      `insert into public.octotek_org_audit (org_id, actor_type, action)
         select $1, 'system', 'test.filler' from generate_series(1, 230)`,
      [organization.id]
    )
    const list = (args: Record<string, unknown>) =>
      rpc(organization.owner, 'octotek_org_audit_list', { p_org: organization.id, ...args })

    const huge = await list({ p_limit: 100000 })
    expect(huge).toHaveLength(200)
    expect(await list({ p_limit: 0 })).toHaveLength(1)
    expect(await list({ p_limit: -5 })).toHaveLength(1)
    expect(await list({})).toHaveLength(50)
    const ids = huge.map((entry: { id: number }) => entry.id)
    expect(ids).toEqual([...ids].sort((x, y) => y - x))

    const next = await list({ p_limit: 200, p_before_id: ids[ids.length - 1] })
    expect(next).toHaveLength(33)
    expect(next[0].id).toBeLessThan(ids[ids.length - 1])
    expect(next[next.length - 1]).toMatchObject({ action: 'org.created', actorType: 'staff' })
    expect(Object.keys(next[0]).sort()).toEqual([
      'action',
      'actorEmail',
      'actorType',
      'after',
      'at',
      'before',
      'id',
      'targetLabel',
      'targetType'
    ])
  })
})
