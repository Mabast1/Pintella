// OctoTEK: the part of a check that takes files out of Knowledge because they are gone at the source.
import type { WatchPassInput, WatchPassResult } from './watch-pass'
import { isFileGone, isGone } from './watch-scan'
import type { WatchedFileRecord } from './watch-state'
import type { WatchCalls } from './watch-target'

/** A file must be missing from two checks this far apart, so a file being saved is not taken for gone. */
export const GONE_FOR_MS = 60_000
const HOLD_FROM = 10
const HOLD_SHARE = 0.25
/** In a small folder, most of it going at once is already unusual. */
const HOLD_FROM_SMALL = 3
const HOLD_SHARE_SMALL = 0.5

/** Whether so much is gone that it looks more like a sync app signed out than like tidying up. */
export const holdsRemoval = (gone: number, held: number, anyFileLeft: boolean): boolean =>
  gone > 0 &&
  (!anyFileLeft ||
    (gone >= HOLD_FROM && gone > held * HOLD_SHARE) ||
    (gone >= HOLD_FROM_SMALL && gone > held * HOLD_SHARE_SMALL))

/** Files that are gone go to the Trash, unless a person must say so first. */
export async function takeRemovals(
  input: WatchPassInput,
  result: WatchPassResult,
  /** Files that moved, but could not be moved in Knowledge yet. */
  moving: ReadonlySet<string>,
  call: WatchCalls
): Promise<void> {
  const { index, scan } = input
  const now = input.now()
  const ready: [string, WatchedFileRecord][] = []
  for (const [path, known] of Object.entries(index.files)) {
    if (moving.has(path) || !isFileGone(scan, path, known)) {
      delete known.goneAt
      delete known.asked
      delete known.kept
    } else if (known.itemId === null || known.leftOut === 'removed_there') {
      delete index.files[path]
    } else if (input.ending) {
      ready.push([path, known])
    } else if (known.kept) {
      continue
    } else if (known.goneAt === undefined) {
      known.goneAt = now
      result.again = true
    } else if (now - known.goneAt >= GONE_FOR_MS) {
      ready.push([path, known])
    } else {
      result.again = true
    }
  }
  // An answer covers the files the person was asked about, not those that went away since.
  const answered = input.ending ? ready : input.removal ? ready.filter(([, k]) => k.asked) : []
  const others = ready.filter((entry) => !answered.includes(entry))
  const held = Object.values(index.files).filter(
    (known) => known.itemId !== null && !known.kept
  ).length
  const holds = holdsRemoval(others.length, held - answered.length, scan.files.length > 0)
  if (holds) {
    others.forEach(([, known]) => (known.asked = true))
    result.held = others.length
  }
  const keeps = input.removal === 'keep' && !input.ending
  if (keeps) {
    for (const [path, known] of answered) {
      if (input.record.drive) {
        known.kept = true
      } else {
        delete index.files[path]
      }
    }
  }
  for (const [path, known] of [...(keeps ? [] : answered), ...(holds ? [] : others)]) {
    const trashed = await call((api) => api.trash(known.itemId!))
    if (trashed.ok || trashed.error === 'item_not_found') {
      delete index.files[path]
      result.changed += 1
    } else {
      result.problems.push({ path, reason: trashed.error })
    }
  }
  await tidyFolders(input, result, call)
}

/** Folders that are gone here and empty in Knowledge, deepest first. */
async function tidyFolders(
  input: WatchPassInput,
  result: WatchPassResult,
  call: WatchCalls
): Promise<void> {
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
    const emptied =
      inside.ok && inside.value.length === 0 ? await call((api) => api.trash(id)) : inside
    if (emptied.ok || emptied.error === 'item_not_found') {
      delete index.folders[path]
    } else {
      result.problems.push({ path: path || input.record.name, reason: emptied.error })
    }
  }
}
