import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  as,
  closePool,
  join,
  kbFunctions,
  kbTables,
  makeCompany,
  makePerson,
  outcome,
  rpc,
  sql,
  type Organization,
  type Person
} from './helpers'
import {
  department,
  file,
  folder,
  importArgs,
  importBegin,
  search,
  share,
  type Item,
  type Uploaded
} from './kb-helpers'

afterAll(closePool)

type World = {
  organization: Organization
  admin: Person
  member: Person
  guest: Person
  dept: Item
  sub: Item
  doc: Uploaded
  importId: string
}

const PARTITION = /^octotek_kb_chunks_p\d+$/

// Two organizations, each with every role and rows in every knowledge table.
async function makeWorld(): Promise<World> {
  const organization = await makeCompany(20)
  const admin = await join(organization, 'admin')
  const member = await join(organization, 'member')
  const guest = await join(organization, 'guest')
  const owner = organization.owner
  const dept = await department(owner, organization.id, 'Operations')
  const sub = await folder(owner, organization.id, dept.id, 'Handbook')
  const doc = await file(owner, organization.id, sub.id, 'leave-policy.txt', [
    { content: `Annual leave at ${organization.slug} is twenty five days`, axis: 1 }
  ])
  await share(owner, organization.id, sub.id, guest, 'viewer')
  await search(member, organization.id, 'annual leave', 1)
  const gone = await file(owner, organization.id, sub.id, 'old.txt', [{ content: 'old', axis: 2 }])
  await rpc(owner, 'octotek_kb_item_trash', { p_org: organization.id, p_item: gone.item.id })
  await rpc(owner, 'octotek_kb_item_delete', { p_org: organization.id, p_item: gone.item.id })
  const begun = await importBegin(owner, organization.id, sub.id, [
    { path: 'Imported/notes.txt', bytes: 10 },
    { path: 'Imported/photo.png', bytes: 10 }
  ])
  return { organization, admin, member, guest, dept, sub, doc, importId: begun.importId }
}

let a: World
let b: World
let outsider: Person
let tables: string[]

beforeAll(async () => {
  a = await makeWorld()
  b = await makeWorld()
  outsider = await makePerson('outsider')
  await rpc(outsider, 'octotek_my_orgs')
  tables = (await kbTables()).filter((name) => !PARTITION.test(name))
})

async function fingerprint(orgId: string): Promise<string> {
  const parts: string[] = []
  for (const table of tables) {
    const [row] = await sql<{ digest: string }>(
      `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as digest
         from public.${table} t where t.org_id = $1`,
      [orgId]
    )
    parts.push(`${table}:${row.digest}`)
  }
  return parts.join(',')
}

const everyoneInA = (): Array<[string, Person]> => [
  ['owner', a.organization.owner],
  ['admin', a.admin],
  ['member', a.member],
  ['guest', a.guest],
  ['outsider', outsider]
]

describe('every knowledge table', () => {
  it('is keyed by organization and holds rows of both organizations (coverage gate)', async () => {
    for (const table of tables) {
      for (const world of [a, b]) {
        const [row] = await sql<{ n: number }>(
          `select count(*)::int as n from public.${table} where org_id = $1`,
          [world.organization.id]
        )
        expect(row.n, `${table} has no fixture rows`).toBeGreaterThan(0)
      }
    }
  })

  it('shows no member of organization A, in any role, a single row of organization B', async () => {
    for (const [label, viewer] of everyoneInA()) {
      for (const table of tables) {
        const seen = await outcome(
          as(viewer, async (query) => {
            const rows = await query<{ org: string }>(
              `select org_id::text as org from public.${table}`
            )
            if (rows.some((row) => row.org !== a.organization.id && row.org !== viewer.id)) {
              throw Object.assign(new Error('leak'), { code: 'LEAK' })
            }
          })
        )
        expect(['ok', 'pg:42501'], `${label} reading ${table}: ${seen}`).toContain(seen)
      }
    }
  })

  it('does show a member their own organization, so the check above is not vacuous', async () => {
    for (const table of ['octotek_kb_items', 'octotek_kb_chunks', 'octotek_kb_versions']) {
      const rows = await as(a.member, (query) =>
        query(`select org_id from public.${table} where org_id = $1`, [a.organization.id])
      )
      expect(rows.length, table).toBeGreaterThan(0)
    }
  })

  it('refuses direct insert, update, delete and truncate, partitions included', async () => {
    for (const who of [a.organization.owner, 'anon' as const]) {
      for (const table of await kbTables()) {
        for (const statement of [
          `insert into public.${table} default values`,
          `update public.${table} set org_id = org_id`,
          `delete from public.${table}`,
          `truncate public.${table}`
        ]) {
          expect(await outcome(as(who, (query) => query(statement))), statement).toBe('pg:42501')
        }
      }
    }
  })

  it('never shows people where files are stored, embeddings or the delete queue', async () => {
    for (const statement of [
      'select storage_key from public.octotek_kb_versions',
      'select * from public.octotek_kb_versions',
      'select embedding from public.octotek_kb_chunks',
      'select 1 from public.octotek_kb_blob_deletes',
      'select 1 from public.octotek_kb_chunks_p00'
    ]) {
      expect(await outcome(as(a.organization.owner, (query) => query(statement))), statement).toBe(
        'pg:42501'
      )
    }
  })
})

describe('knowledge functions across organizations', () => {
  const aimedAtB = (): Record<string, Record<string, unknown>> => {
    const p_org = b.organization.id
    const p_item = b.doc.item.id
    const user = { p_principal_type: 'user', p_principal_id: a.member.id }
    return {
      octotek_kb_children: { p_org, p_parent: b.dept.id },
      octotek_kb_shared_with_me: { p_org },
      octotek_kb_trash_list: { p_org },
      octotek_kb_item_get: { p_org, p_item },
      octotek_kb_usage_get: { p_org },
      octotek_kb_folder_create: { p_org, p_parent: b.sub.id, p_name: 'Planted' },
      octotek_kb_item_rename: { p_org, p_item, p_name: 'taken.txt' },
      octotek_kb_item_move: { p_org, p_item, p_new_parent: b.dept.id },
      octotek_kb_item_trash: { p_org, p_item },
      octotek_kb_item_restore: { p_org, p_item },
      octotek_kb_item_delete: { p_org, p_item },
      octotek_kb_access_get: { p_org, p_item },
      octotek_kb_access_share: { p_org, p_item, ...user, p_level: 'manager' },
      octotek_kb_access_unshare: { p_org, p_item: b.sub.id, ...user },
      octotek_kb_access_restrict: { p_org, p_item },
      octotek_kb_access_inherit: { p_org, p_item: b.sub.id },
      octotek_kb_upload_begin: {
        p_org,
        p_parent: b.sub.id,
        p_item: null,
        p_name: 'planted.txt',
        p_bytes: 10,
        p_mime: 'text/plain',
        p_sha256: 'a'.repeat(64)
      },
      octotek_kb_upload_complete: { p_org, p_version: b.doc.versionId },
      octotek_kb_upload_get: { p_org, p_version: b.doc.versionId },
      octotek_kb_upload_abort: { p_org, p_version: b.doc.versionId },
      octotek_kb_file_get: { p_org, p_item },
      octotek_kb_search: { p_org, p_query: 'annual leave' },
      octotek_kb_section_read: { p_org, p_item, p_chunk_index: 0 },
      octotek_kb_import_plan: importArgs(p_org, b.sub.id, [{ path: 'planted.txt', bytes: 10 }]),
      octotek_kb_import_begin: importArgs(p_org, b.sub.id, [{ path: 'planted.txt', bytes: 10 }]),
      octotek_kb_import_get: { p_org, p_import: b.importId },
      octotek_kb_import_list: { p_org },
      octotek_kb_import_finish: { p_org, p_import: b.importId, p_canceled: true },
      octotek_kb_outside_get: { p_org },
      octotek_kb_outside_ask: { p_org },
      octotek_kb_outside_update: { p_org, p_on: true, p_local: true },
      octotek_kb_outside_disconnect: { p_org, p_connection: b.importId },
      octotek_kb_outside_unblock: { p_org, p_user: b.importId }
    }
  }

  it('covers every people function the migration grants (coverage gate)', async () => {
    const granted = (await kbFunctions())
      .filter((fn) => fn.schema === 'public' && fn.authenticated)
      .map((fn) => fn.name)
      // These two name a sign-in, not an organization: see kb-outside.dbtest.ts.
      .filter((name) => !/_outside_(sign_in|approve)$/.test(name))
      .sort()
    expect(granted).toEqual(Object.keys(aimedAtB()).sort())
  })

  it('answers org_not_found to every call a member of A aims at B, and changes nothing', async () => {
    const before = await fingerprint(b.organization.id)
    for (const [label, caller] of everyoneInA()) {
      for (const [name, args] of Object.entries(aimedAtB())) {
        expect(await outcome(rpc(caller, name, args)), `${label} calling ${name}`).toBe(
          'org_not_found'
        )
      }
    }
    expect(await fingerprint(b.organization.id)).toBe(before)
  })

  it("refuses B's folders, files and versions when used with A's own organization", async () => {
    const before = await fingerprint(b.organization.id)
    const p_org = a.organization.id
    for (const [name, args] of Object.entries(aimedAtB())) {
      if (name === 'octotek_kb_search' || !Object.keys(args).some((key) => key !== 'p_org')) {
        continue
      }
      const result = await outcome(rpc(a.organization.owner, name, { ...args, p_org }))
      expect(
        [
          'item_not_found',
          'version_not_found',
          'import_not_found',
          'connection_not_found',
          'member_not_found',
          'outside_off'
        ],
        `${name}: ${result}`
      ).toContain(result)
    }
    // Moving A's own file into B's folder is refused too.
    expect(
      await outcome(
        rpc(a.organization.owner, 'octotek_kb_item_move', {
          p_org,
          p_item: a.doc.item.id,
          p_new_parent: b.sub.id
        })
      )
    ).toBe('item_not_found')
    expect(await fingerprint(b.organization.id)).toBe(before)
  })

  it('never returns a passage of B from a search in A, whatever the question', async () => {
    for (const [, caller] of everyoneInA().slice(0, 4)) {
      const hits = await search(caller, a.organization.id, b.organization.slug, 1, 20)
      expect(JSON.stringify(hits)).not.toContain(b.organization.slug)
    }
  })

  it('keeps the service functions and the private internals closed to people', async () => {
    const closed = (await kbFunctions()).filter(
      (fn) =>
        fn.name.startsWith('octotek_kb_worker_') ||
        (fn.schema === 'octotek_kb_private' && fn.name !== 'my_list_ids')
    )
    expect(closed.length).toBeGreaterThan(20)
    for (const who of [a.organization.owner, 'anon' as const]) {
      for (const fn of closed) {
        if (fn.signature.includes('trigger') || fn.name === 'queue_blob_delete') continue
        const call = `select ${fn.schema}.${fn.name}(${Array(fn.args).fill('null').join(', ')})`
        expect(await outcome(as(who, (query) => query(call))), fn.signature).toBe('pg:42501')
      }
    }
  })

  it('gives signed-out visitors no table and no function', async () => {
    for (const table of tables) {
      expect(await outcome(as('anon', (query) => query(`select 1 from public.${table}`)))).toBe(
        'pg:42501'
      )
    }
    for (const fn of (await kbFunctions()).filter((entry) => entry.schema === 'public')) {
      const call = `select public.${fn.name}(${Array(fn.args).fill('null').join(', ')})`
      expect(await outcome(as('anon', (query) => query(call))), fn.signature).toBe('pg:42501')
    }
  })

  it('does not let the service functions read on anyone’s behalf', async () => {
    for (const name of ['octotek_kb_search', 'octotek_kb_children', 'octotek_kb_file_get']) {
      const call = `select public.${name}('${b.organization.id}'::uuid, null)`
      expect(await outcome(as('service', (query) => query(call))), name).toBe('pg:42501')
    }
  })
})
