import { afterAll, describe, expect, it } from 'vitest'
import { closePool, kbFunctions, kbTables, sql } from './helpers'

afterAll(closePool)

const PARTITION = /^octotek_kb_chunks_p\d+$/

// The same gates the organization tables are held to, read from the catalog.
describe('knowledge catalog gates', () => {
  it('has the knowledge tables, with the passages split into 16 partitions', async () => {
    const tables = await kbTables()
    expect(tables.filter((name) => !PARTITION.test(name))).toEqual([
      'octotek_kb_access_grants',
      'octotek_kb_access_lists',
      'octotek_kb_blob_deletes',
      'octotek_kb_chunks',
      'octotek_kb_import_entries',
      'octotek_kb_imports',
      'octotek_kb_items',
      'octotek_kb_retrievals',
      'octotek_kb_usage',
      'octotek_kb_versions'
    ])
    expect(tables.filter((name) => PARTITION.test(name))).toHaveLength(16)
  })

  it('lets people and the service only read, and nobody touch a partition directly', async () => {
    const grants = await sql<{ table_name: string; grantee: string; privilege: string }>(
      `select table_name, grantee, privilege_type as privilege from (
         select table_name, grantee, privilege_type from information_schema.table_privileges
          where table_schema = 'public'
         union
         select table_name, grantee, privilege_type from information_schema.column_privileges
          where table_schema = 'public'
       ) g
       where table_name = any ($1) and grantee <> 'octotek_test_owner'`,
      [await kbTables()]
    )
    expect(grants.length).toBeGreaterThan(0)
    for (const grant of grants) {
      expect(['authenticated', 'service_role'], JSON.stringify(grant)).toContain(grant.grantee)
      expect(grant.privilege, JSON.stringify(grant)).toBe('SELECT')
      expect(grant.table_name, JSON.stringify(grant)).not.toMatch(PARTITION)
    }
  })

  it('keeps storage keys, embeddings and the delete queue away from people', async () => {
    const readable = await sql<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.column_privileges
        where table_schema = 'public' and grantee = 'authenticated'
          and table_name like 'octotek\\_kb\\_%'`
    )
    const has = (table: string, column: string) =>
      readable.some((row) => row.table_name === table && row.column_name === column)
    expect(has('octotek_kb_versions', 'status')).toBe(true)
    expect(has('octotek_kb_versions', 'storage_key')).toBe(false)
    expect(has('octotek_kb_chunks', 'content')).toBe(true)
    expect(has('octotek_kb_chunks', 'embedding')).toBe(false)
    expect(readable.filter((row) => row.table_name === 'octotek_kb_blob_deletes')).toEqual([])
  })

  it('has only read policies, all for signed-in people', async () => {
    const policies = await sql<{ table: string; command: string; roles: string }>(
      `select tablename as table, cmd as command, roles::text as roles
         from pg_policies where schemaname = 'public' and tablename like 'octotek\\_kb\\_%'`
    )
    expect(policies.map((policy) => policy.table).sort()).toEqual([
      'octotek_kb_access_grants',
      'octotek_kb_access_lists',
      'octotek_kb_chunks',
      'octotek_kb_import_entries',
      'octotek_kb_imports',
      'octotek_kb_items',
      'octotek_kb_retrievals',
      'octotek_kb_usage',
      'octotek_kb_versions'
    ])
    for (const policy of policies) {
      expect(policy, JSON.stringify(policy)).toMatchObject({
        command: 'SELECT',
        roles: '{authenticated}'
      })
    }
  })

  it('makes every function fix its search_path, and every public one security definer', async () => {
    const functions = await kbFunctions()
    expect(functions.filter((fn) => fn.schema === 'public')).toHaveLength(49)
    for (const fn of functions) {
      expect(fn.config ?? [], fn.signature).toContain('search_path=""')
      if (fn.schema === 'public') {
        expect(fn.definer, fn.signature).toBe(true)
      }
    }
  })

  it('grants people functions to people, service functions to the service, nothing to anyone else', async () => {
    for (const fn of (await kbFunctions()).filter((entry) => entry.schema === 'public')) {
      expect(fn.everyone, `${fn.signature} is executable by PUBLIC`).toBe(false)
      expect(fn.anon, `${fn.signature} is executable by anon`).toBe(false)
      const serviceOnly = fn.name.startsWith('octotek_kb_worker_')
      expect(fn.authenticated, `${fn.signature} authenticated`).toBe(!serviceOnly)
      expect(fn.service, `${fn.signature} service_role`).toBe(serviceOnly)
    }
  })

  it('keeps the private schema private: only the policy helper is callable', async () => {
    const functions = (await kbFunctions()).filter((fn) => fn.schema === 'octotek_kb_private')
    expect(functions.length).toBeGreaterThan(15)
    for (const fn of functions) {
      expect(fn.everyone, `${fn.signature} is executable by PUBLIC`).toBe(false)
      expect(fn.anon, `${fn.signature} anon`).toBe(false)
      expect(fn.service, `${fn.signature} service_role`).toBe(false)
      expect(fn.authenticated, `${fn.signature} authenticated`).toBe(fn.name === 'my_list_ids')
    }
    const [usage] = await sql(
      `select has_schema_privilege('anon', 'octotek_kb_private', 'usage') as anon,
              has_schema_privilege('authenticated', 'octotek_kb_private', 'usage') as authenticated,
              has_schema_privilege('service_role', 'octotek_kb_private', 'usage') as service,
              has_schema_privilege('authenticated', 'octotek_kb_private', 'create') as auth_create`
    )
    expect(usage).toEqual({ anon: false, authenticated: true, service: false, auth_create: false })
  })

  it('has one upload function, so the Data API never has two to choose from', async () => {
    const rows = await sql<{ args: number }>(
      `select p.pronargs::int as args from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'octotek_kb_upload_begin'`
    )
    expect(rows).toEqual([{ args: 8 }])
  })

  it('still has the organization grants after the knowledge migration ran twice', async () => {
    const [row] = await sql<{ ok: boolean }>(
      `select has_function_privilege('authenticated', 'octotek_private.my_org_ids()', 'execute')
          and has_function_privilege('authenticated', 'public.octotek_my_orgs()', 'execute') as ok`
    )
    expect(row.ok).toBe(true)
  })
})
