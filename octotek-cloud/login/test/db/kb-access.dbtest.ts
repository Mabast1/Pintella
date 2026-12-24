import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  as,
  auditActions,
  closePool,
  join,
  makeCompany,
  makePerson,
  outcome,
  rpc,
  sql,
  type Organization,
  type Person
} from './helpers'
import {
  MODEL,
  beginUpload,
  children,
  department,
  file,
  folder,
  process,
  search,
  share,
  unshare,
  vector,
  type Item,
  type Uploaded
} from './kb-helpers'

afterAll(closePool)

let organization: Organization
let org: string
let owner: Person
let admin: Person
let member: Person
let editor: Person
let guest: Person

beforeAll(async () => {
  organization = await makeCompany(30)
  org = organization.id
  owner = organization.owner
  admin = await join(organization, 'admin')
  member = await join(organization, 'member')
  editor = await join(organization, 'member')
  guest = await join(organization, 'guest')
})

const titles = async (who: Person, query: string, axis?: number) =>
  (await search(who, org, query, axis, 20)).map((hit) => hit.title).sort()

/** What a person can read straight from the passages table, past every function. */
const rawPassages = async (who: Person, item: string) =>
  (
    await as(who, (query) =>
      query('select 1 from public.octotek_kb_chunks where org_id = $1 and item_id = $2', [
        org,
        item
      ])
    )
  ).length

describe('who can see what', () => {
  let dept: Item
  let sub: Item
  let doc: Uploaded

  beforeAll(async () => {
    dept = await department(owner, org, 'Engineering')
    sub = await folder(owner, org, dept.id, 'Runbooks')
    doc = await file(owner, org, sub.id, 'pager.txt', [
      { content: 'The pager rotation changes every Tuesday', axis: 10 }
    ])
  })

  it('gives everyone but guests an open department, through folders down to passages', async () => {
    for (const who of [owner, admin, member, editor]) {
      expect(await children(who, org, null)).toContain('Engineering')
      expect(await titles(who, 'pager rotation', 10)).toEqual(['pager.txt'])
      expect(await rawPassages(who, doc.item.id)).toBe(1)
    }
    expect(await children(guest, org, null)).toEqual([])
    expect(await titles(guest, 'pager rotation', 10)).toEqual([])
    expect(await rawPassages(guest, doc.item.id)).toBe(0)
    expect(
      await outcome(rpc(guest, 'octotek_kb_item_get', { p_org: org, p_item: doc.item.id }))
    ).toBe('item_not_found')
  })

  it('shares one file with a guest without revealing the folders above it', async () => {
    await share(owner, org, doc.item.id, guest, 'viewer')
    const hits = await search(guest, org, 'pager rotation', 10)
    expect(hits.map((hit) => hit.title)).toEqual(['pager.txt'])
    expect(hits[0].path).toEqual([])
    const shared = await rpc(guest, 'octotek_kb_shared_with_me', { p_org: org })
    expect(shared.items.map((item: Item) => item.name)).toEqual(['pager.txt'])
    expect(await children(guest, org, null)).toEqual([])
    expect(await outcome(rpc(guest, 'octotek_kb_children', { p_org: org, p_parent: sub.id }))).toBe(
      'item_not_found'
    )
    // Members still see it through the folder, with the full path.
    expect((await search(member, org, 'pager rotation', 10))[0].path).toEqual([
      'Engineering',
      'Runbooks'
    ])
    await unshare(owner, org, doc.item.id, guest)
    expect(await titles(guest, 'pager rotation', 10)).toEqual([])
    expect(await rawPassages(guest, doc.item.id)).toBe(0)
  })

  it('holds each level to what it may do', async () => {
    const begin = (who: Person) =>
      outcome(beginUpload(who, org, { parent: sub.id }, `by-${who.id}.txt`))
    expect(await begin(member)).toBe('forbidden')
    expect(await begin(guest)).toBe('item_not_found')
    await share(owner, org, sub.id, editor, 'editor')
    expect(await begin(editor)).toBe('ok')
    expect(await outcome(folder(editor, org, sub.id, 'Drafts'))).toBe('ok')
    expect(await outcome(share(editor, org, sub.id, member, 'editor'))).toBe('forbidden')
    expect(
      await outcome(rpc(editor, 'octotek_kb_item_delete', { p_org: org, p_item: doc.item.id }))
    ).toBe('forbidden')
    expect(
      await outcome(rpc(editor, 'octotek_kb_access_get', { p_org: org, p_item: sub.id }))
    ).toBe('forbidden')
    expect(await outcome(department(member, org, 'Mine'))).toBe('forbidden')
    expect(await outcome(share(owner, org, sub.id, await makePerson('stranger'), 'viewer'))).toBe(
      'member_not_found'
    )
  })

  it('restricts a folder: people taken off lose it on their next search, admins included', async () => {
    const secret = await folder(owner, org, dept.id, 'Board')
    const minutes = await file(owner, org, secret.id, 'minutes.txt', [
      { content: 'Board minutes about the acquisition', axis: 20 }
    ])
    expect(await titles(member, 'acquisition', 20)).toEqual(['minutes.txt'])
    await rpc(owner, 'octotek_kb_access_restrict', { p_org: org, p_item: secret.id })
    // Restricting alone changes nothing: the list starts as a copy.
    expect(await titles(member, 'acquisition', 20)).toEqual(['minutes.txt'])
    await unshare(owner, org, secret.id, null)
    for (const who of [member, editor, admin, guest]) {
      expect(await titles(who, 'acquisition', 20)).toEqual([])
      expect(await titles(who, 'acquisition')).toEqual([])
      expect(await rawPassages(who, minutes.item.id)).toBe(0)
      if (who !== guest) {
        expect(await children(who, org, dept.id)).not.toContain('Board')
      }
      expect(
        await outcome(rpc(who, 'octotek_kb_file_get', { p_org: org, p_item: minutes.item.id }))
      ).toBe('item_not_found')
      expect(
        await outcome(
          rpc(who, 'octotek_kb_section_read', {
            p_org: org,
            p_item: minutes.item.id,
            p_chunk_index: 0
          })
        )
      ).toBe('item_not_found')
    }
    expect(await titles(owner, 'acquisition', 20)).toEqual(['minutes.txt'])
    // A file added later takes the restricted list too.
    const later = await file(owner, org, secret.id, 'offer.txt', [
      { content: 'The acquisition offer letter', axis: 20 }
    ])
    expect(await titles(member, 'acquisition', 20)).toEqual([])
    expect(await rawPassages(member, later.item.id)).toBe(0)

    // An admin can manage the folder, but only through a logged action, and still cannot read.
    const before = (await auditActions(org)).filter((action) => action === 'kb.oversight_viewed')
    const seen = await rpc(admin, 'octotek_kb_children', {
      p_org: org,
      p_parent: dept.id,
      p_oversight: true
    })
    expect(seen.items.map((item: Item) => item.name)).toContain('Board')
    await rpc(admin, 'octotek_kb_access_get', { p_org: org, p_item: secret.id })
    const after = (await auditActions(org)).filter((action) => action === 'kb.oversight_viewed')
    expect(after.length).toBe(before.length + 2)
    expect(await titles(admin, 'acquisition', 20)).toEqual([])
    expect(
      await outcome(
        rpc(member, 'octotek_kb_children', { p_org: org, p_parent: null, p_oversight: true })
      )
    ).toBe('forbidden')
    // The last Manager of a restricted folder cannot be removed.
    expect(await outcome(unshare(owner, org, secret.id, owner))).toBe('last_manager')

    await rpc(owner, 'octotek_kb_access_inherit', { p_org: org, p_item: secret.id })
    expect(await titles(member, 'acquisition', 20)).toEqual(['minutes.txt', 'offer.txt'])
  })

  it('moves a folder across an access boundary only for a Manager, and passages follow', async () => {
    const closed = await department(owner, org, 'Finance', false)
    const moving = await folder(owner, org, dept.id, 'Budgets')
    const budget = await file(owner, org, moving.id, 'budget.txt', [
      { content: 'Budget forecast for the fiscal year', axis: 30 }
    ])
    await share(owner, org, moving.id, editor, 'editor')
    await share(owner, org, closed.id, editor, 'editor')
    const move = (who: Person, dryRun = false) =>
      rpc(who, 'octotek_kb_item_move', {
        p_org: org,
        p_item: moving.id,
        p_new_parent: closed.id,
        p_dry_run: dryRun
      })
    expect(await outcome(move(editor))).toBe('forbidden')
    const preview = await move(owner, true)
    expect(preview.accessChanges).toBe(true)
    expect(await titles(member, 'budget forecast', 30)).toEqual(['budget.txt'])
    await move(owner)
    expect(await titles(member, 'budget forecast', 30)).toEqual([])
    expect(await rawPassages(member, budget.item.id)).toBe(0)
    // The folder's own share moved with it.
    expect(await titles(editor, 'budget forecast', 30)).toEqual(['budget.txt'])
    expect(
      await outcome(
        rpc(owner, 'octotek_kb_item_move', { p_org: org, p_item: closed.id, p_new_parent: dept.id })
      )
    ).toBe('invalid_request')
    const inner = await folder(owner, org, moving.id, 'Inner')
    expect(
      await outcome(
        rpc(owner, 'octotek_kb_item_move', {
          p_org: org,
          p_item: moving.id,
          p_new_parent: inner.id
        })
      )
    ).toBe('invalid_request')
  })

  it('takes everything away on the next query after someone leaves the organization', async () => {
    const leaver = await join(organization, 'member')
    await share(owner, org, doc.item.id, leaver, 'manager')
    expect(await titles(leaver, 'pager rotation', 10)).toEqual(['pager.txt'])
    await rpc(owner, 'octotek_org_member_set_status', {
      p_org: org,
      p_user: leaver.id,
      p_status: 'removed'
    })
    expect(await rawPassages(leaver, doc.item.id)).toBe(0)
    expect(await outcome(search(leaver, org, 'pager rotation', 10))).toBe('org_not_found')
    const items = await as(leaver, (query) => query('select 1 from public.octotek_kb_items'))
    expect(items).toEqual([])
  })
})

describe('trash, versions and limits', () => {
  let dept: Item

  beforeAll(async () => {
    dept = await department(owner, org, 'Legal')
  })

  it('takes trashed files out of search at once, brings them back, and deletes for good', async () => {
    const box = await folder(owner, org, dept.id, 'Contracts')
    const doc = await file(owner, org, box.id, 'lease.txt', [
      { content: 'The lease ends in March', axis: 40 }
    ])
    const usage = () => rpc(owner, 'octotek_kb_usage_get', { p_org: org })
    const before = await usage()
    await rpc(owner, 'octotek_kb_item_trash', { p_org: org, p_item: box.id })
    expect(await titles(member, 'lease', 40)).toEqual([])
    expect(await rawPassages(member, doc.item.id)).toBe(0)
    expect(
      await outcome(rpc(owner, 'octotek_kb_item_restore', { p_org: org, p_item: doc.item.id }))
    ).toBe('parent_trashed')
    await rpc(owner, 'octotek_kb_item_restore', { p_org: org, p_item: box.id })
    expect(await titles(member, 'lease', 40)).toEqual(['lease.txt'])

    // Delete forever works only from the Trash, and the Trash lists what was put there.
    expect(
      await outcome(rpc(owner, 'octotek_kb_item_delete', { p_org: org, p_item: box.id }))
    ).toBe('not_in_trash')
    const trashNames = async (who: Person) =>
      (await rpc(who, 'octotek_kb_trash_list', { p_org: org })).items.map((i: Item) => i.name)
    await rpc(owner, 'octotek_kb_item_trash', { p_org: org, p_item: doc.item.id })
    expect(await trashNames(owner)).toEqual(['lease.txt'])
    expect(await trashNames(guest)).toEqual([])
    expect((await children(owner, org, box.id)).map((i: Item) => i.name)).toEqual([])
    await rpc(owner, 'octotek_kb_item_restore', { p_org: org, p_item: doc.item.id })
    await rpc(owner, 'octotek_kb_item_trash', { p_org: org, p_item: box.id })
    expect(await trashNames(owner)).toEqual([box.name])
    await rpc(owner, 'octotek_kb_item_delete', { p_org: org, p_item: box.id })
    expect(await trashNames(owner)).toEqual([])
    expect(await titles(owner, 'lease', 40)).toEqual([])
    const queued = await sql(
      'select 1 from public.octotek_kb_blob_deletes where storage_key = $1',
      [doc.storageKey]
    )
    expect(queued).toHaveLength(1)
    const after = await usage()
    expect(after.documents).toBe(before.documents - 1)
    expect(after.storageBytes).toBe(before.storageBytes - 1000)
    expect(after.passages).toBe(before.passages - 1)
  })

  it('swaps in a new version in one step and never serves two versions', async () => {
    const doc = await file(owner, org, dept.id, 'policy.txt', [
      { content: 'Version one says thirty days notice', axis: 50 },
      { content: 'Version one appendix', axis: 51 }
    ])
    const next = await beginUpload(owner, org, { item: doc.item.id }, 'policy.txt')
    await rpc(owner, 'octotek_kb_upload_complete', { p_org: org, p_version: next.versionId })
    await rpc('service', 'octotek_kb_worker_claim', { p_version: next.versionId })
    await rpc('service', 'octotek_kb_worker_chunks_put', {
      p_version: next.versionId,
      p_model: MODEL,
      p_chunks: [{ index: 0, content: 'Version two says sixty days notice', embedding: vector(50) }]
    })
    // Half read: people still get version one, whole.
    expect((await search(member, org, 'days notice', 50)).map((hit) => hit.content)).toEqual([
      'Version one says thirty days notice'
    ])
    expect(await rawPassages(member, doc.item.id)).toBe(2)
    await rpc('service', 'octotek_kb_worker_finish', {
      p_version: next.versionId,
      p_chunk_count: 1,
      p_pages: 1,
      p_model: MODEL
    })
    expect((await search(member, org, 'days notice', 50)).map((hit) => hit.content)).toEqual([
      'Version two says sixty days notice'
    ])
    expect(await rawPassages(member, doc.item.id)).toBe(1)
    const versions = await sql<{ status: string }>(
      'select status from public.octotek_kb_versions where item_id = $1 order by version_no',
      [doc.item.id]
    )
    expect(versions.map((row) => row.status)).toEqual(['superseded', 'ready'])
  })

  it('gives a passage the access of its file as it is when stored, even mid-read', async () => {
    const closed = await department(owner, org, 'Payroll', false)
    const open = await folder(owner, org, dept.id, 'Inbox')
    const doc = await beginUpload(owner, org, { parent: open.id }, 'salaries.txt')
    await rpc(owner, 'octotek_kb_upload_complete', { p_org: org, p_version: doc.versionId })
    await rpc('service', 'octotek_kb_worker_claim', { p_version: doc.versionId })
    await rpc(owner, 'octotek_kb_item_move', {
      p_org: org,
      p_item: doc.item.id,
      p_new_parent: closed.id
    })
    await rpc('service', 'octotek_kb_worker_chunks_put', {
      p_version: doc.versionId,
      p_model: MODEL,
      p_chunks: [{ index: 0, content: 'Salaries by person', embedding: vector(60) }]
    })
    await rpc('service', 'octotek_kb_worker_finish', {
      p_version: doc.versionId,
      p_chunk_count: 1,
      p_pages: 1,
      p_model: MODEL
    })
    expect(await titles(member, 'salaries', 60)).toEqual([])
    expect(await titles(owner, 'salaries', 60)).toEqual(['salaries.txt'])
  })

  it('refuses files it cannot take, duplicates, and anything past the plan limits', async () => {
    const begin = (name: string, bytes = 1000, content?: string) =>
      outcome(beginUpload(owner, org, { parent: dept.id }, name, bytes, content))
    expect(await begin('virus.exe')).toBe('unsupported_type')
    expect(await begin('noextension')).toBe('unsupported_type')
    expect(await begin('../escape.txt')).toBe('invalid_request')
    expect(await begin('huge.pdf', 26214401)).toBe('file_too_large')
    expect(await begin('same.txt', 1000, 'same bytes')).toBe('ok')
    expect(await begin('same-again.txt', 1000, 'same bytes')).toBe('duplicate_file')
    expect(await begin('same.txt', 1000, 'other bytes')).toBe('name_taken')

    const [{ documents, storage_bytes: stored }] = await sql<{
      documents: number
      storage_bytes: string
    }>('select documents, storage_bytes from public.octotek_kb_usage where org_id = $1', [org])
    const limit = (overrides: Record<string, number>) =>
      sql('update public.octotek_orgs set limit_overrides = $2 where id = $1', [
        org,
        JSON.stringify(overrides)
      ])
    await limit({ documents })
    expect(await begin('one-too-many.txt')).toBe('document_limit')
    await limit({ storage_bytes: Number(stored) + 999 })
    expect(await begin('too-big.txt', 1000)).toBe('storage_limit')
    expect(await begin('fits.txt', 999)).toBe('ok')
    await limit({})
  })

  it('gives back the space of an upload that never arrived', async () => {
    const stuck = await beginUpload(owner, org, { parent: dept.id }, 'never-arrived.txt', 5000)
    const usage = async () =>
      (
        await sql<{ documents: number; storage_bytes: string }>(
          'select documents, storage_bytes from public.octotek_kb_usage where org_id = $1',
          [org]
        )
      )[0]
    const before = await usage()
    await sql(
      `update public.octotek_kb_versions set created_at = now() - interval '2 hours' where id = $1`,
      [stuck.versionId]
    )
    const swept = await rpc('service', 'octotek_kb_worker_sweep', {})
    expect(swept.blobDeletes).toContain(stuck.storageKey)
    const after = await usage()
    expect(after.documents).toBe(before.documents - 1)
    expect(Number(after.storage_bytes)).toBe(Number(before.storage_bytes) - 5000)
    expect(await children(owner, org, dept.id)).not.toContain('never-arrived.txt')
  })
})

describe('search completeness', () => {
  // The classic failure of filtered vector search: the nearest 50 passages all belong to
  // folders the asker cannot see, so they get nothing though visible matches exist.
  it('returns every visible match even when hundreds of closer hidden ones exist', async () => {
    const company = await makeCompany(10)
    const boss = company.owner
    const reader = await join(company, 'member')
    const hidden = await department(boss, company.id, 'Hidden', false)
    const visible = await department(boss, company.id, 'Visible')
    const big = await beginUpload(boss, company.id, { parent: hidden.id }, 'hidden.txt')
    await rpc(boss, 'octotek_kb_upload_complete', { p_org: company.id, p_version: big.versionId })
    await process(
      big.versionId,
      Array.from({ length: 180 }, (_, index) => ({ content: `Hidden note ${index}`, axis: 70 }))
    )
    for (let index = 0; index < 5; index += 1) {
      await file(boss, company.id, visible.id, `visible-${index}.txt`, [
        { content: `Visible answer ${index}`, axis: 71 }
      ])
    }
    const expected = [0, 1, 2, 3, 4].map((index) => `visible-${index}.txt`)
    const ask = async (indexOnly: boolean) =>
      as(reader, async (query) => {
        if (indexOnly) {
          await query('set local enable_seqscan = off')
          await query('set local enable_bitmapscan = off')
        }
        const rows = await query<{ result: { results: Array<{ title: string }> } }>(
          `select public.octotek_kb_search($1, 'zzzz nothing matches', $2, $3, 5) as result`,
          [company.id, vector(70, 0.01), MODEL]
        )
        return rows[0].result.results.map((hit) => hit.title).sort()
      })
    // Small organization: an exact scan.
    expect(await ask(false)).toEqual(expected)
    // Large organization: the index, which must keep scanning past the hidden passages.
    await sql('update public.octotek_kb_usage set chunks = 50000 where org_id = $1', [company.id])
    expect(await ask(true)).toEqual(expected)
    expect((await search(boss, company.id, 'zzzz', 70, 20)).length).toBe(20)
  })
})

describe('Personal space', () => {
  it('is a private library: works for its owner, cannot be shared, nobody else gets in', async () => {
    const person = await makePerson('solo')
    const other = await makePerson('other')
    const dept = await department(person, person.id, 'My notes')
    const doc = await file(person, person.id, dept.id, 'diary.txt', [
      { content: 'A private diary entry about gardening', axis: 80 }
    ])
    expect((await search(person, person.id, 'gardening', 80)).map((hit) => hit.title)).toEqual([
      'diary.txt'
    ])
    expect(await outcome(share(person, person.id, dept.id, null, 'viewer'))).toBe('personal_org')
    expect(await outcome(share(person, person.id, doc.item.id, other, 'viewer'))).toBe(
      'personal_org'
    )
    expect(await outcome(search(other, person.id, 'gardening', 80))).toBe('org_not_found')
    expect((await search(other, other.id, 'gardening', 80)).length).toBe(0)
    const usage = await rpc(person, 'octotek_kb_usage_get', { p_org: person.id })
    expect(usage).toMatchObject({ documents: 1, documentLimit: 500, storageLimitBytes: 1073741824 })
  })
})
