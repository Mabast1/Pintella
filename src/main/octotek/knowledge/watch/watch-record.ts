// OctoTEK: what a watched folder is, apart from checking it: where it is, whether two of them hold the
// same files, and how the page sees one.
import { isAbsolute, relative } from 'node:path'
import {
  KB_WATCH_ALREADY,
  KB_WATCH_MAX_PROBLEMS,
  KB_WATCH_OVERLAPS,
  kbWatchProvider,
  type KbWatchedFolder,
  type KbWatchProblem,
  type KbWatchState
} from '../../../../shared/octotek/knowledge-watch'
import type { WatchRead } from './watch-file-reader'
import type { WatchCalls } from './watch-target'
import type { WatchedFile, WatchScan } from './watch-scan'
import type { WatchIndex, WatchRecord, WatchStore } from './watch-state'

export type WatchDeps = {
  store: WatchStore
  userId: () => Promise<string | null>
  callsFor: (record: WatchRecord) => WatchCalls
  scan: (record: WatchRecord, index: WatchIndex) => Promise<WatchScan | null>
  read: (record: WatchRecord, file: WatchedFile) => Promise<WatchRead>
  now?: () => number
}

export type NewWatch = Omit<
  WatchRecord,
  'id' | 'paused' | 'ending' | 'lastCheckedAt' | 'lastChangedAt'
>

/** What the last check found, as the page shows it. */
export type WatchFindings = {
  state: KbWatchState
  error: string | null
  progress: { done: number; total: number } | null
  removalCount: number
  linkFiles: number
  problems: KbWatchProblem[]
  files: number
}

const contains = (outer: string, inner: string): boolean => {
  const path = relative(outer, inner)
  return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

/** Whether two places are the same folder, or one lies in the other. */
export function overlap(
  a: Pick<WatchRecord, 'path' | 'drive'>,
  b: Pick<WatchRecord, 'path' | 'drive'>
): string | null {
  if (a.drive && b.drive) {
    return a.drive.folderId === b.drive.folderId
      ? KB_WATCH_ALREADY
      : a.drive.trail.includes(b.drive.folderId) || b.drive.trail.includes(a.drive.folderId)
        ? KB_WATCH_OVERLAPS
        : null
  }
  if (a.drive || b.drive) {
    return null
  }
  return relative(a.path, b.path) === ''
    ? KB_WATCH_ALREADY
    : contains(a.path, b.path) || contains(b.path, a.path)
      ? KB_WATCH_OVERLAPS
      : null
}

export function viewOf(record: WatchRecord, live: WatchFindings): KbWatchedFolder {
  return {
    id: record.id,
    path: record.path,
    drive: record.drive
      ? {
          account: record.drive.account,
          url: `https://drive.google.com/drive/folders/${record.drive.folderId}`
        }
      : null,
    name: record.name,
    provider: record.drive ? 'google-drive' : kbWatchProvider(record.path),
    scope: record.scope,
    targetId: record.targetId,
    targetName: record.targetName,
    orgId: record.orgId,
    orgName: record.orgName,
    state: live.state,
    error: live.error,
    files: live.files,
    progress: live.progress,
    removalCount: live.removalCount,
    linkFiles: live.linkFiles,
    problemCount: live.problems.length,
    problems: live.problems.slice(0, KB_WATCH_MAX_PROBLEMS),
    lastCheckedAt: record.lastCheckedAt,
    lastChangedAt: record.lastChangedAt
  }
}

export const countFiles = (index: WatchIndex): number =>
  Object.values(index.files).filter((file) => file.itemId !== null).length
