import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashInviteSecret, newInviteSecret } from '../../src/orgs/invite-links'
import { createSupabaseStaffOrgStore } from '../../src/orgs/supabase-store'
import type { StaffActor, StaffOrgStore } from '../../src/orgs/types'
import { readLoginConfig } from '../../src/config'
// @ts-expect-error plain JavaScript module without types
import { DEV_CODE, startStack } from '../../scripts/local-stack/stack.mjs'

type Stack = {
  publicUrl: string
  supabaseUrl: string
  databaseUrl: string
  anonKey: string
  serviceKey: string
  stop: () => Promise<void>
}
type Person = { id: string; email: string; token: string }
type Reply = { status: number; body: any }

let stack: Stack
let staffStore: StaffOrgStore
let staffActor: StaffActor
let db: pg.Client

async function send(url: string, init: RequestInit & { json?: unknown } = {}): Promise<Reply> {
  const { json, ...rest } = init
  const response = await fetch(url, {
    ...rest,
    headers: {
      ...(json === undefined ? {} : { 'content-type': 'application/json' }),
      ...rest.headers
    },
    body: json === undefined ? rest.body : JSON.stringify(json)
  })
  const text = await response.text()
  let body: unknown = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // Not JSON: the text itself is what the assertion will show.
  }
  return { status: response.status, body }
}

/** The email code sign-in an app would do against Supabase Auth, here against the stand-in. */
async function signIn(email: string): Promise<Person> {
  const auth = `${stack.supabaseUrl}/auth/v1`
  const headers = { apikey: stack.anonKey }
  const sent = await send(`${auth}/otp`, {
    method: 'POST',
    headers,
    json: { email, create_user: true }
  })
  expect(sent.status, JSON.stringify(sent.body)).toBe(200)
  const session = await send(`${auth}/verify`, {
    method: 'POST',
    headers,
    json: { type: 'email', email, token: DEV_CODE }
  })
  expect(session.status, JSON.stringify(session.body)).toBe(200)
  return { id: session.body.user.id, email, token: session.body.access_token }
}

const api = (person: Person, method: string, path: string, json?: unknown): Promise<Reply> =>
  send(`${stack.publicUrl}${path}`, {
    method,
    headers: { authorization: `Bearer ${person.token}` },
    json
  })

/** Straight to PostgREST through the gateway, the way someone would with a token lifted from the app. */
const rest = (token: string, method: string, path: string, json?: unknown): Promise<Reply> =>
  send(`${stack.supabaseUrl}/rest/v1/${path}`, {
    method,
    headers: { apikey: stack.anonKey, authorization: `Bearer ${token}` },
    json
  })

async function organization(name: string, slug: string, seats: number, ownerEmail: string) {
  const fresh = newInviteSecret(Date.now())
  const detail = await staffStore.create(staffActor, {
    name,
    slug,
    planKey: 'team',
    seatLimit: seats,
    ownerEmail,
    tokenHash: fresh.tokenHash,
    expiresAt: fresh.expiresAt
  })
  return { id: detail.id, ownerSecret: fresh.secret }
}

beforeAll(async () => {
  stack = await startStack({
    database: `octotek_stack_${process.pid}`,
    temporary: true,
    quiet: true
  })
  db = new pg.Client({ connectionString: stack.databaseUrl })
  await db.connect()
  const staff = await signIn('staff@octotek.io')
  await db.query(`insert into public.octotek_staff (user_id, email) values ($1, $2)`, [
    staff.id,
    staff.email
  ])
  staffActor = { userId: staff.id, email: staff.email }
  staffStore = createSupabaseStaffOrgStore(
    readLoginConfig({
      SUPABASE_URL: stack.supabaseUrl,
      SUPABASE_PUBLISHABLE_KEY: stack.anonKey,
      SUPABASE_SECRET_KEY: stack.serviceKey,
      OCTOTEK_CODE_SECRET: 'stack-test-code-secret-that-is-long-enough'
    })
  )
})

afterAll(async () => {
  await db?.end()
  await stack?.stop()
})

describe('the whole stack over real HTTP', () => {
  let ava: Person
  let ben: Person
  let mia: Person
  let acme: { id: string; ownerSecret: string }
  let bolt: { id: string; ownerSecret: string }

  it('signs people in through the auth stand-in and gives each a Personal space', async () => {
    ava = await signIn('ava@acme.test')
    ben = await signIn('ben@bolt.test')
    mia = await signIn('mia@acme.test')
    const mine = await api(ava, 'GET', '/v1/orgs')
    expect(mine.status).toBe(200)
    expect(mine.body.organizations).toHaveLength(1)
    expect(mine.body.organizations[0].kind).toBe('personal')
    expect((await send(`${stack.publicUrl}/v1/orgs`)).status).toBe(401)
    expect((await api({ ...ava, token: 'not-a-token' }, 'GET', '/v1/orgs')).status).toBe(401)
  })

  it('lets staff create two organizations and their owners accept through the worker', async () => {
    acme = await organization('Acme', 'acme', 2, ava.email)
    bolt = await organization('Bolt', 'bolt', 3, ben.email)

    const wrongPerson = await api(ben, 'POST', '/v1/invites/accept', { token: acme.ownerSecret })
    expect(wrongPerson.status).toBe(403)
    expect(wrongPerson.body.error).toBe('invite_email_mismatch')

    const accepted = await api(ava, 'POST', '/v1/invites/accept', { token: acme.ownerSecret })
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
    expect(accepted.body.organization.id).toBe(acme.id)
    expect((await api(ben, 'POST', '/v1/invites/accept', { token: bolt.ownerSecret })).status).toBe(
      200
    )

    const again = await api(ava, 'POST', '/v1/invites/accept', { token: acme.ownerSecret })
    expect(again.status).toBe(404)
    const detail = await api(ava, 'GET', `/v1/orgs/${acme.id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.role).toBe('owner')
  })

  it('fills the last seat, then refuses the next invite with seat_limit_reached', async () => {
    const first = await api(ava, 'POST', `/v1/orgs/${acme.id}/invites`, {
      email: mia.email,
      role: 'member'
    })
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    expect(first.body.link).toMatch(new RegExp(`^${stack.publicUrl}/join/[A-Za-z0-9_-]{32,}$`))

    const second = await api(ava, 'POST', `/v1/orgs/${acme.id}/invites`, {
      email: 'extra@acme.test',
      role: 'member'
    })
    expect(second.status).toBe(409)
    expect(second.body.error).toBe('seat_limit_reached')

    const secret = first.body.link.split('/join/')[1]
    expect((await api(mia, 'POST', '/v1/invites/accept', { token: secret })).status).toBe(200)
    const roster = await api(mia, 'GET', `/v1/orgs/${acme.id}/members`)
    expect(roster.status).toBe(200)
    expect(roster.body.members.map((m: { email: string }) => m.email).sort()).toEqual([
      ava.email,
      mia.email
    ])
  })

  it("answers 404 to another organization's owner on every route of the organization", async () => {
    const base = `/v1/orgs/${acme.id}`
    const invite = (
      await db.query(`select id from public.octotek_org_invites where org_id = $1 limit 1`, [
        acme.id
      ])
    ).rows[0].id
    const calls: [string, string, unknown?][] = [
      ['GET', base],
      ['PATCH', base, { name: 'Taken over' }],
      ['GET', `${base}/members`],
      ['PATCH', `${base}/members/${mia.id}`, { role: 'admin' }],
      ['PATCH', `${base}/members/${mia.id}`, { status: 'suspended' }],
      ['PATCH', `${base}/members/${ben.id}`, { role: 'owner' }],
      ['DELETE', `${base}/members/${mia.id}`],
      ['POST', `${base}/invites`, { email: ben.email, role: 'owner' }],
      ['DELETE', `${base}/invites/${invite}`],
      ['POST', `${base}/invites/${invite}/resend`],
      ['POST', `${base}/leave`],
      ['POST', `${base}/transfer`, { userId: ben.id }],
      ['GET', `${base}/support-access`],
      ['POST', `${base}/support-access`, { hours: 24, reason: 'Looking around' }],
      ['DELETE', `${base}/support-access`],
      ['GET', `${base}/audit`]
    ]
    for (const [method, path, body] of calls) {
      const reply = await api(ben, method, path, body)
      expect(reply.status, `${method} ${path} -> ${JSON.stringify(reply.body)}`).toBe(404)
      expect(reply.body.error, `${method} ${path}`).toBe('org_not_found')
    }
    const untouched = await api(ava, 'GET', base)
    expect(untouched.body.name).toBe('Acme')
    const mine = await api(ben, 'GET', '/v1/orgs')
    expect(mine.body.organizations.map((o: { id: string }) => o.id)).not.toContain(acme.id)
  })

  it('keeps a member JWT inside its own organization when it goes straight to PostgREST', async () => {
    const orgs = await rest(mia.token, 'GET', 'octotek_orgs?select=id,name')
    expect(orgs.status).toBe(200)
    const seen = orgs.body.map((o: { id: string }) => o.id)
    expect(seen).toContain(acme.id)
    expect(seen).not.toContain(bolt.id)

    for (const table of [
      'octotek_org_members',
      'octotek_org_invites',
      'octotek_org_audit',
      'octotek_org_support_grants'
    ]) {
      const rows = await rest(mia.token, 'GET', `${table}?org_id=eq.${bolt.id}&select=*`)
      expect(rows.status === 200 ? rows.body : [], table).toEqual([])
    }
    const everyone = await rest(mia.token, 'GET', 'octotek_org_members?select=org_id')
    expect(everyone.body.map((m: { org_id: string }) => m.org_id)).not.toContain(bolt.id)
    expect((await rest(mia.token, 'GET', 'octotek_staff?select=*')).body).not.toEqual(
      expect.arrayContaining([expect.anything()])
    )

    const write = await rest(mia.token, 'PATCH', `octotek_orgs?id=eq.${acme.id}`, {
      seat_limit: 500
    })
    expect(write.status).toBeGreaterThanOrEqual(400)
    const insert = await rest(mia.token, 'POST', 'octotek_org_members', {
      org_id: bolt.id,
      user_id: mia.id,
      role: 'owner',
      status: 'active'
    })
    expect(insert.status).toBeGreaterThanOrEqual(400)
    expect((await api(ava, 'GET', `/v1/orgs/${acme.id}`)).body.seats.limit).toBe(2)

    const get = await rest(mia.token, 'POST', 'rpc/octotek_org_get', { p_org: bolt.id })
    expect(get.status).toBe(400)
    expect(get.body.message).toBe('org_not_found')

    const staffCalls: [string, unknown][] = [
      ['octotek_staff_orgs', { p_search: null, p_limit: 50, p_offset: 0 }],
      ['octotek_staff_org', { p_org: bolt.id }],
      ['octotek_staff_plans', {}],
      [
        'octotek_staff_org_update',
        {
          p_staff_user: mia.id,
          p_staff_email: mia.email,
          p_org: acme.id,
          p_changes: { seatLimit: 500 }
        }
      ],
      [
        'octotek_staff_org_set_status',
        {
          p_staff_user: staffActor.userId,
          p_staff_email: staffActor.email,
          p_org: bolt.id,
          p_status: 'suspended'
        }
      ]
    ]
    for (const [name, args] of staffCalls) {
      const reply = await rest(mia.token, 'POST', `rpc/${name}`, args)
      expect([401, 403], `${name} -> ${reply.status} ${JSON.stringify(reply.body)}`).toContain(
        reply.status
      )
    }
    // The publishable key alone is the anon role: it sees nothing and cannot call anything.
    const anon = await rest(stack.anonKey, 'GET', 'octotek_orgs?select=id')
    expect(anon.status === 200 ? anon.body : []).toEqual([])
    expect((await api(ben, 'GET', `/v1/orgs/${bolt.id}`)).body.status).toBe('active')
  })

  it('shuts a removed member out at once, with the token they already hold', async () => {
    expect((await api(mia, 'GET', `/v1/orgs/${acme.id}`)).status).toBe(200)
    const removed = await api(ava, 'DELETE', `/v1/orgs/${acme.id}/members/${mia.id}`)
    expect(removed.status, JSON.stringify(removed.body)).toBe(200)

    for (const path of [
      `/v1/orgs/${acme.id}`,
      `/v1/orgs/${acme.id}/members`,
      `/v1/orgs/${acme.id}/audit`
    ]) {
      const reply = await api(mia, 'GET', path)
      expect(reply.status, path).toBe(404)
      expect(reply.body.error).toBe('org_not_found')
    }
    const mine = await api(mia, 'GET', '/v1/orgs')
    expect(mine.status).toBe(200)
    expect(mine.body.organizations.map((o: { id: string }) => o.id)).not.toContain(acme.id)
    const direct = await rest(
      mia.token,
      'GET',
      `octotek_org_members?org_id=eq.${acme.id}&select=user_id`
    )
    expect(direct.body.map((m: { user_id: string }) => m.user_id)).toEqual([mia.id])
    expect((await rest(mia.token, 'GET', `octotek_orgs?id=eq.${acme.id}&select=id`)).body).toEqual(
      []
    )
  })

  it('serves the sign-in pages and refuses a request without the project key at the gateway', async () => {
    const page = await fetch(`${stack.publicUrl}/login`)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    expect((await send(`${stack.supabaseUrl}/rest/v1/octotek_orgs`)).status).toBe(401)
    expect(hashInviteSecret(acme.ownerSecret)).toMatch(/^[0-9a-f]{64}$/)
  })
})
