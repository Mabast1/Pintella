// OctoTEK: one check of a watched folder: what is new or changed goes to Knowledge, what moved is
// moved, and what is gone goes to the Trash, unless so much is gone at once that a person must say so.
import { createHash } from 'node:crypto'
import { kbMimeForName } from '../../../../shared/octotek/knowledge'
import type { KbWatchProblem } from '../../../../shared/octotek/knowledge-watch'
import { isGone, type WatchedFile, type WatchScan } from './watch-scan'
import { folderOf, nameOf, Stop, TARGET_GONE, watchTarget, type WatchCalls } from './watch-target'
import { takeRemovals } from './watch-removals'
import type { WatchRead } from './watch-file-reader'
import type { WatchedFileRecord, WatchIndex, WatchRecord } from './watch-state'

export type WatchPassInput = {
  record: Pick<WatchRecord, 'name' | 'targetId'>
  index: WatchIndex
  scan: WatchScan
  calls: WatchCalls
  read: (file: WatchedFile) => Promise<WatchRead>
  /** The person's answer to a held removal; null when there was none. */
  removal: 'remove' | 'keep' | null
  /** The watch ends and takes everything it brought with it. */
  ending: boolean
  /** Tries files again that Knowledge refused before, in case access or names changed since. */
  retryLeftOut: boolean
  now: () => number
  stopped: () => boolean
  onProgress: (progress: { done: number; total: number }) => void
  save: () => Promise<void>
}

export type WatchPassResult = {
  /** Set when the check ended early; the rest waits for the next one. */
  error: string | null
  targetGone: boolean
  changed: number
  /** Gone files that wait for the person. */
  held: number
  /** True when something should be looked at again soon rather than at the usual time. */
  again: boolean
  problems: KbWatchProblem[]
}

const SAVE_EVERY = 25
export async function runWatchPass(input: WatchPassInput): Promise<WatchPassResult> {
  const { index, scan, record } = input
  const result: WatchPassResult = {
    error: null,
    targetGone: false,
    changed: 0,
    held: 0,
    again: false,
    problems: []
  }
  const { call, childNamed, folderId, checkTarget, forgetListings } = watchTarget(
    record,
    index,
    input.calls
  )

  const goneFiles = Object.entries(index.files).filter(([path]) => isGone(scan, path))

  /** A file that only changed its name or folder keeps its place in Knowledge and its history. */
  const moveKnown = async (
    { path, sourceId }: WatchedFile,
    sha256: string
  ): Promise<WatchedFileRecord | null> => {
    const at = goneFiles.findIndex(
      ([, known]) =>
        (sourceId ? known.sourceId === sourceId : known.sha256 === sha256) &&
        known.itemId !== null &&
        !known.leftOut
    )
    if (at === -1) {
      return null
    }
    const [oldPath, known] = goneFiles[at]
    const itemId = known.itemId!
    const parent = await folderId(folderOf(path))
    if (!parent.ok) {
      return null
    }
    if (folderOf(path) !== folderOf(oldPath)) {
      const moved = await call((api) => api.move(itemId, parent.value))
      if (!moved.ok) {
        return null
      }
    }
    if (nameOf(path) !== nameOf(oldPath)) {
      const renamed = await call((api) => api.rename(itemId, nameOf(path)))
      if (!renamed.ok) {
        return null
      }
    }
    goneFiles.splice(at, 1)
    delete index.files[oldPath]
    forgetListings()
    return known
  }

  const send = async (
    path: string,
    known: WatchedFileRecord | undefined,
    sha256: string,
    bytes: Buffer
  ): Promise<{ itemId: string | null; leftOut?: string }> => {
    const name = nameOf(path)
    const file = { name, mime: kbMimeForName(name) ?? '', sha256, bytes }
    let itemId = known?.itemId ?? null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let target: { itemId: string } | { parentId: string }
      if (itemId) {
        target = { itemId }
      } else {
        const parent = await folderId(folderOf(path))
        if (!parent.ok) {
          return { itemId: null, leftOut: parent.error }
        }
        const there = await childNamed(parent.value, name)
        if (!there.ok) {
          return { itemId: null, leftOut: there.error }
        }
        if (there.value && there.value.kind !== 'file') {
          return { itemId: null, leftOut: 'name_taken' }
        }
        itemId = there.value?.id ?? null
        target = itemId ? { itemId } : { parentId: parent.value }
      }
      const sent = await call((api) => api.upload(target, file))
      if (sent.ok) {
        result.changed += 1
        return { itemId: sent.value.item.id }
      }
      if (sent.error === 'duplicate_file') {
        // As a new version: Knowledge has these bytes already. As a new file: a twin is there.
        return itemId ? { itemId } : { itemId: null, leftOut: 'duplicate_file' }
      }
      if (sent.error !== 'name_taken' || attempt > 0) {
        return {
          itemId,
          leftOut: sent.error === 'item_not_found' ? 'removed_there' : sent.error
        }
      }
      // Someone else, such as a second computer with the same folder, was faster.
      forgetListings()
    }
    return { itemId, leftOut: 'name_taken' }
  }

  const takeChanges = async (): Promise<void> => {
    const todo = scan.files.filter((file) => {
      const known = index.files[file.path]
      if (known) {
        delete known.goneAt
      }
      return (
        !known ||
        known.size !== file.size ||
        known.mtimeMs !== file.mtimeMs ||
        (input.retryLeftOut && known.leftOut !== undefined && known.leftOut !== 'removed_there')
      )
    })
    if (todo.length > 0) {
      await checkTarget()
    }
    for (const [done, file] of todo.entries()) {
      if (input.stopped()) {
        throw new Stop('canceled')
      }
      input.onProgress({ done, total: todo.length })
      const read = await input.read(file)
      if (read.kind === 'stuck') {
        throw new Stop('file_waiting')
      }
      if (read.kind === 'stopped') {
        throw new Stop(read.reason)
      }
      if (read.kind === 'refused') {
        const { size, mtimeMs, sourceId } = file
        const itemId = index.files[file.path]?.itemId ?? null
        const leftOut = read.reason
        index.files[file.path] = { itemId, size, mtimeMs, sourceId, sha256: '', leftOut }
        continue
      }
      if (read.kind === 'changing') {
        result.again = true
        continue
      }
      if (read.kind === 'unreadable') {
        result.problems.push({ path: file.path, reason: 'file_unreadable' })
        continue
      }
      const sha256 = createHash('sha256').update(read.bytes).digest('hex')
      const stamp = {
        size: read.size,
        mtimeMs: read.mtimeMs,
        sha256,
        ...(file.sourceId ? { sourceId: file.sourceId } : {})
      }
      const known = index.files[file.path]
      if (known?.sha256 === sha256 && !known.leftOut) {
        index.files[file.path] = { itemId: known.itemId, ...stamp }
        continue
      }
      const moved = known ? null : await moveKnown(file, sha256)
      if (moved) {
        result.changed += 1
      }
      const kept: Pick<WatchedFileRecord, 'itemId' | 'leftOut'> =
        moved?.sha256 === sha256
          ? { itemId: moved.itemId }
          : await send(file.path, moved ?? known, sha256, read.bytes)
      index.files[file.path] = { ...kept, ...stamp }
      if ((done + 1) % SAVE_EVERY === 0) {
        await input.save()
      }
    }
  }

  try {
    await takeChanges()
    await takeRemovals(input, result, goneFiles, call)
  } catch (error) {
    if (!(error instanceof Stop)) {
      throw error
    }
    result.error = error.code
    result.targetGone = error.code === TARGET_GONE
  }
  await input.save()
  for (const [path, known] of Object.entries(index.files)) {
    if (known.leftOut) {
      result.problems.push({ path, reason: known.leftOut })
    }
  }
  return result
}
