import { afterAll, describe, expect, it } from 'vitest'
import { readLoginConfig } from '../../src/config'
import { createSupabaseOrgStore, createSupabaseStaffOrgStore } from '../../src/orgs/supabase-store'
import { INVITE_TTL_MS, OrgError } from '../../src/orgs/types'
import { UpstreamError } from '../../src/types'
import { closePool, makePerson, makeStaff, rpc, tokenHash, type Person, type Who } from './helpers'

afterAll(closePool)

const SECRET = 'sb_secret_test'
// Built from the environment reader so new config fields never break this file.
const config = readLoginConfig({
  SUPABASE_URL: 'https://project.supabase.test',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  SUPABASE_SECRET_KEY: SECRET,
  OCTOTEK_CODE_SECRET: 'x'.repeat(32)
})

type Seen = { url: string; headers: Record<string, string>; body: Record<string, unknown> }

// Stands in for the Data API: runs the same function against the scratch database as the role
// the headers ask for, and answers errors in PostgREST's shape. So the store is exercised
// against the real SQL (argument names, shapes, refusals), not a hand-written fake.
function dataApi(people: Person[], seen: Seen[] = []): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    seen.push({ url, headers, body })
    const bearer = (headers.authorization ?? '').replace(/^Bearer /, '')
    let who: Who
    if (headers.apikey === SECRET && (bearer === '' || bearer === SECRET)) {
      who = 'service'
    } else if (bearer === 'expired') {
      return Response.json({ code: 'PGRST301', message: 'JWT expired' }, { status: 401 })
    } else {
      const person = people.find((candidate) => candidate.id === bearer)
      who = person ?? 'anon'
    }
    const name = new URL(url).pathname.replace('/rest/v1/rpc/', '')
    try {
      const result = await rpc(who, name, body)
      return result === null || result === undefined || result === ''
        ? new Response('null', { status: 200 })
        : Response.json(result)
    } catch (error) {
      const failure = error as { code?: string; message?: string }
      const status = failure.code === '42501' ? (who === 'anon' ? 401 : 403) : 400
      return Response.json({ code: failure.code, message: failure.message, details: null, hint: null }, { status })
    }
  }) as unknown as typeof fetch
}

describe('Supabase organization stores against the real functions', () => {
  it('carry a company from staff creation to a full roster', async () => {
    const staffRow = await makeStaff()
    const staff = { userId: staffRow.p_staff_user, email: staffRow.p_staff_email }
    const owner = await makePerson('owner')
    const invited = await makePerson('invited')
    const seen: Seen[] = []
    const api = dataApi([owner, invited], seen)
    const staffStore = createSupabaseStaffOrgStore(config, api)
    const store = createSupabaseOrgStore(config, api)
    const slug = `store-${tokenHash().slice(0, 8)}`
    const ownerHash = tokenHash()
    const expiresAt = Date.now() + INVITE_TTL_MS

    expect((await staffStore.plans()).map((plan) => plan.key)).toEqual(['individual', 'team'])
    const created = await staffStore.create(staff, {
      name: 'Store Co', slug, planKey: 'team', seatLimit: 3, ownerEmail: owner.email,
      notes: 'first note', tokenHash: ownerHash, expiresAt
    })
    expect(created).toMatchObject({ name: 'Store Co', slug, seatLimit: 3, notes: 'first note', billingEmail: null })
    expect(Date.parse(created.roster.invites[0].expiresAt)).toBe(expiresAt)
    // New secret keys go in apikey only; a person's call carries their token and the public key.
    expect(seen[0].headers).toMatchObject({ apikey: SECRET })
    expect(seen[0].headers.authorization).toBeUndefined()

    expect(await staffStore.invitePreview(ownerHash)).toMatchObject({ orgName: 'Store Co', orgSlug: slug, email: owner.email })
    expect(await staffStore.invitePreview(tokenHash())).toBeNull()

    const joined = await store.acceptInvite(owner.id, ownerHash, { ip: '198.51.100.7', requestId: 'r1' })
    expect(joined).toMatchObject({ id: created.id, role: 'owner', isPrimaryOwner: true })
    expect(seen.at(-1)?.headers).toMatchObject({
      apikey: 'sb_publishable_test', authorization: `Bearer ${owner.id}`
    })

    const mine = await store.listMine(owner.id)
    expect(mine.map((org) => org.kind)).toEqual(['personal', 'team'])
    expect((await store.get(owner.id, created.id)).seats).toMatchObject({ limit: 3, used: 1 })
    expect((await store.getBySlug(owner.id, slug))?.id).toBe(created.id)
    expect(await store.getBySlug(invited.id, slug)).toBeNull()
    expect((await store.rename(owner.id, created.id, 'Store Company')).name).toBe('Store Company')

    const hash = tokenHash()
    const sent = await store.createInvite(owner.id, created.id, { email: invited.email, role: 'member', tokenHash: hash, expiresAt })
    expect(sent).toMatchObject({ email: invited.email, role: 'member', status: 'pending' })
    const freshHash = tokenHash()
    expect((await store.resendInvite(owner.id, created.id, sent.id, { tokenHash: freshHash, expiresAt })).id).toBe(sent.id)
    await store.acceptInvite(invited.id, freshHash)
    const roster = await store.roster(owner.id, created.id)
    expect(roster.members.map((member) => member.email)).toEqual([owner.email, invited.email])

    expect((await store.setMemberRole(owner.id, created.id, invited.id, 'admin')).role).toBe('admin')
    expect((await store.setMemberStatus(owner.id, created.id, invited.id, 'suspended')).status).toBe('suspended')
    expect((await store.setMemberStatus(owner.id, created.id, invited.id, 'active')).status).toBe('active')
    await store.transferPrimaryOwner(owner.id, created.id, invited.id)
    await store.leave(owner.id, created.id)
    expect((await store.listMine(owner.id)).map((org) => org.kind)).toEqual(['personal'])

    expect(await store.supportAccess(invited.id, created.id)).toBeNull()
    const grant = await store.grantSupportAccess(invited.id, created.id, { hours: 24, reason: 'help' })
    expect(await store.supportAccess(invited.id, created.id)).toEqual(grant)
    expect((await staffStore.setMemberRole(staff, created.id, invited.id, 'owner')).role).toBe('owner')
    const added = await staffStore.inviteMember(staff, created.id, {
      email: 'added@example.test', role: 'guest', tokenHash: tokenHash(), expiresAt
    })
    await store.revokeInvite(invited.id, created.id, added.id)
    await store.revokeSupportAccess(invited.id, created.id)
    await expect(staffStore.setMemberStatus(staff, created.id, owner.id, 'active')).rejects.toEqual(
      new OrgError('support_access_required')
    )

    const audit = await store.audit(invited.id, created.id, { limit: 3 })
    expect(audit.map((entry) => entry.action)).toEqual([
      'support_access.revoked', 'invite.revoked', 'member.invited'
    ])
    const older = await store.audit(invited.id, created.id, { limit: 200, beforeId: audit[2].id })
    expect(older.at(-1)?.action).toBe('org.created')
    const [joinedEntry] = (await store.audit(invited.id, created.id, { limit: 200 })).filter(
      (entry) => entry.action === 'member.joined' && entry.actorEmail === owner.email
    )
    expect(joinedEntry).toBeDefined()

    // Absent keys are left alone; null clears.
    expect(await staffStore.update(staff, created.id, { seatLimit: 9 })).toMatchObject({ seatLimit: 9, notes: 'first note' })
    expect(await staffStore.update(staff, created.id, { notes: null, billingEmail: 'pay@example.test' })).toMatchObject({
      seatLimit: 9, notes: null, billingEmail: 'pay@example.test'
    })
    expect((await staffStore.setStatus(staff, created.id, 'suspended')).status).toBe('suspended')
    const listed = await staffStore.list(slug, 10, 0)
    expect(listed.total).toBe(1)
    expect(listed.orgs[0]).toMatchObject({ id: created.id, status: 'suspended', primaryOwnerEmail: invited.email })
    expect((await staffStore.get(created.id))?.recentAudit.length).toBeGreaterThan(5)
    expect(await staffStore.get('11111111-1111-4111-8111-111111111111')).toBeNull()
    await expect(staffStore.inviteOwner(staff, created.id, { email: 'o@example.test', tokenHash: tokenHash(), expiresAt }))
      .rejects.toEqual(new OrgError('support_access_required'))
  })

  it('turn database refusals into OrgError and everything else into UpstreamError', async () => {
    const person = await makePerson()
    const store = createSupabaseOrgStore(config, dataApi([person]))
    const nowhere = '11111111-1111-4111-8111-111111111111'
    await expect(store.get(person.id, nowhere)).rejects.toEqual(new OrgError('org_not_found'))
    await expect(store.acceptInvite(person.id, tokenHash())).rejects.toEqual(new OrgError('invite_not_found'))
    await expect(store.leave(person.id, person.id)).rejects.toEqual(new OrgError('org_not_found'))
    await store.listMine(person.id)
    await expect(store.leave(person.id, person.id)).rejects.toEqual(new OrgError('personal_org'))
    // An expired or unknown token is "sign in again", not a server fault.
    await expect(store.listMine('expired')).rejects.toEqual(new OrgError('not_signed_in'))
    await expect(store.listMine('not-a-known-token')).rejects.toEqual(new OrgError('not_signed_in'))
    // Not a refusal code: a malformed id is the caller's bug and stays an upstream error.
    await expect(store.get(person.id, 'not-a-uuid')).rejects.toEqual(new UpstreamError(400, '22P02'))
  })

  it('does not mistake an unrelated database message for a refusal code', async () => {
    const api = (async () =>
      Response.json({ code: 'P0001', message: 'something else went wrong' }, { status: 400 })) as unknown as typeof fetch
    await expect(createSupabaseOrgStore(config, api).listMine('t')).rejects.toEqual(new UpstreamError(400, 'P0001'))
    const forbidden = (async () =>
      Response.json({ code: '42501', message: 'permission denied' }, { status: 403 })) as unknown as typeof fetch
    await expect(createSupabaseOrgStore(config, forbidden).listMine('t')).rejects.toEqual(new UpstreamError(403, '42501'))
    await expect(createSupabaseStaffOrgStore(config, forbidden).plans()).rejects.toEqual(new UpstreamError(403, '42501'))
    const unauthorized = (async () => new Response('', { status: 401 })) as unknown as typeof fetch
    await expect(createSupabaseStaffOrgStore(config, unauthorized).plans()).rejects.toEqual(new UpstreamError(401))
  })

  it('sends a legacy service key as a bearer token too', async () => {
    const seen: Seen[] = []
    const api = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string>, body: {} })
      return Response.json([])
    }) as unknown as typeof fetch
    await createSupabaseStaffOrgStore({ ...config, supabaseServiceRoleKey: 'eyJlegacy.jwt.key' }, api).plans()
    expect(seen[0].url).toBe('https://project.supabase.test/rest/v1/rpc/octotek_staff_plans')
    expect(seen[0].headers).toMatchObject({ apikey: 'eyJlegacy.jwt.key', authorization: 'Bearer eyJlegacy.jwt.key' })
  })
})
