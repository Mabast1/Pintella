import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { OrgError } from '../src/orgs/types'
import { STAFF, createOrgFakes } from './orgs-fakes'
import { runParityScenario } from './orgs-parity'

describe('the in-memory organization stores', () => {
  it('follow the same scenario as the database functions (see test/db/parity.dbtest.ts)', async () => {
    const fakes = createOrgFakes()
    await runParityScenario({
      store: fakes.store,
      staff: fakes.staff,
      staffActor: STAFF,
      now: fakes.now,
      async person(label, options) {
        const user = fakes.addUser({ email: `${label}@parity.test`, confirmed: options?.confirmed })
        return { id: user.id, email: user.email, token: fakes.tokenFor(user.id) }
      },
      async plantInvite(orgId, email, role) {
        const { invite } = fakes.seedInvite(orgId, { email, role })
        return { id: invite.id, tokenHash: invite.tokenHash }
      },
      async expireInvite(inviteId) {
        fakes.state.invites.find((invite) => invite.id === inviteId)!.expiresAt =
          fakes.now() - 60_000
      },
      async deletePerson(id) {
        const { state } = fakes
        state.users.delete(id)
        state.tokens.delete(`token-${id}`)
        state.orgs.delete(id)
        state.members = state.members.filter(
          (member) => member.userId !== id && member.orgId !== id
        )
      }
    })
  })

  it('stop one person at 2,000 changes per organization per hour, and nobody else', async () => {
    const fakes = createOrgFakes()
    const owner = fakes.addUser({ email: 'owner@acme.test' })
    const admin = fakes.addUser({ email: 'admin@acme.test' })
    const acme = fakes.seedCompany({
      name: 'Acme',
      owner,
      members: [{ user: admin, role: 'admin' }]
    })
    const [ownerToken, adminToken] = [fakes.tokenFor(owner.id), fakes.tokenFor(admin.id)]
    for (let n = 0; n < 2000; n += 1) {
      await fakes.store.rename(adminToken, acme.id, `Acme ${n}`)
    }
    await expect(fakes.store.rename(adminToken, acme.id, 'Acme again')).rejects.toEqual(
      new OrgError('rate_limited')
    )
    expect(fakes.state.orgs.get(acme.id)!.name).toBe('Acme 1999')
    // The owner can still remove the admin who used up their own allowance.
    expect(
      (await fakes.store.setMemberStatus(ownerToken, acme.id, admin.id, 'removed')).status
    ).toBe('removed')
    fakes.state.members.find((member) => member.userId === admin.id)!.status = 'active'
    fakes.advance(61 * 60_000)
    expect((await fakes.store.rename(adminToken, acme.id, 'Acme later')).name).toBe('Acme later')
  })

  it('undo everything a refused call did before it was refused', async () => {
    const fakes = createOrgFakes()
    const before = () =>
      JSON.stringify([[...fakes.state.orgs], fakes.state.invites, fakes.state.audit])
    const empty = before()
    await expect(
      fakes.staff.create(STAFF, {
        name: 'Acme',
        slug: 'acme',
        planKey: 'team',
        seatLimit: 3,
        ownerEmail: 'not an address',
        tokenHash: randomBytes(32).toString('hex'),
        expiresAt: fakes.now() + 60_000
      })
    ).rejects.toEqual(new OrgError('invalid_request'))
    expect(before()).toBe(empty)
  })
})
