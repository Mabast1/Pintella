import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  as,
  closePool,
  inDays,
  invite,
  join,
  makeCompany,
  makePerson,
  orgFunctions,
  orgTables,
  outcome,
  rpc,
  sql,
  tokenHash,
  type Organization,
  type Invite,
  type Person
} from './helpers'

afterAll(closePool)

type World = {
  organization: Organization
  admin: Person
  member: Person
  guest: Person
  pending: Invite
  group: string
}

// Two full organizations, each with every role, a pending invite, support access and a domain row,
// so every tenant table holds rows of both.
async function makeWorld(): Promise<World> {
  const organization = await makeCompany(20)
  const admin = await join(organization, 'admin')
  const member = await join(organization, 'member')
  const guest = await join(organization, 'guest')
  const pending = await invite(
    organization,
    organization.owner,
    `pending-${organization.slug}@example.test`,
    'member'
  )
  await rpc(organization.owner, 'octotek_org_support_grant', {
    p_org: organization.id,
    p_hours: 24,
    p_reason: 'fixture'
  })
  await sql(`insert into public.octotek_org_domains (org_id, domain) values ($1, $2)`, [
    organization.id,
    `${organization.slug}.example.test`
  ])
  const group = await rpc(organization.owner, 'octotek_org_group_create', {
    p_org: organization.id,
    p_name: 'Fixture group'
  })
  await rpc(organization.owner, 'octotek_org_group_members_add', {
    p_org: organization.id,
    p_group: group.id,
    p_users: [member.id, guest.id]
  })
  return { organization, admin, member, guest, pending, group: group.id }
}

let a: World
let b: World
let outsider: Person
let tables: string[]

// The plan catalog is shared by everyone; every other table must be keyed by organization.
const SHARED_TABLES = ['octotek_plans']
const tenantColumn = (table: string) => (table === 'octotek_orgs' ? 'id' : 'org_id')

beforeAll(async () => {
  a = await makeWorld()
  b = await makeWorld()
  outsider = await makePerson('outsider')
  await rpc(outsider, 'octotek_my_orgs')
  tables = await orgTables()
})

/** A fingerprint of everything organization B owns, to prove a refused call changed nothing. */
async function fingerprint(orgId: string): Promise<string> {
  const parts: string[] = []
  for (const table of tables.filter((name) => !SHARED_TABLES.includes(name))) {
    const [row] = await sql<{ digest: string }>(
      `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as digest
         from public.${table} t where t.${tenantColumn(table)} = $1`,
      [orgId]
    )
    parts.push(`${table}:${row.digest}`)
  }
  return parts.join(',')
}

describe('every organization table', () => {
  it('is keyed by organization and holds rows of both organizations (coverage gate)', async () => {
    expect(tables).toContain('octotek_orgs')
    expect(tables.length).toBeGreaterThanOrEqual(7)
    for (const table of tables.filter((name) => !SHARED_TABLES.includes(name))) {
      const keyed = await sql(
        `select 1 from information_schema.columns
          where table_schema = 'public' and table_name = $1 and column_name = $2`,
        [table, tenantColumn(table)]
      )
      expect(keyed, `${table} has no ${tenantColumn(table)} column`).toHaveLength(1)
      for (const world of [a, b]) {
        const [row] = await sql<{ n: number }>(
          `select count(*)::int as n from public.${table} where ${tenantColumn(table)} = $1`,
          [world.organization.id]
        )
        expect(
          row.n,
          `${table} has no fixture rows: add some so isolation is proven`
        ).toBeGreaterThan(0)
      }
    }
  })

  it('shows no member of organization A, in any role, a single row of organization B', async () => {
    const viewers: Array<[string, Person]> = [
      ['owner', a.organization.owner],
      ['admin', a.admin],
      ['member', a.member],
      ['guest', a.guest],
      ['outsider', outsider]
    ]
    for (const [label, viewer] of viewers) {
      for (const table of tables.filter((name) => !SHARED_TABLES.includes(name))) {
        const column = tenantColumn(table)
        const seen = await outcome(
          as(viewer, async (query) => {
            const rows = await query<{ org: string }>(
              `select ${column}::text as org from public.${table}`
            )
            const foreign = rows.filter(
              (row) => row.org !== a.organization.id && row.org !== viewer.id
            )
            if (foreign.length > 0) {
              throw Object.assign(new Error('leak'), { code: 'LEAK' })
            }
          })
        )
        // Either the read works and holds nothing foreign, or the table is closed to people.
        expect(['ok', 'pg:42501'], `${label} reading ${table}: ${seen}`).toContain(seen)
      }
    }
  })

  it('does show an owner their own organization, so the check above is not vacuous', async () => {
    for (const table of [
      'octotek_orgs',
      'octotek_org_members',
      'octotek_org_invites',
      'octotek_org_support_grants',
      'octotek_org_audit'
    ]) {
      const rows = await as(a.organization.owner, (query) =>
        query(
          `select ${tenantColumn(table)} from public.${table} where ${tenantColumn(table)} = $1`,
          [a.organization.id]
        )
      )
      expect(rows.length, table).toBeGreaterThan(0)
    }
    expect(tables).toContain('octotek_org_domains')
    expect(
      await outcome(
        as(a.organization.owner, (query) => query('select org_id from public.octotek_org_domains'))
      )
    ).toBe('pg:42501')
  })

  it('refuses direct insert, update, delete and truncate, even from an owner', async () => {
    for (const who of [a.organization.owner, 'anon' as const]) {
      for (const table of tables) {
        const [{ column }] = await sql<{ column: string }>(
          `select column_name as column from information_schema.columns
            where table_schema = 'public' and table_name = $1 and is_identity = 'NO'
            order by ordinal_position desc limit 1`,
          [table]
        )
        const attempts = [
          `insert into public.${table} default values`,
          `update public.${table} set ${column} = ${column}`,
          `delete from public.${table}`,
          `truncate public.${table}`
        ]
        for (const statement of attempts) {
          expect(await outcome(as(who, (query) => query(statement))), statement).toBe('pg:42501')
        }
      }
    }
  })

  it('never shows people staff notes, billing details or invite token hashes', async () => {
    const hidden: Array<[string, string]> = [
      ['octotek_orgs', 'notes'],
      ['octotek_orgs', 'billing_email'],
      ['octotek_orgs', 'stripe_customer_id'],
      ['octotek_orgs', 'external_id'],
      ['octotek_orgs', 'limit_overrides'],
      ['octotek_org_invites', 'token_hash']
    ]
    for (const [table, column] of hidden) {
      expect(
        await outcome(
          as(a.organization.owner, (query) => query(`select ${column} from public.${table}`))
        ),
        `${table}.${column}`
      ).toBe('pg:42501')
    }
    expect(
      await outcome(as(a.organization.owner, (query) => query('select * from public.octotek_orgs')))
    ).toBe('pg:42501')
  })
})

describe('roles inside one organization', () => {
  const count = async (who: Person, table: string, orgId: string) =>
    (
      await as(who, (query) =>
        query(`select 1 from public.${table} where ${tenantColumn(table)} = $1`, [orgId])
      )
    ).length

  it('lets a guest see only their own membership row', async () => {
    const rows = await as(a.guest, (query) =>
      query<{ user_id: string }>(
        'select user_id from public.octotek_org_members where org_id = $1',
        [a.organization.id]
      )
    )
    expect(rows).toEqual([{ user_id: a.guest.id }])
    const roster = await rpc(a.guest, 'octotek_org_roster', { p_org: a.organization.id })
    expect(roster.members.map((m: { userId: string }) => m.userId)).toEqual([a.guest.id])
    expect(roster.invites).toEqual([])
    for (const table of [
      'octotek_org_invites',
      'octotek_org_audit',
      'octotek_org_support_grants'
    ]) {
      expect(await count(a.guest, table, a.organization.id), table).toBe(0)
    }
  })

  it('lets a member see the directory but not invites, the audit log or support grants', async () => {
    expect(await count(a.member, 'octotek_org_members', a.organization.id)).toBe(4)
    for (const table of [
      'octotek_org_invites',
      'octotek_org_audit',
      'octotek_org_support_grants'
    ]) {
      expect(await count(a.member, table, a.organization.id), table).toBe(0)
    }
    const roster = await rpc(a.member, 'octotek_org_roster', { p_org: a.organization.id })
    expect(roster.members).toHaveLength(4)
    expect(roster.invites).toEqual([])
    const detail = await rpc(a.member, 'octotek_org_get', { p_org: a.organization.id })
    expect(detail.seats).toBeNull()
    for (const name of ['octotek_org_support_get', 'octotek_org_audit_list']) {
      expect(await outcome(rpc(a.member, name, { p_org: a.organization.id })), name).toBe(
        'forbidden'
      )
    }
  })

  it('lets an admin see invites, the audit log and support grants', async () => {
    for (const table of [
      'octotek_org_invites',
      'octotek_org_audit',
      'octotek_org_support_grants'
    ]) {
      expect(await count(a.admin, table, a.organization.id), table).toBeGreaterThan(0)
    }
    const roster = await rpc(a.admin, 'octotek_org_roster', { p_org: a.organization.id })
    expect(roster.invites.map((i: { email: string }) => i.email)).toEqual([a.pending.email])
    expect(JSON.stringify(roster)).not.toContain(a.pending.hash)
    const detail = await rpc(a.admin, 'octotek_org_get', { p_org: a.organization.id })
    expect(detail.seats).toMatchObject({
      limit: 20,
      members: 3,
      pendingInvites: 1,
      used: 4,
      guests: 1
    })
  })

  it('takes read access away on the very next query after removal or suspension', async () => {
    for (const status of ['removed', 'suspended']) {
      const organization = await makeCompany()
      const leaver = await join(organization, 'admin')
      await join(organization, 'member')
      expect(await count(leaver, 'octotek_orgs', organization.id)).toBe(1)
      expect(await count(leaver, 'octotek_org_members', organization.id)).toBe(3)
      expect(await count(leaver, 'octotek_org_audit', organization.id)).toBeGreaterThan(0)

      await rpc(organization.owner, 'octotek_org_member_set_status', {
        p_org: organization.id,
        p_user: leaver.id,
        p_status: status
      })

      expect(await count(leaver, 'octotek_orgs', organization.id), status).toBe(0)
      expect(await count(leaver, 'octotek_org_invites', organization.id), status).toBe(0)
      expect(await count(leaver, 'octotek_org_audit', organization.id), status).toBe(0)
      // Their own row stays visible so the console can say what happened; nobody else's does.
      const own = await as(leaver, (query) =>
        query<{ user_id: string; status: string }>(
          'select user_id, status from public.octotek_org_members where org_id = $1',
          [organization.id]
        )
      )
      expect(own).toEqual([{ user_id: leaver.id, status }])
      const list = await rpc(leaver, 'octotek_my_orgs')
      expect(list.map((org: { id: string }) => org.id)).toEqual([leaver.id])
      for (const name of ['octotek_org_get', 'octotek_org_roster', 'octotek_org_audit_list']) {
        expect(await outcome(rpc(leaver, name, { p_org: organization.id })), name).toBe(
          'org_not_found'
        )
      }
      expect(await rpc(leaver, 'octotek_org_get_by_slug', { p_slug: organization.slug })).toBeNull()
    }
  })
})

describe('people functions across organizations', () => {
  const fresh = () => ({ p_token_hash: tokenHash(), p_expires_at: inDays(14) })

  // What each function answers when a member of A aims it at organization B. Anything that takes an
  // organization says org_not_found, the same as for an organization that does not exist.
  const aimedAtB = (): Record<string, [Record<string, unknown>, string]> => {
    const p_org = b.organization.id
    return {
      octotek_my_orgs: [{}, 'ok'],
      octotek_org_get: [{ p_org }, 'org_not_found'],
      octotek_org_get_by_slug: [{ p_slug: b.organization.slug }, 'ok'],
      octotek_org_rename: [{ p_org, p_name: 'Taken over' }, 'org_not_found'],
      octotek_org_roster: [{ p_org }, 'org_not_found'],
      octotek_org_invite_create: [
        { p_org, p_email: 'intruder@example.test', p_role: 'owner', ...fresh() },
        'org_not_found'
      ],
      octotek_org_invite_resend: [{ p_org, p_invite: b.pending.id, ...fresh() }, 'org_not_found'],
      octotek_org_invite_revoke: [{ p_org, p_invite: b.pending.id }, 'org_not_found'],
      // The link secret alone is not enough: the signed-in email must be the invited one.
      octotek_org_invite_accept: [{ p_token_hash: b.pending.hash }, 'invite_email_mismatch'],
      octotek_org_member_set_role: [
        { p_org, p_user: b.member.id, p_role: 'guest' },
        'org_not_found'
      ],
      octotek_org_member_set_status: [
        { p_org, p_user: b.member.id, p_status: 'removed' },
        'org_not_found'
      ],
      octotek_org_leave: [{ p_org }, 'org_not_found'],
      octotek_org_transfer_primary: [{ p_org, p_user: a.organization.owner.id }, 'org_not_found'],
      octotek_org_support_get: [{ p_org }, 'org_not_found'],
      octotek_org_support_grant: [{ p_org, p_hours: 672, p_reason: 'let me in' }, 'org_not_found'],
      octotek_org_support_revoke: [{ p_org }, 'org_not_found'],
      octotek_org_audit_list: [{ p_org }, 'org_not_found'],
      octotek_org_group_list: [{ p_org }, 'org_not_found'],
      octotek_org_group_create: [{ p_org, p_name: 'Planted' }, 'org_not_found'],
      octotek_org_group_update: [{ p_org, p_group: b.group, p_name: 'Renamed' }, 'org_not_found'],
      octotek_org_group_delete: [{ p_org, p_group: b.group }, 'org_not_found'],
      octotek_org_group_members_add: [
        { p_org, p_group: b.group, p_users: [a.member.id] },
        'org_not_found'
      ],
      octotek_org_group_members_remove: [
        { p_org, p_group: b.group, p_users: [b.member.id] },
        'org_not_found'
      ]
    }
  }

  it('covers every people function the migration grants (coverage gate)', async () => {
    const granted = (await orgFunctions())
      .filter((fn) => fn.schema === 'public' && fn.authenticated)
      .map((fn) => fn.name)
      .sort()
    expect(granted).toEqual(Object.keys(aimedAtB()).sort())
  })

  it('refuses every call a member of A aims at B, for every role, and changes nothing', async () => {
    const before = await fingerprint(b.organization.id)
    const callers: Array<[string, Person]> = [
      ['owner', a.organization.owner],
      ['admin', a.admin],
      ['member', a.member],
      ['guest', a.guest],
      ['outsider', outsider]
    ]
    for (const [label, caller] of callers) {
      for (const [name, [args, expected]] of Object.entries(aimedAtB())) {
        expect(await outcome(rpc(caller, name, args)), `${label} calling ${name}`).toBe(expected)
      }
      const mine = await rpc(caller, 'octotek_my_orgs')
      expect(mine.map((org: { id: string }) => org.id)).not.toContain(b.organization.id)
      expect(
        await rpc(caller, 'octotek_org_get_by_slug', { p_slug: b.organization.slug })
      ).toBeNull()
    }
    expect(await fingerprint(b.organization.id)).toBe(before)
  })

  it('answers the same for an organization that exists and one that does not', async () => {
    const nowhere = '11111111-1111-4111-8111-111111111111'
    for (const [name, [args, expected]] of Object.entries(aimedAtB())) {
      if (!('p_org' in args)) continue
      expect(
        await outcome(rpc(a.organization.owner, name, { ...args, p_org: nowhere })),
        name
      ).toBe(expected)
    }
  })

  it("refuses B's invite ids and B's people when used with A's own organization", async () => {
    const before = await fingerprint(b.organization.id)
    const p_org = a.organization.id
    const owner = a.organization.owner
    const mixed: Array<[string, Record<string, unknown>, string]> = [
      [
        'octotek_org_invite_resend',
        { p_org, p_invite: b.pending.id, ...fresh() },
        'invite_not_found'
      ],
      ['octotek_org_invite_revoke', { p_org, p_invite: b.pending.id }, 'invite_not_found'],
      [
        'octotek_org_member_set_role',
        { p_org, p_user: b.member.id, p_role: 'admin' },
        'member_not_found'
      ],
      [
        'octotek_org_member_set_status',
        { p_org, p_user: b.member.id, p_status: 'removed' },
        'member_not_found'
      ],
      [
        'octotek_org_member_set_status',
        { p_org, p_user: b.member.id, p_status: 'active' },
        'member_not_found'
      ],
      ['octotek_org_transfer_primary', { p_org, p_user: b.member.id }, 'member_not_found'],
      [
        'octotek_org_group_update',
        { p_org, p_group: b.group, p_name: 'Renamed' },
        'group_not_found'
      ],
      ['octotek_org_group_delete', { p_org, p_group: b.group }, 'group_not_found'],
      [
        'octotek_org_group_members_add',
        { p_org, p_group: b.group, p_users: [a.member.id] },
        'group_not_found'
      ],
      [
        'octotek_org_group_members_remove',
        { p_org, p_group: b.group, p_users: [b.member.id] },
        'group_not_found'
      ],
      [
        'octotek_org_group_members_add',
        { p_org, p_group: a.group, p_users: [b.member.id] },
        'member_not_found'
      ]
    ]
    for (const [name, args, expected] of mixed) {
      expect(await outcome(rpc(owner, name, args)), name).toBe(expected)
    }
    expect(await fingerprint(b.organization.id)).toBe(before)
    // And B's member did not end up in A.
    const roster = await rpc(owner, 'octotek_org_roster', { p_org })
    expect(roster.members.map((m: { userId: string }) => m.userId)).not.toContain(b.member.id)
  })

  it('does not let a reused token hash reach into another organization', async () => {
    const before = await fingerprint(b.organization.id)
    expect(
      await outcome(
        rpc(a.organization.owner, 'octotek_org_invite_create', {
          p_org: a.organization.id,
          p_email: 'copy@example.test',
          p_role: 'member',
          p_token_hash: b.pending.hash,
          p_expires_at: inDays(14)
        })
      )
    ).toBe('invalid_request')
    expect(await fingerprint(b.organization.id)).toBe(before)
  })
})

describe('signed-out visitors', () => {
  it('can read no organization table', async () => {
    for (const table of tables) {
      expect(
        await outcome(as('anon', (query) => query(`select 1 from public.${table}`))),
        table
      ).toBe('pg:42501')
    }
  })

  it('can run no function the migration added, public or private', async () => {
    const functions = await orgFunctions()
    expect(functions.length).toBeGreaterThan(40)
    for (const fn of functions) {
      if (fn.signature.includes('trigger') || fn.name === 'audit_is_append_only') continue
      const call = `select ${fn.schema}.${fn.name}(${Array(fn.args).fill('null').join(', ')})`
      expect(await outcome(as('anon', (query) => query(call))), fn.signature).toBe('pg:42501')
    }
  })

  it('cannot use the staff functions or the private internals when signed in either', async () => {
    const functions = await orgFunctions()
    const closed = functions.filter(
      (fn) =>
        fn.name !== 'audit_is_append_only' &&
        (fn.name.startsWith('octotek_staff_') ||
          (fn.schema === 'octotek_private' &&
            !['my_org_ids', 'my_directory_org_ids', 'my_admin_org_ids'].includes(fn.name)))
    )
    expect(closed.length).toBeGreaterThan(30)
    for (const fn of closed) {
      const call = `select ${fn.schema}.${fn.name}(${Array(fn.args).fill('null').join(', ')})`
      expect(await outcome(as(a.organization.owner, (query) => query(call))), fn.signature).toBe(
        'pg:42501'
      )
    }
  })

  it('gets not_signed_in from a people function when the token names nobody', async () => {
    expect(
      await outcome(rpc('signed-in-without-id', 'octotek_org_get', { p_org: a.organization.id }))
    ).toBe('not_signed_in')
  })
})
