// OctoTEK: looks through a watched folder. It must never mistake "could not look" for "not there",
// because files that are gone are taken out of Knowledge.
import { lstat, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { KB_MAX_FILE_BYTES, kbMimeForName } from '../../../../shared/octotek/knowledge'
import {
  KB_IMPORT_NAME_MAX_LENGTH,
  KB_IMPORT_PATH_MAX_LENGTH
} from '../../../../shared/octotek/knowledge-imports'
import { isGoogleLinkFile, type KbWatchProblem } from '../../../../shared/octotek/knowledge-watch'
import {
  countImportFile,
  entryKind,
  IMPORT_LIMITS,
  type ImportLimits
} from '../import-folder-source'

/** The service nests ten levels below a department; the rest of the way is checked there. */
export const MAX_WATCH_DEPTH = 10
/** A placeholder of a sync app takes no room on disk; tiny files may take none either. */
const PLACEHOLDER_MIN_BYTES = 4096

export type WatchedFile = {
  /** Relative to the watched folder, with `/` between parts. */
  path: string
  file: string
  size: number
  mtimeMs: number
  onlineOnly: boolean
  /** The file's own id, where the source has one. */
  sourceId?: string
  /** For Google's own document types: what to export them to. */
  exportMime?: string
}

export type WatchScan = {
  files: WatchedFile[]
  /** Every path seen, also files that are left out: none of them is gone. */
  present: Set<string>
  /** Folders that could not be opened; what they held is unknown, not gone. */
  unread: string[]
  problems: KbWatchProblem[]
  /** Which file or folder of its own id has a path now; empty where the source has no ids. */
  sources: Map<string, string>
  /** Ids of files that still exist although the source did not list them. */
  kept: Set<string>
}

export const emptyWatchScan = (): WatchScan => ({
  files: [],
  present: new Set(),
  unread: [],
  problems: [],
  sources: new Map(),
  kept: new Set()
})

export const isIgnoredWatchName = (name: string): boolean =>
  name.startsWith('.') ||
  name.startsWith('~$') ||
  name === '__MACOSX' ||
  /^(thumbs\.db|desktop\.ini|icon\r)$/i.test(name) ||
  // Half-written downloads of browsers and sync apps.
  /\.(tmp|crdownload|partial|part)$/i.test(name)

export const byPath = (a: { path: string }, b: { path: string }): number =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0

/** Why a file is not sent to Knowledge at all; null when it is. */
export function leftOutReason(path: string, size: number): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1)
  if (name.length > KB_IMPORT_NAME_MAX_LENGTH || path.length > KB_IMPORT_PATH_MAX_LENGTH) {
    return 'name_invalid'
  }
  if (!kbMimeForName(name)) {
    return 'unsupported_type'
  }
  return size === 0 ? 'empty_file' : size > KB_MAX_FILE_BYTES ? 'too_large' : null
}

/** Null when the folder itself is not there or cannot be opened. */
export async function scanWatchedFolder(
  folder: string,
  limits: ImportLimits = IMPORT_LIMITS
): Promise<WatchScan | null> {
  const root = resolve(folder)
  // Added by its real path: a link in its place now leads somewhere nobody picked.
  if (!(await lstat(root).catch(() => null))?.isDirectory()) {
    return null
  }
  const scan = emptyWatchScan()
  const totals = { files: 0, bytes: 0 }
  const pending: { dir: string; path: string; depth: number }[] = [
    { dir: root, path: '', depth: 1 }
  ]
  while (pending.length > 0) {
    const { dir, path, depth } = pending.pop()!
    const children = await readdir(dir, { withFileTypes: true }).catch(() => null)
    if (!children) {
      if (path === '') {
        return null
      }
      scan.unread.push(path)
      continue
    }
    for (const child of children) {
      const name = child.name.normalize('NFC')
      const childPath = path ? `${path}/${name}` : name
      if (isIgnoredWatchName(name)) {
        continue
      }
      scan.present.add(childPath)
      const file = join(dir, child.name)
      const kind = await entryKind(child, file)
      if (kind === 'link') {
        scan.problems.push({ path: childPath, reason: 'link' })
      } else if (kind === 'folder') {
        if (depth >= MAX_WATCH_DEPTH) {
          scan.unread.push(childPath)
          scan.problems.push({ path: childPath, reason: 'too_deep' })
        } else {
          pending.push({ dir: file, path: childPath, depth: depth + 1 })
        }
      } else if (isGoogleLinkFile(name)) {
        scan.problems.push({ path: childPath, reason: 'google_link' })
      } else if (kind === 'file') {
        const info = await lstat(file).catch(() => null)
        const reason = info ? leftOutReason(childPath, info.size) : 'unreadable'
        if (reason || !info) {
          scan.problems.push({ path: childPath, reason: reason ?? 'unreadable' })
          continue
        }
        countImportFile(totals, info.size, limits)
        scan.files.push({
          path: childPath,
          file,
          size: info.size,
          mtimeMs: Math.floor(info.mtimeMs),
          onlineOnly: info.blocks === 0 && info.size > PLACEHOLDER_MIN_BYTES
        })
      }
    }
  }
  scan.files.sort(byPath)
  scan.problems.sort(byPath)
  return scan
}

/** True when the scan can vouch that nothing is at this path any more. */
/** A file with an id of its own is gone when another file has its path, but not when it still exists. */
export function isFileGone(
  scan: WatchScan,
  path: string,
  { sourceId }: { sourceId?: string }
): boolean {
  if (!sourceId) {
    return isGone(scan, path)
  }
  const now = scan.sources.get(path)
  return !scan.kept.has(sourceId) && (now ? now !== sourceId : isGone(scan, path))
}

export const isGone = (scan: WatchScan, path: string): boolean =>
  !scan.present.has(path) && !scan.unread.some((folder) => path.startsWith(`${folder}/`))
