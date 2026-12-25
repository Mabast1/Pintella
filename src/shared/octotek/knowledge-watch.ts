// OctoTEK: watched folders: folders on this computer or in Google Drive that Knowledge keeps itself
// current from.
import type { KbImportPreview } from './knowledge-imports'
import type { KbLibraryScope } from './knowledge'

/** Which sync app looks after a folder, told from its path; `null` for a plain folder. */
export type KbWatchProvider = 'google-drive' | 'onedrive' | null

export type KbWatchState =
  /** Added or changed, and its turn has not come yet. */
  | 'pending'
  | 'checking'
  | 'current'
  | 'paused'
  /** The folder is not on this computer right now, for example while the sync app is closed. */
  | 'folder_missing'
  /** Many files went away at once: nothing is removed until the person says so. */
  | 'confirm_removal'
  /** The folder it fills in Knowledge was deleted or moved to the Trash. */
  | 'target_gone'
  /** Another account is signed in, or nobody. */
  | 'signed_out'
  /** Stopped by the person: its files are being taken out of Knowledge. */
  | 'ending'
  /** Stopped by `error`; tried again at the next check. */
  | 'error'

export type KbWatchProblem = { path: string; reason: string }

/** What to keep current from. `trail` are the Drive folders above it, top first. */
export type KbWatchSource =
  | { kind: 'folder'; path: string }
  | { kind: 'drive'; folderId: string; account: string; trail: { id: string; name: string }[] }

export type KbWatchedFolder = {
  id: string
  /** Where it is, to read: a path on this computer, or the way to it in Google Drive. */
  path: string
  /** Set when it is pulled from Google Drive with this account, not read on this computer. */
  drive: { account: string; url: string } | null
  name: string
  provider: KbWatchProvider
  scope: KbLibraryScope
  /** The folder in Knowledge that was picked; the watched folder is made again inside it. */
  targetId: string
  targetName: string
  orgId: string
  orgName: string | null
  state: KbWatchState
  error: string | null
  /** Files Knowledge holds from this folder. */
  files: number
  /** While checking: how many of the changed files are done. */
  progress: { done: number; total: number } | null
  /** Files that went away and wait for the person's answer. */
  removalCount: number
  problemCount: number
  problems: KbWatchProblem[]
  lastCheckedAt: number | null
  lastChangedAt: number | null
}

/** What watching a folder would do, shown before anything is uploaded. */
export type KbWatchPreview = {
  name: string
  preview: KbImportPreview
  provider: KbWatchProvider
  /** Files that are not stored on this computer yet; reading them downloads them. */
  onlineOnly: number
}

export const KB_WATCH_MAX_FOLDERS = 10
export const KB_WATCH_MAX_PROBLEMS = 50

/** Refusals of a folder that cannot be watched. */
export const KB_WATCH_ALREADY = 'watch_already'
export const KB_WATCH_OVERLAPS = 'watch_overlaps'
export const KB_WATCH_TOO_MANY = 'watch_too_many'
/** Stopped, but what it brought is not known any more, so a person has to remove it. */
export const KB_WATCH_LIST_LOST = 'watch_list_lost'

/** What Google Drive for desktop writes in place of its own document types. */
const GOOGLE_LINK_FILE =
  /\.(gdoc|gsheet|gslides|gdraw|gform|gmap|gsite|gscript|gjam|glink|gtable|gvid)$/i

export const isGoogleLinkFile = (name: string): boolean => GOOGLE_LINK_FILE.test(name)

export function kbWatchProvider(path: string): KbWatchProvider {
  const parts = path.split(/[\\/]+/)
  // macOS: ~/Library/CloudStorage/GoogleDrive-<email> and OneDrive-<organization>.
  // Windows: G:\My Drive, G:\Shared drives, C:\Users\<name>\OneDrive - <organization>.
  if (
    parts.some((part) => /^(GoogleDrive-.*|Google Drive)$/i.test(part)) ||
    /^[A-Za-z]:[\\/](My Drive|Shared drives|\.shortcut-targets-by-id)([\\/]|$)/i.test(path)
  ) {
    return 'google-drive'
  }
  return parts.some((part) => /^OneDrive( - .*|-.*)?$/i.test(part)) ? 'onedrive' : null
}

/** True when the page should point at a folder, because it waits for the person. */
export const kbWatchNeedsPerson = (folder: Pick<KbWatchedFolder, 'state' | 'error'>): boolean =>
  folder.state === 'confirm_removal' ||
  folder.state === 'target_gone' ||
  folder.state === 'folder_missing' ||
  (folder.state === 'error' && folder.error !== 'network_error')
