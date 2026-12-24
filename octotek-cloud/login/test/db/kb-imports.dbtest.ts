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
  beginUpload,
  children,
  department,
  file,
  folder,
  importArgs,
  importBegin,
  importPlan,
  process,
  search,
  share,
  type ImportEntry,
  type Item,
  type PlannedFile
} from './kb-helpers'

afterAll(closePool)

let organization: Organization
let org: string
let owner: Person
let admin: Person
let member: Person
let editor: Person
let viewer: Person
let guest: Person
let dept: Item

beforeAll(async () => {
  organization = await makeCompany(30)
  org = organization.id
  owner = organization.owner
  admin = await join(organization, 'admin')
  member = await join(organization, 'member')
  editor = await join(organization, 'member')
  viewer = await join(organization, 'member')
  guest = await join(organization, 'guest')
  dept = await department(owner, org, 'Imports', false)
  await share(owner, org, dept.id, editor, 'editor')
  await share(owner, org, dept.id, viewer, 'viewer')
})

const outcomes = (files: PlannedFile[]) =>
  Object.fromEntries(files.map((entry) => [entry.path, entry.reason ?? entry.action]))

const get = (who: Person, importId: string, inOrg = org) =>
  rpc(who, 'octotek_kb_import_get', { p_org: inOrg, p_import: importId })

/** Uploads one planned file of an import and has the service read it. */
async function send(who: Person, importId: string, planned: PlannedFile, inOrg = org) {
  const uploaded = await beginUpload(
    who,
    inOrg,
    { parent: planned.parentId as string },
    planned.name as string,
    1000,
    undefined,
    importId
  )
  await rpc(who, 'octotek_kb_upload_complete', { p_org: inOrg, p_version: uploaded.versionId })
  return uploaded
}

describe('planning an import', () => {
  it('judges every entry by the rules, in order, and writes nothing', async () => {
    const target = await folder(owner, org, dept.id, 'Rules')
    await folder(owner, org, target.id, 'Existing')
    const existing = (await children(owner, org, target.id)).length
    await file(owner, org, target.id, 'already.txt', [{ content: 'already here', axis: 60 }])
    const entries: ImportEntry[] = [
      { path: 'handbook.pdf', bytes: 2000 },
      { path: 'Policies/leave.docx', bytes: 3000 },
      { path: 'policies/Travel.md', bytes: 100 },
      { path: 'EXISTING/merged.txt', bytes: 10 },
      { path: 'Policies\\windows.txt', bytes: 10 },
      { path: './Policies//  spaced   name.txt ', bytes: 10 },
      { path: 'already.txt', bytes: 10 },
      { path: 'ALREADY.TXT', bytes: 10 },
      { path: 'Policies/LEAVE.docx', bytes: 10 },
      { path: 'photo.png', bytes: 10 },
      { path: 'no-extension', bytes: 10 },
      { path: 'empty.txt', bytes: 0 },
      { path: 'huge.pdf', bytes: 26214401 },
      { path: 'just-fits.pdf', bytes: 26214400 },
      { path: 'bad\u202ename.txt', bytes: 10 },
      { path: '../escape.txt', bytes: 10 },
      { path: `${'x'.repeat(201)}.txt`, bytes: 10 },
      { path: '__MACOSX/handbook.pdf', bytes: 10 },
      { path: 'Policies/.DS_Store', bytes: 10 },
      { path: 'Thumbs.db', bytes: 10 },
      { path: 'desktop.ini', bytes: 10 },
      { path: '~$handbook.docx', bytes: 10 },
      { path: '.git/config.txt', bytes: 10 },
      { path: 'Policies/', bytes: 0 },
      { path: 'a/b/c/d/e/f/g/h/deep.txt', bytes: 10 },
      { path: 'a/b/c/d/e/f/g/h/i/too-deep.txt', bytes: 10 },
      { path: 'handbook.pdf/inside.txt', bytes: 10 },
      { path: 'already.txt/inside.txt', bytes: 10 }
    ]
    const plan = await importPlan(owner, org, target.id, entries)
    expect(outcomes(plan.files)).toEqual({
      'handbook.pdf': 'upload',
      'Policies/leave.docx': 'upload',
      'policies/Travel.md': 'upload',
      'EXISTING/merged.txt': 'upload',
      'Policies\\windows.txt': 'upload',
      './Policies//  spaced   name.txt ': 'upload',
      'already.txt': 'duplicate',
      'ALREADY.TXT': 'duplicate',
      'Policies/LEAVE.docx': 'duplicate',
      'photo.png': 'unsupported_type',
      'no-extension': 'unsupported_type',
      'empty.txt': 'empty_file',
      'huge.pdf': 'too_large',
      'just-fits.pdf': 'upload',
      'bad\u202ename.txt': 'name_invalid',
      '../escape.txt': 'name_invalid',
      [`${'x'.repeat(201)}.txt`]: 'name_invalid',
      '__MACOSX/handbook.pdf': 'ignored',
      'Policies/.DS_Store': 'ignored',
      'Thumbs.db': 'ignored',
      'desktop.ini': 'ignored',
      '~$handbook.docx': 'ignored',
      '.git/config.txt': 'ignored',
      'Policies/': 'ignored',
      'a/b/c/d/e/f/g/h/deep.txt': 'upload',
      'a/b/c/d/e/f/g/h/i/too-deep.txt': 'too_deep',
      'handbook.pdf/inside.txt': 'duplicate',
      'already.txt/inside.txt': 'name_taken'
    })
    // Folders that exist are merged into, whatever the case; only missing ones are listed.
    expect(plan.foldersToCreate).toEqual([
      'Policies',
      'a',
      'a/b',
      'a/b/c',
      'a/b/c/d',
      'a/b/c/d/e',
      'a/b/c/d/e/f',
      'a/b/c/d/e/f/g',
      'a/b/c/d/e/f/g/h'
    ])
    expect(plan.totals).toEqual({
      foldersToCreate: 9,
      filesToUpload: 8,
      filesToReplace: 0,
      filesSkipped: 20,
      bytesToUpload: 2000 + 3000 + 100 + 10 + 10 + 10 + 26214400 + 10
    })
    expect(plan.widerThanStarter).toBe(false)
    expect(plan.audience?.map((entry) => entry.email).sort()).toEqual(
      [owner.email, editor.email, viewer.email].sort()
    )
    // Nothing was written.
    expect((await children(owner, org, target.id)).length).toBe(existing + 1)
    expect(
      await sql('select 1 from public.octotek_kb_imports where target_item_id = $1', [target.id])
    ).toEqual([])
  })

  it('refuses bad calls, and more than 2,000 entries', async () => {
    const one = [{ path: 'a.txt', bytes: 1 }]
    const call = (args: Record<string, unknown>) =>
      outcome(rpc(owner, 'octotek_kb_import_plan', { ...importArgs(org, dept.id, one), ...args }))
    expect(await call({})).toBe('ok')
    expect(await call({ p_target: null })).toBe('invalid_request')
    expect(await call({ p_source_kind: 'tar' })).toBe('invalid_request')
    expect(await call({ p_source_name: '' })).toBe('invalid_request')
    expect(await call({ p_source_name: 'n'.repeat(201) })).toBe('invalid_request')
    expect(await call({ p_entries: [] })).toBe('invalid_request')
    expect(await call({ p_entries: { path: 'a.txt', bytes: 1 } })).toBe('invalid_request')
    expect(await call({ p_entries: [{ path: 'a.txt' }] })).toBe('invalid_request')
    expect(await call({ p_entries: [{ path: 7, bytes: 1 }] })).toBe('invalid_request')
    expect(await call({ p_entries: [{ path: 'a.txt', bytes: 1.5 }] })).toBe('invalid_request')
    expect(await call({ p_entries: ['a.txt'] })).toBe('invalid_request')
    const many = (count: number) =>
      Array.from({ length: count }, (_, n) => ({ path: `Batch ${n % 40}/file-${n}.txt`, bytes: 5 }))
    expect(await call({ p_entries: many(2001) })).toBe('too_many_entries')
    const started = Date.now()
    const plan = await importPlan(owner, org, dept.id, many(2000))
    expect(plan.totals).toMatchObject({ filesToUpload: 2000, foldersToCreate: 40 })
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('needs Editor on the target: a viewer cannot import, and others do not learn it exists', async () => {
    const entries = [{ path: 'notes.txt', bytes: 10 }]
    for (const name of ['octotek_kb_import_plan', 'octotek_kb_import_begin']) {
      const call = (who: Person, target: string) =>
        outcome(rpc(who, name, importArgs(org, target, entries)))
      expect(await call(viewer, dept.id), name).toBe('forbidden')
      expect(await call(member, dept.id), name).toBe('item_not_found')
      expect(await call(guest, dept.id), name).toBe('item_not_found')
      // Owners and admins manage folders, but do not add files to one they are not on.
      expect(await call(admin, dept.id), name).toBe('item_not_found')
      const doc = await file(owner, org, dept.id, `target-${name}.txt`, [
        { content: 'a file is not a folder', axis: 61 }
      ])
      expect(await call(owner, doc.item.id), name).toBe('not_a_folder')
      const gone = await folder(owner, org, dept.id, `Gone ${name}`)
      await rpc(owner, 'octotek_kb_item_trash', { p_org: org, p_item: gone.id })
      expect(await call(owner, gone.id), name).toBe('item_not_found')
    }
    expect(await sql('select 1 from public.octotek_kb_imports where org_id = $1', [org])).toEqual(
      []
    )
  })

  it('skips files for a folder the importer cannot add to, and does not show guests the audience', async () => {
    const target = await folder(owner, org, dept.id, 'Mixed')
    const locked = await folder(owner, org, target.id, 'Locked')
    await rpc(owner, 'octotek_kb_access_restrict', { p_org: org, p_item: locked.id })
    await rpc(owner, 'octotek_kb_access_unshare', {
      p_org: org,
      p_item: locked.id,
      p_principal_type: 'user',
      p_principal_id: editor.id
    })
    const plan = await importPlan(editor, org, target.id, [
      { path: 'Locked/a.txt', bytes: 10 },
      { path: 'Open/b.txt', bytes: 10 }
    ])
    expect(outcomes(plan.files)).toEqual({ 'Locked/a.txt': 'forbidden', 'Open/b.txt': 'upload' })
    await share(owner, org, target.id, guest, 'editor')
    const asGuest = await importPlan(guest, org, target.id, [{ path: 'b.txt', bytes: 10 }])
    expect(asGuest.audience).toBeNull()
    expect(outcomes(asGuest.files)).toEqual({ 'b.txt': 'upload' })
  })

  it('stops at the document and storage limits of the plan', async () => {
    const solo = await makePerson('solo')
    await rpc(solo, 'octotek_my_orgs')
    const library = await department(solo, solo.id, 'Library')
    await sql('update public.octotek_kb_usage set documents = 498 where org_id = $1', [solo.id])
    const plan = await importPlan(solo, solo.id, library.id, [
      { path: 'one.txt', bytes: 10 },
      { path: 'two.txt', bytes: 10 },
      { path: 'three.txt', bytes: 10 }
    ])
    expect(outcomes(plan.files)).toEqual({
      'one.txt': 'upload',
      'two.txt': 'upload',
      'three.txt': 'document_limit'
    })
    await sql(
      'update public.octotek_kb_usage set documents = 0, storage_bytes = 1073741824 - 15 where org_id = $1',
      [solo.id]
    )
    const tight = await importPlan(solo, solo.id, library.id, [
      { path: 'one.txt', bytes: 10 },
      { path: 'two.txt', bytes: 10 },
      { path: 'small.txt', bytes: 5 }
    ])
    expect(outcomes(tight.files)).toEqual({
      'one.txt': 'upload',
      'two.txt': 'storage_limit',
      'small.txt': 'upload'
    })
  })
})

describe('running an import', () => {
  const entries: ImportEntry[] = [
    { path: 'Guides/setup.md', bytes: 1000 },
    { path: 'Guides/Deep/notes.txt', bytes: 1000 },
    { path: 'Old/kept.txt', bytes: 1000 },
    { path: 'top.txt', bytes: 1000 },
    { path: 'Old/there.txt', bytes: 1000 },
    { path: 'photo.png', bytes: 1000 },
    { path: '.DS_Store', bytes: 1000 }
  ]

  it('gives the same answer as the plan, merges into folders that exist, and writes one audit row', async () => {
    const target = await folder(owner, org, dept.id, 'Run')
    const old = await folder(owner, org, target.id, 'Old')
    await file(owner, org, old.id, 'there.txt', [{ content: 'there before', axis: 62 }])
    const before = (await auditActions(org)).length
    const plan = await importPlan(editor, org, target.id, entries)
    const begun = await importBegin(editor, org, target.id, entries)
    expect(outcomes(begun.files)).toEqual(outcomes(plan.files))
    expect(Object.keys(begun.folders).sort()).toEqual([...plan.foldersToCreate].sort())
    expect(Object.keys(begun.folders).sort()).toEqual(['Guides', 'Guides/Deep'])
    expect(begun.totals).toMatchObject({
      foldersCreated: plan.totals.foldersToCreate,
      filesPlanned: plan.totals.filesToUpload,
      filesSkipped: plan.totals.filesSkipped,
      bytesPlanned: plan.totals.bytesToUpload,
      filesWaiting: 4,
      filesProcessing: 0,
      filesDone: 0,
      filesFailed: 0
    })
    const planned = Object.fromEntries(begun.files.map((entry) => [entry.path, entry]))
    expect(planned['Guides/setup.md']).toMatchObject({
      parentId: begun.folders.Guides,
      name: 'setup.md',
      action: 'upload',
      reason: null
    })
    expect(planned['Guides/Deep/notes.txt'].parentId).toBe(begun.folders['Guides/Deep'])
    expect(planned['Old/kept.txt'].parentId).toBe(old.id)
    expect(planned['top.txt'].parentId).toBe(target.id)
    expect(planned['Old/there.txt']).toMatchObject({
      action: 'skip',
      reason: 'duplicate',
      parentId: null
    })
    expect(await children(owner, org, target.id)).toEqual(['Guides', 'Old'])

    for (const path of ['Guides/setup.md', 'Guides/Deep/notes.txt', 'Old/kept.txt']) {
      const uploaded = await send(editor, begun.importId, planned[path])
      if (path === 'Old/kept.txt') {
        await rpc('service', 'octotek_kb_worker_claim', { p_version: uploaded.versionId })
        await rpc('service', 'octotek_kb_worker_fail', {
          p_version: uploaded.versionId,
          p_code: 'no_text_found'
        })
      } else {
        expect((await get(editor, begun.importId)).totals.filesProcessing).toBeGreaterThan(0)
        await process(uploaded.versionId, [{ content: `Imported guide ${path}`, axis: 62 }])
      }
    }
    // The same planned file cannot be linked twice, and a file the import never planned not at all.
    expect(await outcome(send(editor, begun.importId, planned['Guides/setup.md']))).toBe(
      'import_not_found'
    )
    expect(
      await outcome(
        send(editor, begun.importId, {
          path: 'x',
          action: 'upload',
          parentId: target.id,
          name: 'stray.txt'
        })
      )
    ).toBe('import_not_found')
    // Someone else cannot attach their uploads to this import.
    expect(await outcome(send(owner, begun.importId, planned['top.txt']))).toBe('import_not_found')

    const running = await get(editor, begun.importId)
    expect(running.status).toBe('running')
    expect(running.totals).toMatchObject({
      filesPlanned: 4,
      filesWaiting: 1,
      filesProcessing: 0,
      filesDone: 2,
      filesFailed: 1,
      filesSkipped: 3
    })
    const finished = await rpc(editor, 'octotek_kb_import_finish', {
      p_org: org,
      p_import: begun.importId
    })
    expect(finished).toMatchObject({
      status: 'done',
      sourceKind: 'folder',
      sourceName: 'Fixture folder'
    })
    expect(finished.totals).toMatchObject({
      filesWaiting: 0,
      filesDone: 2,
      filesFailed: 1,
      filesSkipped: 4
    })
    expect(finished.finishedAt).not.toBeNull()
    const report = (await get(editor, begun.importId)).report
    expect(
      Object.fromEntries(
        report.map((row: { path: string; outcome: string; reason: string }) => [
          row.path,
          `${row.outcome}:${row.reason}`
        ])
      )
    ).toEqual({
      'Old/kept.txt': 'failed:no_text_found',
      'top.txt': 'skipped:not_uploaded',
      'Old/there.txt': 'skipped:duplicate',
      'photo.png': 'skipped:unsupported_type',
      '.DS_Store': 'skipped:ignored'
    })
    // Finishing again changes nothing, and no upload can join a finished import.
    expect(
      (
        await rpc(editor, 'octotek_kb_import_finish', {
          p_org: org,
          p_import: begun.importId,
          p_canceled: true
        })
      ).status
    ).toBe('done')
    expect(await outcome(send(editor, begun.importId, planned['top.txt']))).toBe('import_not_found')
    // One row for the whole import, whatever its size.
    expect((await auditActions(org)).slice(before)).toEqual(['kb.import_started'])
    const [row] = await sql<{ after: Record<string, unknown> }>(
      `select after from public.octotek_org_audit where org_id = $1 order by id desc limit 1`,
      [org]
    )
    expect(row.after).toMatchObject({ importId: begun.importId, folders: 2, files: 4, skipped: 3 })
  })

  it('counts an upload that was given up as failed, and a canceled import as canceled', async () => {
    const target = await folder(owner, org, dept.id, 'Canceled')
    const begun = await importBegin(editor, org, target.id, [
      { path: 'a.txt', bytes: 1000 },
      { path: 'b.txt', bytes: 1000 }
    ])
    const uploaded = await beginUpload(
      editor,
      org,
      { parent: target.id },
      'a.txt',
      1000,
      undefined,
      begun.importId
    )
    await rpc(editor, 'octotek_kb_upload_abort', { p_org: org, p_version: uploaded.versionId })
    const canceled = await rpc(editor, 'octotek_kb_import_finish', {
      p_org: org,
      p_import: begun.importId,
      p_canceled: true
    })
    expect(canceled.status).toBe('canceled')
    expect(canceled.totals).toMatchObject({
      filesFailed: 1,
      filesSkipped: 1,
      filesDone: 0,
      filesWaiting: 0,
      filesProcessing: 0
    })
    expect(
      (await get(editor, begun.importId)).report.map((row: { reason: string }) => row.reason)
    ).toEqual(['not_uploaded', 'canceled'])
  })

  it('retries a file whose read failed on the next import, as a new version of the same file', async () => {
    const target = await folder(owner, org, dept.id, 'Retry')
    const entries = [
      { path: 'broken.txt', bytes: 1000 },
      { path: 'fine.txt', bytes: 1000 },
      { path: 'locked.txt', bytes: 1000 }
    ]
    const first = await importBegin(editor, org, target.id, entries)
    const sent = await Promise.all(first.files.map((row) => send(editor, first.importId, row)))
    await rpc('service', 'octotek_kb_worker_fail', {
      p_version: sent[0].versionId,
      p_code: 'no_text'
    })
    await process(sent[1].versionId, [{ content: 'fine the first time', axis: 66 }])
    await rpc('service', 'octotek_kb_worker_fail', {
      p_version: sent[2].versionId,
      p_code: 'no_text'
    })
    await rpc(editor, 'octotek_kb_import_finish', { p_org: org, p_import: first.importId })
    // The importer may not change locked.txt: it stays a duplicate for them.
    await rpc(owner, 'octotek_kb_access_restrict', { p_org: org, p_item: sent[2].item.id })
    await rpc(owner, 'octotek_kb_access_unshare', {
      p_org: org,
      p_item: sent[2].item.id,
      p_principal_type: 'user',
      p_principal_id: editor.id
    })
    const usage = async () =>
      (
        await sql<{ documents: number }>(
          'select documents from public.octotek_kb_usage where org_id = $1',
          [org]
        )
      )[0].documents
    const documents = await usage()

    const plan = await importPlan(editor, org, target.id, entries)
    expect(plan.files).toEqual([
      { path: 'broken.txt', action: 'upload', replaces: true },
      { path: 'fine.txt', action: 'skip', reason: 'duplicate' },
      { path: 'locked.txt', action: 'skip', reason: 'duplicate' }
    ])
    expect(plan.totals).toMatchObject({ filesToUpload: 1, filesToReplace: 1, filesSkipped: 2 })
    const second = await importBegin(editor, org, target.id, entries)
    const retry = second.files[0] as PlannedFile & { itemId: string }
    expect(retry).toMatchObject({ action: 'upload', itemId: sent[0].item.id, name: 'broken.txt' })
    // Announcing it as a new file is still refused: the name is taken by the file being replaced.
    expect(await outcome(send(editor, second.importId, retry))).toBe('import_not_found')
    // Someone else cannot use the import, and a file the import did not plan cannot ride along.
    expect(
      await outcome(
        beginUpload(
          owner,
          org,
          { item: retry.itemId },
          'broken.txt',
          1000,
          undefined,
          second.importId
        )
      )
    ).toBe('import_not_found')
    expect(
      await outcome(
        beginUpload(
          editor,
          org,
          { item: sent[1].item.id },
          'fine.txt',
          1000,
          undefined,
          second.importId
        )
      )
    ).toBe('import_not_found')
    const again = await beginUpload(
      editor,
      org,
      { item: retry.itemId },
      'broken.txt',
      1000,
      undefined,
      second.importId
    )
    expect(again.item.id).toBe(sent[0].item.id)
    expect(await usage()).toBe(documents)
    await rpc(editor, 'octotek_kb_upload_complete', { p_org: org, p_version: again.versionId })
    expect((await get(editor, second.importId)).totals).toMatchObject({
      filesWaiting: 0,
      filesProcessing: 1
    })
    await process(again.versionId, [{ content: 'readable on the second try', axis: 67 }])
    const done = await rpc(editor, 'octotek_kb_import_finish', {
      p_org: org,
      p_import: second.importId
    })
    expect(done.totals).toMatchObject({ filesDone: 1, filesFailed: 0, filesSkipped: 2 })
    expect((await search(editor, org, 'second try', 67)).map((hit) => hit.title)).toEqual([
      'broken.txt'
    ])
    // A retry that is given up before its bytes arrive counts as failed, and the file stays.
    await rpc('service', 'octotek_kb_worker_fail', {
      p_version: again.versionId,
      p_code: 'no_text'
    })
    const third = await importBegin(editor, org, target.id, [entries[0]])
    expect(third.totals.filesPlanned).toBe(0)
    const stuck = await folder(owner, org, target.id, 'Stuck')
    const one = await importBegin(editor, org, stuck.id, [entries[0]])
    const dropped = await send(editor, one.importId, one.files[0])
    await rpc('service', 'octotek_kb_worker_fail', {
      p_version: dropped.versionId,
      p_code: 'no_text'
    })
    const two = await importBegin(editor, org, stuck.id, [entries[0]])
    const given = await beginUpload(
      editor,
      org,
      { item: dropped.item.id },
      'broken.txt',
      1000,
      undefined,
      two.importId
    )
    await rpc(editor, 'octotek_kb_upload_abort', { p_org: org, p_version: given.versionId })
    expect((await get(editor, two.importId)).totals).toMatchObject({
      filesProcessing: 0,
      filesFailed: 1
    })
    expect(await children(owner, org, stuck.id)).toEqual(['broken.txt'])
  })

  it('saves the files the app skipped itself with the import, and refuses anything else there', async () => {
    const target = await folder(owner, org, dept.id, 'Local skips')
    const begin = (skips: unknown) =>
      rpc(editor, 'octotek_kb_import_begin', {
        ...importArgs(org, target.id, [
          { path: 'kept.txt', bytes: 1000 },
          { path: 'photo.png', bytes: 1000 }
        ]),
        p_local_skips: skips
      })
    for (const bad of [
      { path: 'a', reason: 'link' },
      [{ path: 'a', reason: 'made_up' }],
      [{ path: '', reason: 'link' }],
      [{ reason: 'link' }],
      ['link']
    ]) {
      expect(await outcome(begin(bad))).toBe('invalid_request')
    }
    expect(
      await outcome(
        begin(Array.from({ length: 2001 }, (_, n) => ({ path: `f${n}`, reason: 'link' })))
      )
    ).toBe('too_many_entries')
    expect(await children(owner, org, target.id)).toEqual([])

    const begun = await begin([
      { path: '../../etc/passwd', reason: 'unsafe_path' },
      { path: 'shortcut', reason: 'link' },
      { path: 'x'.repeat(1500), reason: 'name_invalid' }
    ])
    expect(begun.files.map((row: PlannedFile) => row.path)).toEqual(['kept.txt', 'photo.png'])
    expect(begun.totals).toMatchObject({ filesPlanned: 1, filesSkipped: 4 })
    const saved = await get(editor, begun.importId)
    expect(
      saved.report.map((row: { path: string; reason: string }) => [
        row.path.slice(0, 20),
        row.reason
      ])
    ).toEqual([
      ['photo.png', 'unsupported_type'],
      ['../../etc/passwd', 'unsafe_path'],
      ['shortcut', 'link'],
      ['x'.repeat(20), 'name_invalid']
    ])
    expect(saved.report[3].path).toHaveLength(1000)
    const listed = await rpc(editor, 'octotek_kb_import_list', { p_org: org })
    expect(
      listed.imports.find((row: { id: string }) => row.id === begun.importId).totals.filesSkipped
    ).toBe(4)
  })

  it('keeps imported folders and files on the access of the target, through search and direct reads', async () => {
    const secret = await folder(owner, org, dept.id, 'Sealed')
    await rpc(owner, 'octotek_kb_access_restrict', { p_org: org, p_item: secret.id })
    for (const who of [editor, viewer]) {
      await rpc(owner, 'octotek_kb_access_unshare', {
        p_org: org,
        p_item: secret.id,
        p_principal_type: 'user',
        p_principal_id: who.id
      })
    }
    const begun = await importBegin(owner, org, secret.id, [
      { path: 'Inner/Most/sealed.txt', bytes: 1000 }
    ])
    const uploaded = await send(owner, begun.importId, begun.files[0])
    await process(uploaded.versionId, [{ content: 'The sealed wolverine dossier', axis: 63 }])
    const raw = async (who: Person, table: string, column: string, ids: string[]) =>
      (
        await as(who, (query) =>
          query(`select 1 from public.${table} where org_id = $1 and ${column} = any ($2)`, [
            org,
            ids
          ])
        )
      ).length
    const made = [...Object.values(begun.folders), uploaded.item.id]
    expect((await search(owner, org, 'wolverine', 63)).map((hit) => hit.path)).toEqual([
      ['Imports', 'Sealed', 'Inner', 'Most']
    ])
    expect(await raw(owner, 'octotek_kb_items', 'id', made)).toBe(3)
    expect(await raw(owner, 'octotek_kb_chunks', 'item_id', made)).toBe(1)
    for (const who of [editor, viewer, member, admin, guest]) {
      expect(await search(who, org, 'wolverine', 63)).toEqual([])
      expect(await search(who, org, 'sealed wolverine dossier')).toEqual([])
      expect(await raw(who, 'octotek_kb_items', 'id', made)).toBe(0)
      expect(await raw(who, 'octotek_kb_chunks', 'item_id', made)).toBe(0)
    }
    // The new folders have no list of their own: they follow the target, now and later.
    const lists = await sql<{ has_own_list: boolean; same: boolean }>(
      `select i.has_own_list, i.access_list_id = t.access_list_id as same
         from public.octotek_kb_items i, public.octotek_kb_items t
        where t.id = $1 and i.id = any ($2)`,
      [secret.id, made]
    )
    expect(lists).toHaveLength(3)
    expect(lists.every((row) => !row.has_own_list && row.same)).toBe(true)
    await share(owner, org, secret.id, viewer, 'viewer')
    expect((await search(viewer, org, 'wolverine', 63)).map((hit) => hit.title)).toEqual([
      'sealed.txt'
    ])
  })

  it('shows an import to the person who started it and to owners and admins, nobody else', async () => {
    const target = await folder(owner, org, dept.id, 'Visible')
    const begun = await importBegin(editor, org, target.id, [
      { path: 'seen.txt', bytes: 10 },
      { path: 'skipped.png', bytes: 10 }
    ])
    const rows = async (who: Person, table: string, column: string) =>
      (
        await as(who, (query) =>
          query(`select 1 from public.${table} where ${column} = $1`, [begun.importId])
        )
      ).length
    const listed = async (who: Person) =>
      (await rpc(who, 'octotek_kb_import_list', { p_org: org })).imports.map(
        (row: { id: string }) => row.id
      )
    for (const who of [editor, owner, admin]) {
      expect((await get(who, begun.importId)).id).toBe(begun.importId)
      expect(await listed(who)).toContain(begun.importId)
      expect(await rows(who, 'octotek_kb_imports', 'id')).toBe(1)
      expect(await rows(who, 'octotek_kb_import_entries', 'import_id')).toBe(2)
    }
    for (const who of [viewer, member, guest]) {
      expect(await outcome(get(who, begun.importId))).toBe('import_not_found')
      expect(
        await outcome(
          rpc(who, 'octotek_kb_import_finish', { p_org: org, p_import: begun.importId })
        )
      ).toBe('import_not_found')
      expect(await listed(who)).not.toContain(begun.importId)
      expect(await rows(who, 'octotek_kb_imports', 'id')).toBe(0)
      expect(await rows(who, 'octotek_kb_import_entries', 'import_id')).toBe(0)
    }
    expect((await listed(owner)).length).toBeLessThanOrEqual(20)
    expect(
      (await rpc(admin, 'octotek_kb_import_finish', { p_org: org, p_import: begun.importId }))
        .status
    ).toBe('done')
  })

  it('refuses folders and imports of another organization', async () => {
    const elsewhere = await makeCompany(5)
    const theirs = await department(elsewhere.owner, elsewhere.id, 'Theirs')
    const begun = await importBegin(elsewhere.owner, elsewhere.id, theirs.id, [
      { path: 'Sub/x.txt', bytes: 10 }
    ])
    const entries = [{ path: 'planted.txt', bytes: 10 }]
    for (const name of ['octotek_kb_import_plan', 'octotek_kb_import_begin']) {
      expect(await outcome(rpc(owner, name, importArgs(org, theirs.id, entries))), name).toBe(
        'item_not_found'
      )
      expect(
        await outcome(rpc(owner, name, importArgs(elsewhere.id, theirs.id, entries))),
        name
      ).toBe('org_not_found')
    }
    expect(await outcome(get(owner, begun.importId))).toBe('import_not_found')
    expect(
      await outcome(
        rpc(owner, 'octotek_kb_import_finish', { p_org: org, p_import: begun.importId })
      )
    ).toBe('import_not_found')
    // An import of another organization cannot be named on an upload here.
    expect(
      await outcome(
        beginUpload(owner, org, { parent: dept.id }, 'x.txt', 10, undefined, begun.importId)
      )
    ).toBe('import_not_found')
    expect((await get(elsewhere.owner, begun.importId, elsewhere.id)).totals.filesWaiting).toBe(1)
  })

  it('imports into a Personal organization, where everything stays private', async () => {
    const solo = await makePerson('solo')
    await rpc(solo, 'octotek_my_orgs')
    const library = await department(solo, solo.id, 'Library')
    const begun = await importBegin(solo, solo.id, library.id, [
      { path: 'Recipes/bread.md', bytes: 1000 },
      { path: 'Recipes/cover.jpg', bytes: 1000 }
    ])
    expect(outcomes(begun.files)).toEqual({
      'Recipes/bread.md': 'upload',
      'Recipes/cover.jpg': 'unsupported_type'
    })
    const uploaded = await send(solo, begun.importId, begun.files[0], solo.id)
    await process(uploaded.versionId, [{ content: 'Sourdough bread needs patience', axis: 64 }])
    expect((await search(solo, solo.id, 'sourdough', 64)).map((hit) => hit.title)).toEqual([
      'bread.md'
    ])
    const done = await rpc(solo, 'octotek_kb_import_finish', {
      p_org: solo.id,
      p_import: begun.importId
    })
    expect(done.totals).toMatchObject({
      foldersCreated: 1,
      filesDone: 1,
      filesSkipped: 1,
      filesFailed: 0
    })
    expect(await outcome(get(owner, begun.importId, solo.id))).toBe('org_not_found')
    expect((await rpc(solo, 'octotek_kb_import_list', { p_org: solo.id })).imports).toHaveLength(1)
  })

  it('limits how many imports one person starts in an hour', async () => {
    const busy = await join(organization, 'member')
    const target = await folder(owner, org, dept.id, 'Busy')
    await share(owner, org, target.id, busy, 'editor')
    await sql(
      `insert into public.octotek_kb_imports (org_id, target_item_id, source_kind, source_name, created_by)
         select $1, $2, 'zip', 'filler', $3 from generate_series(1, 30)`,
      [org, target.id, busy.id]
    )
    expect(await outcome(importBegin(busy, org, target.id, [{ path: 'a.txt', bytes: 10 }]))).toBe(
      'rate_limited'
    )
    expect(await outcome(importPlan(busy, org, target.id, [{ path: 'a.txt', bytes: 10 }]))).toBe(
      'ok'
    )
  })

  it('has the sweep close an import left running and remove one finished 90 days ago', async () => {
    const target = await folder(owner, org, dept.id, 'Swept')
    const idle = await importBegin(editor, org, target.id, [{ path: 'idle.txt', bytes: 10 }])
    const old = await importBegin(editor, org, target.id, [{ path: 'old.txt', bytes: 10 }])
    const recent = await importBegin(editor, org, target.id, [{ path: 'recent.txt', bytes: 10 }])
    for (const id of [old.importId, recent.importId]) {
      await rpc(editor, 'octotek_kb_import_finish', { p_org: org, p_import: id })
    }
    await sql(
      `update public.octotek_kb_imports set updated_at = now() - interval '25 hours' where id = $1`,
      [idle.importId]
    )
    await sql(
      `update public.octotek_kb_imports set finished_at = now() - interval '91 days' where id = $1`,
      [old.importId]
    )
    const swept = await rpc('service', 'octotek_kb_worker_sweep', {})
    expect(swept.importsClosed).toBeGreaterThanOrEqual(1)
    expect(swept.importsRemoved).toBeGreaterThanOrEqual(1)
    expect(await get(editor, idle.importId)).toMatchObject({ status: 'done' })
    expect((await get(editor, idle.importId)).report).toMatchObject([{ reason: 'not_uploaded' }])
    expect(await outcome(get(editor, old.importId))).toBe('import_not_found')
    expect(
      await sql('select 1 from public.octotek_kb_import_entries where import_id = $1', [
        old.importId
      ])
    ).toEqual([])
    expect((await get(editor, recent.importId)).status).toBe('done')
  })
})
