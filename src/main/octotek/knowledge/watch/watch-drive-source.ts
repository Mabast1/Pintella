// OctoTEK: a watched folder in Google Drive, read through Google's gateway as the person. It answers
// the same questions as a folder on this computer, so both are kept current by the same check.
import { extname } from 'node:path'
import { KB_MAX_FILE_BYTES, kbMimeForName } from '../../../../shared/octotek/knowledge'
import {
  downloadDriveFile,
  DRIVE_FOLDER_MIME,
  driveEntry,
  driveTree,
  DriveTroubleError,
  type DriveEntry
} from '../../../google/google-drive-gateway'
import { DriveGatewayError } from '../../../google/google-drive-gateway-call'
import { countImportFile, IMPORT_LIMITS, ImportSourceError } from '../import-folder-source'
import type { WatchRead } from './watch-file-reader'
import {
  byPath,
  emptyWatchScan,
  isIgnoredWatchName,
  leftOutReason,
  MAX_WATCH_DEPTH,
  type WatchedFile,
  type WatchScan
} from './watch-scan'
import type { WatchIndex } from './watch-state'

export type DriveSource = { folderId: string; account: string }
export type DriveCalls = {
  entry: typeof driveEntry
  tree: typeof driveTree
  download: typeof downloadDriveFile
}
const LIVE: DriveCalls = { entry: driveEntry, tree: driveTree, download: downloadDriveFile }

/** How the page writes the top of a person's Drive. */
export const DRIVE_ROOT_NAME = 'Google Drive'

const OFFICE = 'application/vnd.openxmlformats-officedocument'
const SHORTCUT = 'application/vnd.google-apps.shortcut'
/** Google's own document types hold no file; they are exported to the matching Office type. */
const EXPORTS: Record<string, { extension: string; mime: string }> = {
  'application/vnd.google-apps.document': {
    extension: '.docx',
    mime: `${OFFICE}.wordprocessingml.document`
  },
  'application/vnd.google-apps.spreadsheet': {
    extension: '.xlsx',
    mime: `${OFFICE}.spreadsheetml.sheet`
  },
  'application/vnd.google-apps.presentation': {
    extension: '.pptx',
    mime: `${OFFICE}.presentationml.presentation`
  }
}
const isGoogleType = (mime: string): boolean => mime.startsWith('application/vnd.google-apps.')
const exportOf = (entry: DriveEntry) =>
  Object.hasOwn(EXPORTS, entry.mimeType) ? EXPORTS[entry.mimeType] : null

/** Files that a listing left out are asked about one by one, up to this many in one check. */
const MAX_LOOKUPS = 100
const MAX_WAY = 50
// oxlint-disable-next-line no-control-regex -- control characters are taken out of names on purpose
const NOT_IN_NAMES = /[\u0000-\u001f\u007f/\\]/g

/** A Drive title as a file name: Drive allows slashes, and names without an ending. */
export function driveFileName(entry: DriveEntry): string {
  const title = entry.title.normalize('NFC').replace(NOT_IN_NAMES, '_').trim() || 'Untitled'
  const exported = exportOf(entry)
  if (exported) {
    return title.toLowerCase().endsWith(exported.extension) ? title : title + exported.extension
  }
  const extension = entry.fileExtension
  const missing = entry.mimeType !== DRIVE_FOLDER_MIME && extension && !kbMimeForName(title)
  return missing && extname(title).toLowerCase() !== `.${extension.toLowerCase()}`
    ? `${title}.${extension}`
    : title
}

/** Drive allows several files of one name in a folder; the later ones get a number. */
function freeName(name: string, taken: Set<string>, isFolder: boolean): string {
  const end = isFolder ? '' : extname(name)
  const stem = end ? name.slice(0, -end.length) : name
  let free = name
  for (let count = 2; taken.has(free.toLowerCase()); count += 1) {
    free = `${stem} (${count})${end}`
  }
  taken.add(free.toLowerCase())
  return free
}

const stampOf = (entry: DriveEntry): { size: number; mtimeMs: number } => ({
  size: Number(entry.fileSize ?? 0) || 0,
  mtimeMs: Date.parse(entry.modifiedTime ?? '') || 0
})

function sourceError(error: unknown): unknown {
  if (error instanceof DriveTroubleError) {
    return new ImportSourceError(`drive_${error.trouble.state}`)
  }
  return error instanceof DriveGatewayError ? new ImportSourceError(error.code) : error
}

/** The folders down to this one, top first; null when it is deleted or not shared with the person. */
export async function driveFolderWay(
  source: DriveSource,
  calls: DriveCalls = LIVE
): Promise<{ id: string; name: string }[] | null> {
  const way: { id: string; name: string }[] = []
  try {
    for (let id: string | undefined = source.folderId; id && way.length < MAX_WAY;) {
      const entry: DriveEntry | null = await calls.entry(source.account, id)
      if (entry?.mimeType !== DRIVE_FOLDER_MIME) {
        // A folder above it that the person cannot open is where the way starts.
        break
      }
      way.unshift({ id, name: driveFileName(entry) })
      id = entry.parentId
    }
  } catch (error) {
    throw sourceError(error)
  }
  return way.length > 0 ? way : null
}

/** Null when the folder is deleted or not shared with the person any more. */
export async function scanDriveFolder(
  source: DriveSource,
  index: Pick<WatchIndex, 'files'>,
  calls: DriveCalls = LIVE
): Promise<WatchScan | null> {
  try {
    const root = await calls.entry(source.account, source.folderId)
    if (!root) {
      return null
    }
    const listed = { files: 0, bytes: 0 }
    const entries = await calls.tree(source.account, source.folderId, (page) => {
      page
        .filter((entry) => entry.mimeType !== DRIVE_FOLDER_MIME)
        .forEach(() => countImportFile(listed, 0, IMPORT_LIMITS))
    })
    const scan = emptyWatchScan()
    const folders = placeEntries(scan, source.folderId, entries)
    const totals = { files: 0, bytes: 0 }
    scan.files.forEach((file) => countImportFile(totals, file.size, IMPORT_LIMITS))
    await askAboutMissing(scan, source, index, entries, folders, calls)
    scan.files.sort(byPath)
    scan.problems.sort(byPath)
    return scan
  } catch (error) {
    throw sourceError(error)
  }
}

/** Gives every entry its path from the watched folder down. Answers the ids of the folders. */
function placeEntries(
  scan: WatchScan,
  rootId: string,
  entries: readonly DriveEntry[]
): Set<string> {
  const children = new Map<string, DriveEntry[]>()
  for (const entry of entries) {
    const siblings = children.get(entry.parentId ?? '') ?? []
    siblings.push(entry)
    children.set(entry.parentId ?? '', siblings)
  }
  const folders = new Set([rootId])
  const pending = [{ id: rootId, path: '', depth: 1 }]
  while (pending.length > 0) {
    const { id, path, depth } = pending.pop()!
    const taken = new Set<string>()
    // The oldest keeps the plain name, so a later twin does not rename it.
    const inside = (children.get(id) ?? []).sort(
      (a, b) => a.createdTime.localeCompare(b.createdTime) || a.id.localeCompare(b.id)
    )
    for (const entry of inside) {
      const isFolder = entry.mimeType === DRIVE_FOLDER_MIME
      const plain = driveFileName(entry)
      if (isIgnoredWatchName(plain)) {
        continue
      }
      const name = freeName(plain, taken, isFolder)
      const childPath = path ? `${path}/${name}` : name
      scan.present.add(childPath)
      scan.sources.set(childPath, entry.id)
      if (isFolder) {
        if (folders.has(entry.id)) {
          continue
        }
        folders.add(entry.id)
        if (depth >= MAX_WATCH_DEPTH) {
          scan.unread.push(childPath)
          scan.problems.push({ path: childPath, reason: 'too_deep' })
        } else {
          pending.push({ id: entry.id, path: childPath, depth: depth + 1 })
        }
        continue
      }
      placeFile(scan, childPath, entry)
    }
  }
  return folders
}

function placeFile(scan: WatchScan, path: string, entry: DriveEntry): void {
  const { size, mtimeMs } = stampOf(entry)
  // The size of a Google document is not the size of its export.
  const checkedSize = exportOf(entry) ? 1 : size
  const reason =
    entry.mimeType === SHORTCUT
      ? 'link'
      : isGoogleType(entry.mimeType) && !exportOf(entry)
        ? 'unsupported_type'
        : leftOutReason(path, checkedSize)
  if (reason) {
    scan.problems.push({ path, reason })
    return
  }
  scan.files.push({
    path,
    file: entry.id,
    size,
    mtimeMs,
    onlineOnly: false,
    sourceId: entry.id,
    exportMime: exportOf(entry)?.mime
  })
}

/** Google's listing can lag behind; a file it leaves out counts as gone only when Google says so. */
async function askAboutMissing(
  scan: WatchScan,
  source: DriveSource,
  index: Pick<WatchIndex, 'files'>,
  entries: readonly DriveEntry[],
  folders: ReadonlySet<string>,
  calls: DriveCalls
): Promise<void> {
  const listed = new Set(entries.map((entry) => entry.id))
  const placed = new Set(scan.sources.values())
  /** Whether a folder lies in the watched one; undefined when that could not be found out. */
  const inside = new Map<string, boolean>([...folders].map((id) => [id, true]))
  let lookups = 0
  const ask = async (id: string): Promise<DriveEntry | null | undefined> => {
    lookups += 1
    return lookups > MAX_LOOKUPS ? undefined : calls.entry(source.account, id)
  }
  const isInside = async (folderId: string | undefined): Promise<boolean | undefined> => {
    const way: string[] = []
    let answer: boolean | undefined
    for (let id = folderId; ;) {
      // No parent, or one the person cannot open: not in a folder that they can.
      answer = id === undefined || way.includes(id) ? false : inside.get(id)
      if (id === undefined || answer !== undefined) {
        break
      }
      way.push(id)
      const folder = await ask(id)
      if (folder === undefined) {
        return undefined
      }
      id = folder?.parentId
    }
    way.forEach((id) => inside.set(id, answer === true))
    return answer
  }
  for (const { sourceId } of Object.values(index.files)) {
    if (!sourceId || placed.has(sourceId)) {
      continue
    }
    // Listed but not placed: the listing left out a folder on the way to it.
    const entry = listed.has(sourceId) ? undefined : await ask(sourceId)
    if (entry === undefined || (entry && (await isInside(entry.parentId)) !== false)) {
      scan.kept.add(sourceId)
    }
  }
}

/** The bytes as Google has them now, marked with the date of the listing: a later edit is a new one. */
export async function readDriveFile(
  source: DriveSource,
  file: WatchedFile,
  calls: DriveCalls = LIVE
): Promise<WatchRead> {
  try {
    const bytes = await calls.download(source.account, file.file, file.exportMime ?? null)
    if (bytes.byteLength === 0) {
      return { kind: 'refused', reason: 'empty_file' }
    }
    if (bytes.byteLength > KB_MAX_FILE_BYTES) {
      return { kind: 'refused', reason: 'too_large' }
    }
    return { kind: 'read', bytes, size: file.size, mtimeMs: file.mtimeMs }
  } catch (error) {
    if (error instanceof DriveGatewayError) {
      if (error.code === 'refused') {
        return { kind: 'refused', reason: 'drive_refused' }
      }
      // Deleted or unshared since the listing; the next one knows.
      return error.code === 'not_found'
        ? { kind: 'changing' }
        : { kind: 'stopped', reason: error.code }
    }
    const known = sourceError(error)
    if (known instanceof ImportSourceError) {
      return { kind: 'stopped', reason: known.code }
    }
    throw error
  }
}
