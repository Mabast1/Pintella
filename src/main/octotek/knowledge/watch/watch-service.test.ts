import { mkdir, mkdtemp, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeKnowledge } from './fake-knowledge'
import { readWatchedFile, type WatchRead } from './watch-file-reader'
import { holdsRemoval } from './watch-removals'
import { scanWatchedFolder } from './watch-scan'
import { KnowledgeWatchService, WATCH_EVERY_MS } from './watch-service'
import { WatchStore } from './watch-state'

let scratch: string
let folder: string
let kb: FakeKnowledge
let clock: number
let user: string | null
let read: ((path: string) => WatchRead | null) | null
let watch: KnowledgeWatchService

const service = (): KnowledgeWatchService =>
  new KnowledgeWatchService({
    store: new WatchStore(join(scratch, 'state')),
    userId: async () => user,
    callsFor: () => kb.calls,
    scan: (record) => scanWatchedFolder(record.path),
    read: async (record, file) => read?.(file.path) ?? readWatchedFile(record.path, file),
    now: () => clock
  })

const put = async (path: string, text: string): Promise<void> => {
  await mkdir(join(folder, path, '..'), { recursive: true })
  await writeFile(join(folder, path), text)
  // A write within the same millisecond and of the same size would look unchanged.
  clock += 1000
  await utimes(join(folder, path), clock / 1000, clock / 1000)
}
const add = () =>
  watch.add({
    path: folder,
    name: 'Policies',
    scope: 'organization',
    orgId: 'org',
    orgName: 'Harbor',
    userId: 'me',
    targetId: 'target',
    targetName: 'Operations'
  })
/** Two checks, far enough apart for a removal to count. */
const check = async (times = 1): Promise<void> => {
  for (let at = 0; at < times; at += 1) {
    clock += WATCH_EVERY_MS + 1
    await watch.runDue()
  }
}
const only = async () => (await watch.list())[0]

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'kb-watch-'))
  folder = join(scratch, 'Policies')
  await mkdir(folder)
  kb = new FakeKnowledge()
  clock = 1_800_000_000_000
  user = 'me'
  read = null
  watch = service()
})
afterEach(async () => {
  watch.close()
  await rm(scratch, { recursive: true, force: true })
})

describe('watched folders', () => {
  it('brings a folder in with its tree, and leaves out what Knowledge cannot read', async () => {
    await put('Travel/visa.md', 'visa')
    await put('leave.txt', 'leave')
    await put('Handbook.gdoc', '{"doc_id":"x"}')
    await put('photo.png', 'png')
    await put('~$leave.docx', 'lock')
    await symlink('/etc/hosts', join(folder, 'hosts.txt'))
    await add()
    await check()
    expect(kb.tree()).toEqual([
      'Policies/',
      'Policies/Travel/',
      'Policies/Travel/visa.md@1',
      'Policies/leave.txt@1'
    ])
    expect(await only()).toMatchObject({
      state: 'current',
      files: 2,
      problems: [
        { path: 'Handbook.gdoc', reason: 'google_link' },
        { path: 'hosts.txt', reason: 'link' },
        { path: 'photo.png', reason: 'unsupported_type' }
      ]
    })
  })

  it('sends only what changed, also after a restart', async () => {
    await put('a.txt', 'one')
    await put('b.txt', 'two')
    await add()
    await check()
    kb.log = []
    watch.close()
    watch = service()
    await watch.load()
    await put('a.txt', 'one, changed')
    // Opened and saved without a change: a new date, the same bytes.
    await put('b.txt', 'two')
    await check(2)
    expect(kb.log).toEqual(['upload a.txt'])
    expect(kb.tree()).toEqual(['Policies/', 'Policies/a.txt@2', 'Policies/b.txt@1'])
  })

  it('takes over files that are already there under the same name', async () => {
    const there = kb.add('target', 'policies', 'folder')
    kb.add(there.id, 'A.txt', 'file', 'older bytes')
    await put('a.txt', 'one')
    await add()
    await check()
    expect(kb.tree()).toEqual(['policies/', 'policies/A.txt@2'])
  })

  it('moves and renames instead of uploading again', async () => {
    await put('Old/plan.md', 'the plan')
    await put('note.txt', 'note')
    await add()
    await check()
    kb.log = []
    await mkdir(join(folder, 'New'))
    await rename(join(folder, 'Old/plan.md'), join(folder, 'New/plan 2027.md'))
    await rm(join(folder, 'Old'), { recursive: true })
    await rename(join(folder, 'note.txt'), join(folder, 'Note (final).txt'))
    await check(2)
    expect(kb.log.filter((line) => line.startsWith('upload'))).toEqual([])
    expect(kb.tree()).toEqual([
      'Policies/',
      'Policies/New/',
      'Policies/New/plan 2027.md@1',
      'Policies/Note (final).txt@1'
    ])
  })

  it('moves a deleted file to the Trash only once a second check misses it too', async () => {
    await put('a.txt', 'one')
    await put('b.txt', 'two')
    await add()
    await check()
    await rm(join(folder, 'a.txt'))
    await check()
    expect(kb.tree()).toContain('Policies/a.txt@1')
    await check()
    expect(kb.tree()).toEqual(['Policies/', 'Policies/b.txt@1'])
  })

  it('removes nothing while the folder is away or empty, and asks before a big removal', async () => {
    await put('a.txt', 'one')
    await put('b.txt', 'two')
    await add()
    await check()
    await rename(folder, `${folder}-away`)
    await check(3)
    expect((await only()).state).toBe('folder_missing')
    await mkdir(folder)
    await check(3)
    expect(await only()).toMatchObject({ state: 'confirm_removal', removalCount: 2 })
    expect(kb.tree()).toHaveLength(3)
    // The answer counts for one check only, and is not kept for later while the service is down.
    kb.down = 'network_error'
    await watch.checkNow((await only()).id, 'remove')
    await check()
    expect(await only()).toMatchObject({ state: 'error', error: 'network_error' })
    kb.down = null
    await check()
    expect((await only()).state).toBe('confirm_removal')
    await watch.checkNow((await only()).id, 'remove')
    await check()
    expect(kb.tree()).toEqual(['Policies/'])
  })

  it('keeps files in Knowledge when the person says so', async () => {
    await put('a.txt', 'one')
    await add()
    await check()
    await rm(join(folder, 'a.txt'))
    await check(2)
    await watch.checkNow((await only()).id, 'keep')
    await check(2)
    expect(await only()).toMatchObject({ state: 'current', files: 0 })
    expect(kb.tree()).toEqual(['Policies/', 'Policies/a.txt@1'])
  })

  it('does not bring back what a person removed in Knowledge', async () => {
    await put('a.txt', 'one')
    await put('b.txt', 'two')
    await add()
    await check()
    kb.rows.find((row) => row.name === 'a.txt')!.trashed = true
    await put('a.txt', 'one, changed')
    await check(2)
    expect(kb.tree()).toEqual(['Policies/', 'Policies/b.txt@1'])
    expect((await only()).problems).toEqual([{ path: 'a.txt', reason: 'removed_there' }])
    kb.rows.find((row) => row.name === 'Policies')!.trashed = true
    await put('b.txt', 'two, changed')
    await check()
    expect((await only()).state).toBe('target_gone')
    expect(kb.tree()).toEqual([])
  })

  it('waits for a file that is being saved, and stops at one that does not open', async () => {
    await put('a.txt', 'one')
    await add()
    read = () => ({ kind: 'changing' })
    await check()
    expect(kb.tree()).toEqual([])
    read = () => ({ kind: 'stuck' })
    await check()
    expect(await only()).toMatchObject({ state: 'error', error: 'file_waiting' })
    read = null
    await check()
    expect(kb.tree()).toEqual(['Policies/', 'Policies/a.txt@1'])
  })

  it('does nothing for another account, a paused folder, or after watching ended', async () => {
    await put('a.txt', 'one')
    await add()
    const { id } = await only()
    user = 'someone else'
    await check()
    expect(await watch.list()).toEqual([])
    await watch.setPaused(id, true)
    await watch.remove(id)
    user = 'me'
    expect((await only()).state).toBe('signed_out')
    await watch.setPaused(id, true)
    await check()
    expect(kb.tree()).toEqual([])
    expect((await only()).state).toBe('paused')
    await watch.setPaused(id, false)
    await check()
    expect(kb.tree()).toHaveLength(2)
    await watch.remove(id)
    await rm(join(folder, 'a.txt'))
    await check(2)
    expect(kb.tree()).toHaveLength(2)
    expect(JSON.parse(await readFile(join(scratch, 'state/folders.json'), 'utf8'))).toEqual([])
  })

  it('refuses a folder that is watched already, or holds or sits in one', async () => {
    await mkdir(join(folder, 'Inner'))
    await add()
    expect(await watch.refusal({ path: folder }, 'org', 'me')).toBe('watch_already')
    expect(await watch.refusal({ path: join(folder, 'Inner') }, 'org', 'me')).toBe('watch_overlaps')
    expect(await watch.refusal({ path: scratch }, 'org', 'me')).toBe('watch_overlaps')
    expect(await watch.refusal({ path: `${folder} 2` }, 'org', 'me')).toBeNull()
    expect(await watch.refusal({ path: folder }, 'other org', 'me')).toBeNull()
  })

  it('removes only the files the person was asked about', async () => {
    for (let at = 0; at < 24; at += 1) {
      await put(`${at}.txt`, `text ${at}`)
    }
    await add()
    await check()
    for (let at = 0; at < 10; at += 1) {
      await rm(join(folder, `${at}.txt`))
    }
    await check(2)
    expect(await only()).toMatchObject({ state: 'confirm_removal', removalCount: 10 })
    for (let at = 10; at < 24; at += 1) {
      await rm(join(folder, `${at}.txt`))
    }
    clock += WATCH_EVERY_MS
    const scanned = watch.checkNow((await only()).id, 'remove')
    await scanned
    await check(2)
    expect(await only()).toMatchObject({ state: 'confirm_removal', removalCount: 14, files: 14 })
  })

  it('forgets an answer when the check it was for could not look', async () => {
    await put('a.txt', 'one')
    await add()
    await check()
    await rm(join(folder, 'a.txt'))
    await check(2)
    await watch.checkNow((await only()).id, 'remove')
    user = 'someone else'
    await check()
    user = 'me'
    await check()
    expect(await only()).toMatchObject({ state: 'confirm_removal', removalCount: 1 })
  })

  it('sends and removes nothing when Knowledge refuses a move, and tries again', async () => {
    await put('Old/plan.md', 'the plan')
    await put('note.txt', 'note')
    await add()
    await check()
    const top = kb.rows.find((row) => row.name === 'Policies')!
    const inTheWay = kb.add(top.id, 'New', 'file', 'other bytes')
    await rename(join(folder, 'Old'), join(folder, 'New'))
    await check(3)
    expect(kb.tree()).toContain('Policies/Old/plan.md@1')
    expect((await only()).problems).toEqual([{ path: 'New/plan.md', reason: 'name_taken' }])
    inTheWay.trashed = true
    await check(2)
    expect(kb.tree()).toEqual([
      'Policies/',
      'Policies/New/',
      'Policies/New/plan.md@1',
      'Policies/note.txt@1'
    ])
  })

  it('does not follow a link that took the place of the folder', async () => {
    await put('a.txt', 'one')
    await add()
    await check()
    await rename(folder, `${folder}-away`)
    await mkdir(join(scratch, 'elsewhere'))
    await writeFile(join(scratch, 'elsewhere/secret.txt'), 'secret')
    await symlink(join(scratch, 'elsewhere'), folder)
    await check(3)
    expect((await only()).state).toBe('folder_missing')
    expect(kb.tree()).toEqual(['Policies/', 'Policies/a.txt@1'])
  })

  it('never replaces a list it could not read, and adds the same folder only once', async () => {
    const [first, second] = await Promise.all([add(), add()])
    expect([first.ok, second.ok]).toEqual([true, false])
    const list = join(scratch, 'state/folders.json')
    const text = await readFile(list, 'utf8')
    watch.close()
    await rm(list)
    await mkdir(list)
    watch = service()
    await expect(add()).rejects.toThrow()
    await rm(list, { recursive: true })
    await writeFile(list, text)
    expect(await watch.list()).toHaveLength(1)
  })

  it('tries refused files again when the person asks', async () => {
    await put('a.txt', 'same')
    await put('b.txt', 'same')
    await add()
    await check()
    expect((await only()).problems).toEqual([{ path: 'b.txt', reason: 'duplicate_file' }])
    kb.rows.find((row) => row.name === 'a.txt')!.sha = 'other'
    await check()
    expect(kb.tree()).toHaveLength(2)
    await watch.checkNow((await only()).id)
    await check()
    expect(kb.tree()).toHaveLength(3)
  })
})

describe('holdsRemoval', () => {
  it('asks when everything or a large share is gone', () => {
    expect(holdsRemoval(1, 1, false)).toBe(true)
    expect(holdsRemoval(9, 20, true)).toBe(false)
    expect(holdsRemoval(30, 100, true)).toBe(true)
    expect(holdsRemoval(20, 100, true)).toBe(false)
    expect(holdsRemoval(6, 8, true)).toBe(true)
    expect(holdsRemoval(2, 3, true)).toBe(false)
    expect(holdsRemoval(0, 0, false)).toBe(false)
  })
})
