import { afterAll, describe, expect, it } from 'vitest'
import {
  auditActions,
  closePool,
  inDays,
  invite,
  join,
  makeCompany,
  makePerson,
  outcome,
  rpc,
  tokenHash
} from './helpers'

afterAll(closePool)

describe('a suspended organization', () => {
  for (const status of ['suspended', 'scheduled_deletion']) {
    it(`refuses every change by its people while ${status}, and still answers reads`, async () => {
      const organization = await makeCompany()
      const p_org = organization.id
      const owner = organization.owner
      const admin = await join(organization, 'admin')
      const member = await join(organization, 'member')
      const invited = await makePerson('invited')
      const pending = await invite(organization, owner, invited.email, 'member')
      await rpc(owner, 'octotek_org_support_grant', { p_org, p_hours: 24, p_reason: 'before' })

      await rpc('service', 'octotek_staff_org_set_status', {
        ...organization.staff,
        p_org,
        p_status: status
      })
      const before = await auditActions(p_org)
      const fresh = () => ({ p_token_hash: tokenHash(), p_expires_at: inDays(14) })

      const changes: Array<[string, Record<string, unknown>]> = [
        ['octotek_org_rename', { p_org, p_name: 'Still Here' }],
        [
          'octotek_org_invite_create',
          { p_org, p_email: 'new@example.test', p_role: 'guest', ...fresh() }
        ],
        ['octotek_org_invite_resend', { p_org, p_invite: pending.id, ...fresh() }],
        ['octotek_org_invite_revoke', { p_org, p_invite: pending.id }],
        ['octotek_org_member_set_role', { p_org, p_user: member.id, p_role: 'admin' }],
        ['octotek_org_member_set_status', { p_org, p_user: member.id, p_status: 'removed' }],
        ['octotek_org_transfer_primary', { p_org, p_user: admin.id }],
        ['octotek_org_support_grant', { p_org, p_hours: 24, p_reason: 'again' }]
      ]
      for (const caller of [owner, admin]) {
        for (const [name, args] of changes) {
          expect(await outcome(rpc(caller, name, args)), name).toBe('org_suspended')
        }
      }
      expect(await outcome(rpc(member, 'octotek_org_leave', { p_org }))).toBe('org_suspended')
      expect(
        await outcome(rpc(invited, 'octotek_org_invite_accept', { p_token_hash: pending.hash }))
      ).toBe('org_suspended')
      expect(await auditActions(p_org)).toEqual(before)

      // Reads keep working so the console can explain.
      expect(await rpc(member, 'octotek_org_get', { p_org })).toMatchObject({
        status,
        role: 'member'
      })
      expect((await rpc(member, 'octotek_my_orgs')).map((org: { id: string }) => org.id)).toContain(
        p_org
      )
      expect(
        (await rpc(owner, 'octotek_org_get_by_slug', { p_slug: organization.slug })).status
      ).toBe(status)
      expect((await rpc(owner, 'octotek_org_roster', { p_org })).members).toHaveLength(3)
      expect(await rpc(owner, 'octotek_org_support_get', { p_org })).not.toBeNull()
      expect((await rpc(owner, 'octotek_org_audit_list', { p_org }))[0].action).toBe(
        'org.status_changed'
      )

      // Ending support access is the one change that still works, so suspending an organization
      // can never hold its support access open.
      expect(await outcome(rpc(admin, 'octotek_org_support_revoke', { p_org }))).toBe('ok')
      expect((await rpc(owner, 'octotek_org_audit_list', { p_org }))[0].action).toBe(
        'support_access.revoked'
      )

      // Back to active: everything works again.
      await rpc('service', 'octotek_staff_org_set_status', {
        ...organization.staff,
        p_org,
        p_status: 'active'
      })
      expect(
        await outcome(rpc(invited, 'octotek_org_invite_accept', { p_token_hash: pending.hash }))
      ).toBe('ok')
      expect(await outcome(rpc(owner, 'octotek_org_rename', { p_org, p_name: 'Back Again' }))).toBe(
        'ok'
      )
    })
  }
})
