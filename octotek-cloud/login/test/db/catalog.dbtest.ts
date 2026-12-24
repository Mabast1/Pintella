import { afterAll, describe, expect, it } from 'vitest'
import { closePool, orgFunctions, orgTables, sql } from './helpers'

afterAll(closePool)

const POLICY_HELPERS = ['my_admin_org_ids', 'my_directory_org_ids', 'my_org_ids']

// These read the catalog, not a list kept by hand, so a table or function added later is held
// to the same rules without anyone remembering to add it here.
describe('catalog gates', () => {
  it('has row level security on every table in public', async () => {
    const open = await sql<{ name: string }>(
      `select c.relname as name from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity`
    )
    expect(open.map((row) => row.name)).toEqual([])
  })

  it('gives signed-out visitors nothing on any organization table, and nobody a way to write', async () => {
    const tables = await orgTables()
    expect(tables).toEqual([
      'octotek_org_audit',
      'octotek_org_domains',
      'octotek_org_group_members',
      'octotek_org_groups',
      'octotek_org_invites',
      'octotek_org_members',
      'octotek_org_support_grants',
      'octotek_orgs',
      'octotek_plans'
    ])
    const grants = await sql<{ table_name: string; grantee: string; privilege: string }>(
      `select table_name, grantee, privilege_type as privilege from (
         select table_name, grantee, privilege_type from information_schema.table_privileges
          where table_schema = 'public'
         union
         select table_name, grantee, privilege_type from information_schema.column_privileges
          where table_schema = 'public'
       ) g
       where table_name = any ($1) and grantee <> 'octotek_test_owner'`,
      [tables]
    )
    expect(grants.length).toBeGreaterThan(0)
    for (const grant of grants) {
      expect(['authenticated', 'service_role'], JSON.stringify(grant)).toContain(grant.grantee)
      expect(grant.privilege, JSON.stringify(grant)).toBe('SELECT')
    }
    const sequences = await sql(
      `select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'S' and c.relname like 'octotek_org%'
          and (has_sequence_privilege('anon', c.oid, 'usage')
            or has_sequence_privilege('authenticated', c.oid, 'usage')
            or has_sequence_privilege('authenticated', c.oid, 'update'))`
    )
    expect(sequences).toEqual([])
  })

  it('has only read policies, all for signed-in people', async () => {
    const policies = await sql<{ table: string; command: string; roles: string }>(
      `select tablename as table, cmd as command, roles::text as roles
         from pg_policies where schemaname = 'public' and tablename = any ($1)`,
      [await orgTables()]
    )
    expect(policies.length).toBe(8)
    for (const policy of policies) {
      expect(policy, JSON.stringify(policy)).toMatchObject({
        command: 'SELECT',
        roles: '{authenticated}'
      })
    }
  })

  it('makes every function security definer with a fixed, empty search_path', async () => {
    const functions = await orgFunctions()
    expect(functions.filter((fn) => fn.schema === 'public')).toHaveLength(34)
    for (const fn of functions) {
      expect(fn.config ?? [], fn.signature).toContain('search_path=""')
      // The trigger function and the pure helpers need no elevated rights.
      if (fn.schema === 'public') {
        expect(fn.definer, fn.signature).toBe(true)
      }
    }
  })

  it('grants every public function to exactly one role, and never to anon or everyone', async () => {
    for (const fn of (await orgFunctions()).filter((entry) => entry.schema === 'public')) {
      expect(fn.name, fn.signature).toMatch(/^octotek_/)
      expect(fn.everyone, `${fn.signature} is executable by PUBLIC`).toBe(false)
      expect(fn.anon, `${fn.signature} is executable by anon`).toBe(false)
      const staffOnly = fn.name.startsWith('octotek_staff_')
      expect(fn.authenticated, `${fn.signature} authenticated`).toBe(!staffOnly)
      expect(fn.service, `${fn.signature} service_role`).toBe(staffOnly)
    }
  })

  it('keeps the private schema private: only the three policy helpers are callable', async () => {
    const functions = (await orgFunctions()).filter((fn) => fn.schema === 'octotek_private')
    expect(functions.length).toBeGreaterThan(30)
    for (const fn of functions) {
      expect(fn.everyone, `${fn.signature} is executable by PUBLIC`).toBe(false)
      expect(fn.anon, `${fn.signature} anon`).toBe(false)
      expect(fn.service, `${fn.signature} service_role`).toBe(false)
      expect(fn.authenticated, `${fn.signature} authenticated`).toBe(
        POLICY_HELPERS.includes(fn.name)
      )
    }
    const [usage] = await sql<{
      anon: boolean
      authenticated: boolean
      service: boolean
      anon_create: boolean
      auth_create: boolean
    }>(
      `select has_schema_privilege('anon', 'octotek_private', 'usage') as anon,
              has_schema_privilege('authenticated', 'octotek_private', 'usage') as authenticated,
              has_schema_privilege('service_role', 'octotek_private', 'usage') as service,
              has_schema_privilege('anon', 'octotek_private', 'create') as anon_create,
              has_schema_privilege('authenticated', 'octotek_private', 'create') as auth_create`
    )
    expect(usage).toEqual({
      anon: false,
      authenticated: true,
      service: false,
      anon_create: false,
      auth_create: false
    })
  })

  it('indexes every column a policy filters on, leading with the organization', async () => {
    const indexed = async (table: string, column: string) =>
      sql(
        `select 1 from pg_index i
           join pg_class c on c.oid = i.indrelid
           join pg_namespace n on n.oid = c.relnamespace
           join pg_attribute a on a.attrelid = c.oid and a.attnum = i.indkey[0]
          where n.nspname = 'public' and c.relname = $1 and a.attname = $2`,
        [table, column]
      )
    const needed: Array<[string, string]> = [
      ['octotek_orgs', 'id'],
      ['octotek_org_members', 'org_id'],
      ['octotek_org_members', 'user_id'],
      ['octotek_org_invites', 'org_id'],
      ['octotek_org_support_grants', 'org_id'],
      ['octotek_org_audit', 'org_id'],
      ['octotek_org_domains', 'org_id'],
      ['octotek_org_groups', 'org_id'],
      ['octotek_org_group_members', 'org_id']
    ]
    for (const [table, column] of needed) {
      expect((await indexed(table, column)).length, `${table}.${column}`).toBeGreaterThan(0)
    }
  })

  it('seeds the two plans', async () => {
    const plans = await sql('select key, kind, limits from public.octotek_plans order by sort')
    expect(plans).toEqual([
      {
        key: 'individual',
        kind: 'individual',
        limits: { seats: 1, storage_bytes: 1073741824, documents: 500 }
      },
      { key: 'team', kind: 'team', limits: { storage_bytes: 107374182400, documents: 50000 } }
    ])
  })
})
