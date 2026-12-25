// OctoTEK: lists and reads the files of a folder picked for import. Links are never followed.
import type { Dirent } from 'node:fs'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { KB_MAX_FILE_BYTES } from '../../../shared/octotek/knowledge'
import {
  KB_IMPORT_MAX_FILES,
  KB_IMPORT_MAX_TOTAL_BYTES,
  KB_IMPORT_PATH_MAX_LENGTH,
  KB_IMPORT_TOO_BIG,
  KB_IMPORT_TOO_MANY_FILES,
  type KbImportLocalSkip
} from '../../../shared/octotek/knowledge-imports'

export class ImportSourceError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'ImportSourceError'
  }
}

export type ImportLimits = { maxFiles: number; maxTotalBytes: number }
export const IMPORT_LIMITS: ImportLimits = {
  maxFiles: KB_IMPORT_MAX_FILES,
  maxTotalBytes: KB_IMPORT_MAX_TOTAL_BYTES
}

export type ImportSkip = { path: string; reason: KbImportLocalSkip }
export type FolderEntry = { path: string; bytes: number; file: string }
export type FolderListing = { root: string; entries: FolderEntry[]; skipped: ImportSkip[] }

const MAX_DEPTH = 64

/** Folders whose whole content the service would ignore; not worth walking. */
export const isHiddenImportFolder = (name: string): boolean =>
  name.startsWith('.') || name === '__MACOSX'

/**
 * What a folder holds under a name. Windows may list what OneDrive keeps online as a link, though
 * it is an ordinary file or folder, so a link is looked at once more before it is taken for one.
 */
export async function entryKind(
  entry: Dirent,
  path: string
): Promise<'file' | 'folder' | 'link' | null> {
  const seen = entry.isSymbolicLink() ? await lstat(path).catch(() => entry) : entry
  return seen.isSymbolicLink()
    ? 'link'
    : seen.isDirectory()
      ? 'folder'
      : seen.isFile()
        ? 'file'
        : null
}

/** Adds a file to a listing, or stops the listing when the source is too big to import. */
export function countImportFile(
  totals: { files: number; bytes: number },
  bytes: number,
  limits: ImportLimits
): void {
  totals.files += 1
  totals.bytes += bytes
  if (totals.files > limits.maxFiles) {
    throw new ImportSourceError(KB_IMPORT_TOO_MANY_FILES)
  }
  if (totals.bytes > limits.maxTotalBytes) {
    throw new ImportSourceError(KB_IMPORT_TOO_BIG)
  }
}

/**
 * Every file under a folder, as paths with `/` whatever the system uses. `prefix` is put in
 * front of each path, so the picked folder itself is made again in the knowledge base.
 */
export async function listImportFolder(
  folder: string,
  prefix: string,
  limits: ImportLimits = IMPORT_LIMITS
): Promise<FolderListing> {
  // An absolute path lets Windows read past its 260 character limit.
  const root = resolve(folder)
  const top = await lstat(root).catch(() => null)
  if (!top?.isDirectory()) {
    throw new ImportSourceError('file_unreadable')
  }
  const entries: FolderEntry[] = []
  const skipped: ImportSkip[] = []
  const totals = { files: 0, bytes: 0 }
  const pending: { dir: string; path: string; depth: number }[] = [
    { dir: root, path: prefix, depth: 0 }
  ]
  while (pending.length > 0) {
    const { dir, path, depth } = pending.pop()!
    const children = await readdir(dir, { withFileTypes: true }).catch(() => null)
    if (!children) {
      continue
    }
    const folders: typeof pending = []
    for (const child of children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      // macOS hands out decomposed names; the service compares them as written.
      const name = child.name.normalize('NFC')
      const childPath = path ? `${path}/${name}` : name
      const file = join(dir, child.name)
      const kind = await entryKind(child, file)
      if (kind === 'link') {
        skipped.push({ path: childPath, reason: 'link' })
      } else if (kind === 'folder') {
        if (!isHiddenImportFolder(name) && depth < MAX_DEPTH) {
          folders.push({ dir: file, path: childPath, depth: depth + 1 })
        }
      } else if (kind === 'file') {
        const info = await lstat(file).catch(() => null)
        if (!info?.isFile()) {
          continue
        }
        if (childPath.length > KB_IMPORT_PATH_MAX_LENGTH) {
          skipped.push({ path: childPath, reason: 'name_invalid' })
          continue
        }
        countImportFile(totals, info.size, limits)
        entries.push({ path: childPath, bytes: info.size, file })
      }
    }
    // Reversed, so folders come off the stack in name order.
    pending.push(...folders.toReversed())
  }
  return { root, entries, skipped }
}

/** The bytes of one listed file; null when it changed into something that must not be read. */
export async function readImportFolderFile(root: string, file: string): Promise<Buffer | null> {
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.size > KB_MAX_FILE_BYTES || info.size === 0) {
      return null
    }
    // A folder on the way may have been swapped for a link since the listing.
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(file)])
    const inside = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`
    if (!realFile.startsWith(inside)) {
      return null
    }
    return await readFile(realFile)
  } catch {
    return null
  }
}
