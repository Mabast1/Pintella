// OctoTEK: the part of a check that takes files out of Knowledge because they are gone at the source.
import type { WatchPassInput, WatchPassResult } from './watch-pass'
import { isGone } from './watch-scan'
import type { WatchedFileRecord } from './watch-state'
import { Stop, type WatchCalls } from './watch-target'

/** A file must be missing from two checks this far apart, so a file being saved is not taken for gone. */
export const GONE_FOR_MS = 60_000
const HOLD_FROM = 10
const HOLD_SHARE = 0.25

/** Whether so much is gone that it looks more like a sync app signed out than like tidying up. */
export const holdsRemoval = (gone: number, held: number, anyFileLeft: boolean): boolean =>
  gone > 0 && (!anyFileLeft || (gone >= HOLD_FROM && gone > held * HOLD_SHARE))

/** Files that are gone go to the Trash, unless a person must say so first. */
export async function takeRemovals(
  input: WatchPassInput,
  result: WatchPassResult,
  goneFiles: readonly [string, WatchedFileRecord][],
  call: WatchCalls
): Promise<void> {
  const { index, scan } = input
  const now = input.now()
  const ready: [string, WatchedFileRecord][] = []
  for (const [path, known] of goneFiles) {
    if (known.itemId === null || known.leftOut === 'removed_there') {
      delete index.files[path]
    } else if (input.ending) {
      ready.push([path, known])
    } else if (known.goneAt === undefined) {
      known.goneAt = now
      result.again = true
    } else if (now - known.goneAt >= GONE_FOR_MS) {
      ready.push([path, known])
    } else {
      result.again = true
    }
  }
  const held = Object.values(index.files).filter((known) => known.itemId !== null).length
  if (input.removal === 'keep' && !input.ending) {
    ready.forEach(([path]) => delete index.files[path])
    return
  }
  const asked = input.ending || input.removal === 'remove'
  if (!asked && holdsRemoval(ready.length, held, scan.files.length > 0)) {
    result.held = ready.length
    return
  }
  for (const [path, known] of ready) {
    if (input.stopped()) {
      throw new Stop('canceled')
    }
    const trashed = await call((api) => api.trash(known.itemId!))
    if (trashed.ok || trashed.error === 'item_not_found') {
      delete index.files[path]
      result.changed += 1
    } else {
      result.problems.push({ path, reason: trashed.error })
    }
  }
  await tidyFolders(input, call)
}

/** Folders that are gone here and empty in Knowledge, deepest first. */
async function tidyFolders(input: WatchPassInput, call: WatchCalls): Promise<void> {
  const { index, scan } = input
  const paths = Object.keys(index.folders)
    .filter((path) => (path !== '' || input.ending) && isGone(scan, path))
    .sort((a, b) => b.length - a.length)
  for (const path of paths) {
    if (Object.keys(index.files).some((file) => path === '' || file.startsWith(`${path}/`))) {
      continue
    }
    const id = index.folders[path]
    const inside = await call((api) => api.list({ parentId: id }))
    if (inside.ok && inside.value.length === 0) {
      await call((api) => api.trash(id))
    }
    delete index.folders[path]
  }
}
