// OctoTEK: Google Drive as the Knowledge page sees it: folders to pull from, and live search results,
// which are never saved.

export type KbDriveFile = {
  id: string
  title: string
  mimeType: string
  /** Some text of the file, as Google picks it. */
  snippet: string
  owner: string | null
  modifiedTime: string | null
  url: string | null
}

/** Why Google Drive cannot be asked right now. */
export type KbDriveTrouble =
  /** No Google account on this computer has Drive. */
  | { state: 'not_connected' }
  /** Google ended the sign-in, or Drive was not allowed at sign-in. */
  | { state: 'reconnect'; account: string }
  /** The Google project of this sign-in does not have the Drive gateway turned on. */
  | { state: 'gateway_off'; account: string; enableUrl: string }
  /** The company's Google admin does not allow it. */
  | { state: 'blocked'; account: string }

export type KbDriveAnswer =
  | { state: 'ready'; account: string; files: KbDriveFile[] }
  | KbDriveTrouble

export type KbDriveFolder = { id: string; name: string; owner: string | null }

/** The folders inside one folder, or the folders found by name or link anywhere the person can see. */
export type KbDriveFolders =
  | { state: 'ready'; account: string; folders: KbDriveFolder[]; more: boolean }
  | KbDriveTrouble

export type KbDriveFolderQuery = { parentId: string | null } | { text: string }

const DRIVE_ID = /^[A-Za-z0-9_-]{10,128}$/
export const isDriveId = (value: string): boolean => DRIVE_ID.test(value)

/** The folder a pasted Drive link points to. */
export function driveFolderIdOfLink(text: string): string | null {
  const value = text.trim()
  if (!isDriveFileUrl(value)) {
    return null
  }
  const id = /\/folders\/([^/]+)/.exec(new URL(value).pathname)?.[1]
  return id && isDriveId(id) ? id : null
}

/** Only pages of Google Docs and Drive are opened from a result. */
export function isDriveFileUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      (url.hostname === 'docs.google.com' || url.hostname === 'drive.google.com')
    )
  } catch {
    return false
  }
}
