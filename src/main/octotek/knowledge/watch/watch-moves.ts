// OctoTEK: files that only changed their name or folder: they keep their place in Knowledge and history.
import type { WatchPassInput, WatchPassResult } from './watch-pass'
import type { WatchedFileRecord } from './watch-state'
import { folderOf, nameOf, type WatchTarget } from './watch-target'

/** Files whose move Knowledge refused. They stay as they are until the next check tries again. */
export type FailedMoves = {
  /** Where they were, as Knowledge still has them. */
  from: Set<string>
  /** Where they are now at the source. */
  to: Set<string>
}

export type Movable = WatchedFileRecord & { itemId: string }
export const isMovable = (known: WatchedFileRecord): known is Movable =>
  known.itemId !== null && !known.leftOut

/** Moves one file in Knowledge. Answers false when it was refused, so nothing is sent or removed. */
export async function moveFile(
  { index }: Pick<WatchPassInput, 'index'>,
  result: WatchPassResult,
  target: WatchTarget,
  failed: FailedMoves,
  [oldPath, path]: readonly [string, string],
  known: Movable
): Promise<boolean> {
  const { itemId } = known
  const { call } = target
  const move = async (): Promise<string | null> => {
    const parent = await target.folderId(folderOf(path))
    if (!parent.ok) {
      return parent.error
    }
    if (folderOf(path) !== folderOf(oldPath)) {
      const moved = await call((api) => api.move(itemId, parent.value))
      if (!moved.ok) {
        return moved.error
      }
    }
    if (nameOf(path) !== nameOf(oldPath)) {
      const renamed = await call((api) => api.rename(itemId, nameOf(path)))
      if (!renamed.ok) {
        return renamed.error
      }
    }
    return null
  }
  let error = await move()
  target.forgetListings()
  if (error === 'item_not_found') {
    const there = await call((api) => api.get(itemId))
    if (there.ok ? there.value.trashedAt !== null : there.error === 'item_not_found') {
      error = 'removed_there'
    }
  }
  if (error !== null && error !== 'removed_there') {
    failed.from.add(oldPath)
    failed.to.add(path)
    result.problems.push({ path, reason: error })
    return false
  }
  delete index.files[oldPath]
  const { goneAt: _goneAt, asked: _asked, ...kept } = known
  index.files[path] = error === null ? kept : { ...kept, leftOut: error }
  result.changed += error === null ? 1 : 0
  return true
}

/** Where files have ids of their own, moves are known before anything is downloaded. */
export async function takeKnownMoves(
  input: WatchPassInput,
  result: WatchPassResult,
  target: WatchTarget,
  failed: FailedMoves
): Promise<void> {
  const { index, scan } = input
  const pathOf = new Map(
    Object.entries(index.files).flatMap(([path, { sourceId }]) =>
      sourceId ? [[sourceId, path] as const] : []
    )
  )
  let waiting = scan.files.flatMap(({ path, sourceId }) => {
    const oldPath = sourceId ? pathOf.get(sourceId) : undefined
    return oldPath === undefined || oldPath === path || !isMovable(index.files[oldPath])
      ? []
      : [[oldPath, path] as const]
  })
  if (waiting.length > 0) {
    await target.checkTarget()
  }
  // A name can be free only once the file that had it has moved on, so go round until nothing moves.
  for (let moved = true; moved;) {
    moved = false
    const blocked: typeof waiting = []
    for (const step of waiting) {
      const known = index.files[step[0]]
      if (Object.hasOwn(index.files, step[1])) {
        blocked.push(step)
      } else if (isMovable(known)) {
        moved = (await moveFile(input, result, target, failed, step, known)) || moved
      }
    }
    waiting = blocked
  }
}
