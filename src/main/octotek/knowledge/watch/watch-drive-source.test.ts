import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRIVE_FOLDER_MIME, type DriveEntry } from '../../../google/google-drive-gateway'
import { DriveGatewayError } from '../../../google/google-drive-gateway-call'
import { FakeKnowledge } from './fake-knowledge'
import {
  driveFolderWay,
  readDriveFile,
  scanDriveFolder,
  type DriveCalls
} from './watch-drive-source'
import { DRIVE_EVERY_MS, KnowledgeWatchService } from './watch-service'
import { WatchStore } from './watch-state'

vi.mock('../../../google/google-credential-store', () => ({}))
vi.mock('../../../google/google-account-tokens', () => ({
  defaultGoogleTokenDeps: {},
  GoogleAccountUnavailableError: class extends Error {}
}))

const DOC = 'application/vnd.google-apps.document'
const ROOT = 'root-folder'

let scratch: string
let kb: FakeKnowledge
let clock: number
let watch: KnowledgeWatchService
let drive: Map<string, DriveEntry & { text: string }>
let unlisted: Set<string>
let failing: DriveGatewayError | null
let downloads: string[]

const put = (
  id: string,
  title: string,
  over: Partial<DriveEntry & { text: string }> = {}
): void => {
  clock += 1000
  drive.set(id, {
    id,
    title,
    mimeType: 'text/plain',
    contentSnippet: '',
    createdTime: new Date(clock).toISOString(),
    modifiedTime: new Date(clock).toISOString(),
    parentId: ROOT,
    fileSize: '10',
    trashed: false,
    text: `text of ${id}`,
    ...over
  })
}
const change = (id: string, over: Partial<DriveEntry & { text: string }>): void => {
  drive.set(id, { ...drive.get(id)!, ...over })
}
const calls: DriveCalls = {
  entry: async (_account, id) => drive.get(id) ?? null,
  tree: async () => {
    if (failing) {
      throw failing
    }
    return [...drive.values()].filter((entry) => entry.id !== ROOT && !unlisted.has(entry.id))
  },
  download: async (_account, id, exportMime) => {
    downloads.push(`${id}:${exportMime ? 'export' : 'file'}`)
    const text = drive.get(id)?.text
    if (text === undefined) {
      throw new DriveGatewayError('not_found')
    }
    if (text === 'no') {
      throw new DriveGatewayError('refused')
    }
    return Buffer.from(text)
  }
}
const add = () =>
  watch.add({
    path: 'Google Drive / Policies',
    name: 'Policies',
    drive: { folderId: ROOT, account: 'ava@harbor.test', trail: ['above'] },
    scope: 'organization',
    orgId: 'org',
    orgName: 'Harbor',
    userId: 'me',
    targetId: 'target',
    targetName: 'Operations'
  })
const check = async (times = 1): Promise<void> => {
  for (let at = 0; at < times; at += 1) {
    clock += DRIVE_EVERY_MS + 1
    await watch.runDue()
  }
}
const only = async () => (await watch.list())[0]

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'kb-drive-'))
  kb = new FakeKnowledge()
  clock = 1_800_000_000_000
  drive = new Map()
  unlisted = new Set()
  failing = null
  downloads = []
  put(ROOT, 'Policies', { mimeType: DRIVE_FOLDER_MIME, parentId: 'above' })
  watch = new KnowledgeWatchService({
    store: new WatchStore(join(scratch, 'state')),
    userId: async () => 'me',
    callsFor: () => kb.calls,
    scan: (record, index) => scanDriveFolder(record.drive!, index, calls),
    read: (record, file) => readDriveFile(record.drive!, file, calls),
    now: () => clock
  })
})
afterEach(async () => {
  watch.close()
  await rm(scratch, { recursive: true, force: true })
})

describe('a watched folder in Google Drive', () => {
  it('pulls its tree, exports Google documents, and leaves out what cannot be read', async () => {
    put('sub', 'Travel / 2027', { mimeType: DRIVE_FOLDER_MIME })
    put('doc', 'Visa rules', { mimeType: DOC, parentId: 'sub', fileSize: '1024' })
    put('txt', 'leave.txt')
    put('form', 'Survey', { mimeType: 'application/vnd.google-apps.form' })
    put('cut', 'Shortcut', { mimeType: 'application/vnd.google-apps.shortcut' })
    put('no', 'secret.txt', { text: 'no' })
    await add()
    await check()
    expect(kb.tree()).toEqual([
      'Policies/',
      'Policies/Travel _ 2027/',
      'Policies/Travel _ 2027/Visa rules.docx@1',
      'Policies/leave.txt@1'
    ])
    expect(downloads).toContain('doc:export')
    expect(downloads).toContain('txt:file')
    expect(await only()).toMatchObject({
      state: 'current',
      files: 2,
      drive: { account: 'ava@harbor.test' },
      problems: [
        { path: 'Shortcut', reason: 'link' },
        { path: 'Survey', reason: 'unsupported_type' },
        { path: 'secret.txt', reason: 'drive_refused' }
      ]
    })
  })

  it('downloads again only what changed', async () => {
    put('a', 'a.txt')
    put('b', 'b.txt', { mimeType: DOC })
    put('no', 'secret.txt', { text: 'no' })
    await add()
    await check()
    downloads = []
    await check(2)
    expect(downloads).toEqual([])
    change('b', { text: 'new words', modifiedTime: new Date(clock).toISOString() })
    await check()
    expect(downloads).toEqual(['b:export'])
    expect(kb.tree()).toContain('Policies/b.txt.docx@2')
  })

  it('still takes out files a person kept when the folder is stopped', async () => {
    put('a', 'a.txt')
    await add()
    await check()
    drive.delete('a')
    await check(2)
    const { id } = await only()
    await watch.checkNow(id, 'keep')
    await check(3)
    expect(kb.tree()).toEqual(['Policies/', 'Policies/a.txt@1'])
    expect((await only()).state).toBe('current')
    await watch.remove(id)
    await check()
    expect(kb.tree()).toEqual([])
  })

  it('takes out what it sent also after the app ended in the middle of a check', async () => {
    put('a', 'a.txt')
    put('b', 'b.txt')
    await add()
    const { id } = await only()
    const index = join(scratch, 'state', `${id}.json`)
    let atCrash = ''
    const { download } = calls
    calls.download = async (...args) => {
      atCrash = await readFile(index, 'utf8')
      return download(...args)
    }
    await check()
    calls.download = download
    await writeFile(index, atCrash)
    kb.rows.find((row) => row.name === 'b.txt')!.trashed = true
    await watch.remove(id)
    await check()
    expect(kb.tree()).toEqual([])
  })

  it('leaves a file alone that another watched folder brought in', async () => {
    put('a', 'a.txt')
    await add()
    await check()
    put('other', 'Policies', { mimeType: DRIVE_FOLDER_MIME, parentId: 'elsewhere' })
    await watch.add({
      path: 'Google Drive / Other / Policies',
      name: 'Policies',
      drive: { folderId: 'other', account: 'ava@harbor.test', trail: ['elsewhere'] },
      scope: 'organization',
      orgId: 'org',
      orgName: 'Harbor',
      userId: 'me',
      targetId: 'target',
      targetName: 'Operations'
    })
    put('a2', 'a.txt', { parentId: 'other', text: 'from the other' })
    await check()
    const second = (await watch.list())[1]
    expect(second).toMatchObject({ files: 0, problems: [{ path: 'a.txt', reason: 'name_taken' }] })
    await watch.remove(second.id)
    await check()
    expect(kb.tree()).toEqual(['Policies/', 'Policies/a.txt@1'])
  })

  it('keeps the history of a file that was renamed, moved and edited', async () => {
    put('sub', 'Old', { mimeType: DRIVE_FOLDER_MIME })
    put('a', 'a.txt')
    await add()
    await check()
    change('a', {
      title: 'b.txt',
      parentId: 'sub',
      text: 'edited',
      modifiedTime: new Date(clock).toISOString()
    })
    await check(3)
    expect(kb.tree()).toEqual(['Policies/', 'Policies/Old/', 'Policies/Old/b.txt@2'])
  })

  it('gives two files of one name different names', async () => {
    put('a', 'plan.txt')
    put('b', 'Plan.txt')
    await add()
    await check()
    expect(kb.tree()).toEqual(['Policies/', 'Policies/Plan (2).txt@1', 'Policies/plan.txt@1'])
  })

  it('removes a file only when Google says it is gone, not when a listing lacks it', async () => {
    put('a', 'a.txt')
    put('b', 'b.txt')
    await add()
    await check()
    unlisted.add('a')
    await check(3)
    expect(kb.tree()).toContain('Policies/a.txt@1')
    drive.delete('a')
    await check(3)
    expect(kb.tree()).toEqual(['Policies/', 'Policies/b.txt@1'])
  })

  it('keeps every file with its own bytes when names change hands', async () => {
    put('a', 'a.txt')
    put('b', 'b.txt', { modifiedTime: drive.get('a')!.modifiedTime })
    put('c', 'c.txt')
    await add()
    await check()
    const item = (id: string) => kb.rows.find((row) => row.id === id)!
    const [a, b, c] = ['a.txt', 'b.txt', 'c.txt'].map((name) =>
      kb.rows.find((r) => r.name === name)!
    )
    // A chain: every file keeps its item.
    change('c', { title: 'd.txt' })
    change('b', { title: 'c.txt' })
    await check()
    expect([item(a.id).name, item(b.id).name, item(c.id).name]).toEqual(['a.txt', 'c.txt', 'd.txt'])
    expect(kb.tree()).toEqual([
      'Policies/',
      'Policies/a.txt@1',
      'Policies/c.txt@1',
      'Policies/d.txt@1'
    ])
    // One is deleted and another takes its name, with the same size and date.
    const { sha } = b
    drive.delete('a')
    change('b', { title: 'a.txt' })
    await check(3)
    expect(kb.tree()).toEqual(['Policies/', 'Policies/a.txt@2', 'Policies/d.txt@1'])
    expect(kb.rows.find((row) => row.name === 'a.txt' && !row.trashed)!.sha).toBe(sha)
  })

  it('does not take a file for gone when the listing lacks it and its folder', async () => {
    put('outer', 'Outer', { mimeType: DRIVE_FOLDER_MIME })
    put('inner', 'Inner', { mimeType: DRIVE_FOLDER_MIME, parentId: 'outer' })
    put('deep', 'deep.txt', { parentId: 'inner' })
    put('top', 'top.txt')
    await add()
    await check()
    unlisted = new Set(['outer', 'inner', 'deep'])
    await check(3)
    expect(kb.tree()).toContain('Policies/Outer/Inner/deep.txt@1')
    // Moved out of the watched folder: gone from it, though the file still exists.
    put('else', 'Elsewhere', { mimeType: DRIVE_FOLDER_MIME, parentId: undefined })
    change('inner', { parentId: 'else' })
    unlisted.add('else')
    await check(2)
    expect(kb.tree().filter((path) => path.includes('deep'))).toEqual([])
  })

  it('keeps trying to take its files out after a stop that failed', async () => {
    put('a', 'a.txt')
    await add()
    await check()
    const { id } = await only()
    kb.down = 'network_error'
    await watch.remove(id)
    await check()
    await watch.remove(id)
    await check()
    expect(await only()).toMatchObject({ state: 'error', error: 'network_error' })
    kb.down = null
    await check()
    expect(await watch.list()).toEqual([])
    expect(kb.tree()).toEqual([])
  })

  it('says so when it is stopped without knowing what it brought', async () => {
    put('a', 'a.txt')
    await add()
    await check()
    const { id } = await only()
    await writeFile(join(scratch, 'state', `${id}.json`), '{"fold')
    await watch.remove(id)
    await check()
    expect(await only()).toMatchObject({ state: 'error', error: 'watch_list_lost' })
    await watch.remove(id)
    expect(await watch.list()).toEqual([])
  })

  it('removes nothing when the folder is not shared any more or Google does not answer', async () => {
    put('a', 'a.txt')
    await add()
    await check()
    failing = new DriveGatewayError('rate_limited')
    await check(3)
    expect(await only()).toMatchObject({ state: 'error', error: 'rate_limited', files: 1 })
    failing = null
    drive.clear()
    await check(3)
    expect(await only()).toMatchObject({ state: 'folder_missing', files: 1 })
    expect(kb.tree()).toContain('Policies/a.txt@1')
  })

  it('takes its files out of Knowledge when it is stopped, and nothing else', async () => {
    put('a', 'a.txt')
    put('sub', 'Old', { mimeType: DRIVE_FOLDER_MIME })
    put('b', 'b.txt', { parentId: 'sub' })
    await add()
    await check()
    const folder = kb.rows.find((row) => row.name === 'Policies')!
    kb.add(folder.id, 'ours.txt', 'file', 'x')
    kb.down = 'network_error'
    await watch.remove((await only()).id)
    await check()
    expect(await only()).toMatchObject({ state: 'error', error: 'network_error' })
    kb.down = null
    await watch.checkNow((await only()).id)
    await check()
    expect(await watch.list()).toEqual([])
    expect(kb.tree()).toEqual(['Policies/', 'Policies/ours.txt@1'])
  })

  it('finds the way down to a folder itself, so an inner one is noticed', async () => {
    put('top', 'My Drive', { mimeType: DRIVE_FOLDER_MIME, parentId: undefined })
    change(ROOT, { parentId: 'top' })
    put('inner', 'Inner', { mimeType: DRIVE_FOLDER_MIME })
    const way = await driveFolderWay({ folderId: 'inner', account: 'ava@harbor.test' }, calls)
    expect(way?.map((step) => step.id)).toEqual(['top', ROOT, 'inner'])
    drive.delete('inner')
    expect(await driveFolderWay({ folderId: 'inner', account: 'a' }, calls)).toBeNull()
  })

  it('refuses a folder inside or above one it already pulls', async () => {
    await add()
    const place = (folderId: string, trail: string[]) =>
      watch.refusal({ path: 'x', drive: { folderId, account: 'a', trail } }, 'org', 'me')
    expect(await place(ROOT, [])).toBe('watch_already')
    expect(await place('inside', ['above', ROOT])).toBe('watch_overlaps')
    expect(await place('above', [])).toBe('watch_overlaps')
    expect(await place('other', [])).toBeNull()
  })
})
