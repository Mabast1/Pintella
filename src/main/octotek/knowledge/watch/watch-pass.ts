// OctoTEK: one check of a watched folder: what is new or changed goes to Knowledge, what moved is
// moved, and what is gone goes to the Trash, unless so much is gone at once that a person must say so.
import { createHash } from 'node:crypto'
import { kbMimeForName } from '#shared/octotek/knowledge'
import type { KbWatchProblem } from '#shared/octotek/knowledge-watch'
import { isFileGone, type WatchedFile, type WatchScan } from './watch-scan'
import { type FailedMoves, isMovable, moveFile, takeKnownMoves } from './watch-moves'
import { folderOf, nameOf, Stop, TARGET_GONE, watchTarget, type WatchCalls } from './watch-target'
import { takeRemovals } from './watch-removals'
import type { WatchRead } from './watch-file-reader'
import type { WatchedFileRecord, WatchIndex, WatchRecord } from './watch-state'

export type WatchPassInput = {
  record: Pick<WatchRecord, 'name' | 'targetId' | 'drive'>
  index: WatchIndex
  scan: WatchScan
  calls: WatchCalls
  read: (file: WatchedFile) => Promise<WatchRead>
  /** Whether another watched folder brought this item in: two of them would undo each other. */
  heldElsewhere: (itemId: string) => Promise<boolean>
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

/** What was sent and not saved is forgotten in a crash, so only a long list is saved less often. */
const saveEvery = (index: WatchIndex): number => (Object.keys(index.files).length > 1000 ? 25 : 1)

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
  const target = watchTarget(record, index, input.calls, input.stopped)
  const { call, childNamed, folderId, checkTarget, forgetListings } = target
  const failed: FailedMoves = { from: new Set(), to: new Set() }

  /** A file without an id of its own is known again by its bytes. */
  const goneFiles = Object.entries(index.files).filter(([path, known]) =>
    isFileGone(scan, path, known)
  )
  const moveKnown = async (path: string, sha256: string): Promise<'moved' | 'failed' | null> => {
    const at = goneFiles.findIndex(([, known]) => known.sha256 === sha256 && isMovable(known))
    if (at === -1) {
      return null
    }
    const [[oldPath, known]] = goneFiles.splice(at, 1)
    return isMovable(known) &&
      (await moveFile(input, result, target, failed, [oldPath, path], known))
      ? 'moved'
      : 'failed'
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
        if (there.value && (await input.heldElsewhere(there.value.id))) {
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
      if (failed.to.has(file.path) || failed.from.has(file.path)) {
        return false
      }
      if (known?.sourceId && known.sourceId !== file.sourceId && scan.kept.has(known.sourceId)) {
        // Two files want one path, because the listing was not complete. The next one settles it.
        return false
      }
      return (
        !known ||
        known.sourceId !== file.sourceId ||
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
      if (failed.from.has(file.path)) {
        continue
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
      const moved = known || file.sourceId ? null : await moveKnown(file.path, sha256)
      if (moved === 'failed') {
        continue
      }
      const kept: Pick<WatchedFileRecord, 'itemId' | 'leftOut'> =
        moved === 'moved'
          ? index.files[file.path]
          : await send(file.path, known, sha256, read.bytes)
      index.files[file.path] = { itemId: kept.itemId, leftOut: kept.leftOut, ...stamp }
      if ((done + 1) % saveEvery(index) === 0) {
        await input.save()
      }
    }
  }

  try {
    await takeKnownMoves(input, result, target, failed)
    await takeChanges()
    await takeRemovals(input, result, failed.from, call)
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
