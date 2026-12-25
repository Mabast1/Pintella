// OctoTEK: what Knowledge asks Google Drive: a live search, the folders to pick from, everything
// under one folder, and a file's bytes. Search answers are never written to disk or kept.
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  driveFolderIdOfLink,
  isDriveFileUrl,
  type KbDriveAnswer,
  type KbDriveFolder,
  type KbDriveFolderQuery,
  type KbDriveFolders,
  type KbDriveTrouble
} from '../../shared/octotek/knowledge-drive'
import type { GoogleTokenDeps } from './google-account-tokens'
import {
  callDrive,
  driveAccount,
  DriveGatewayError,
  type DriveCallAnswer
} from './google-drive-gateway-call'

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder'
const RESULTS = 10
const PAGE = 100
const SNIPPET_MAX_CHARS = 600
const DOWNLOAD_TIMEOUT_MS = 2 * 60_000

const FileSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    title: z.string().default(''),
    mimeType: z.string().default(''),
    contentSnippet: z.string().default(''),
    owner: z.string().optional(),
    createdTime: z.string().default(''),
    modifiedTime: z.string().optional(),
    parentId: z.string().optional(),
    fileSize: z.string().optional(),
    fileExtension: z.string().optional(),
    trashed: z.boolean().default(false),
    viewUrl: z.string().optional()
  })
)
const PageSchema = lazyZodSchema(() =>
  z.object({ files: z.array(FileSchema).default([]), nextPageToken: z.string().optional() })
)
const DownloadSchema = lazyZodSchema(() => z.object({ content: z.string() }))

export type DriveEntry = z.infer<typeof FileSchema>
type Options = { deps?: GoogleTokenDeps }

/** Raised when the person has to do something first: connect, sign in again, or turn the gateway on. */
export class DriveTroubleError extends Error {
  constructor(readonly trouble: KbDriveTrouble) {
    super(trouble.state)
    this.name = 'DriveTroubleError'
  }
}

const quoted = (words: string): string =>
  `'${words.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`

function granted(answer: DriveCallAnswer): { value: unknown; blob: string | null } {
  if (!answer.ok) {
    throw new DriveTroubleError(answer.trouble)
  }
  return answer
}

function read<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new DriveGatewayError('server_error')
  }
  return parsed.data
}

async function page(
  email: string,
  args: Record<string, unknown>,
  options: Options
): Promise<{ files: DriveEntry[]; nextPageToken?: string }> {
  const { value } = granted(await callDrive(email, 'search_files', args, options))
  // An empty object is Google's way of saying nothing matched.
  return read(PageSchema, value)
}

/** Runs a question from the page with the account to ask, and turns trouble into an answer. */
async function withAccount<T>(
  ask: (email: string) => Promise<T>,
  pick: () => Promise<string | null>
): Promise<T | KbDriveTrouble> {
  const email = await pick()
  if (!email) {
    return { state: 'not_connected' }
  }
  try {
    return await ask(email)
  } catch (error) {
    if (error instanceof DriveTroubleError) {
      return error.trouble
    }
    throw error
  }
}

/** Files in the person's Drive that match, best first, read from Google at this moment. */
export function searchDriveLive(
  query: string,
  options: Options = {},
  pick: typeof driveAccount = driveAccount
): Promise<KbDriveAnswer> {
  return withAccount<KbDriveAnswer>(async (account) => {
    const found = await page(
      account,
      {
        query: `fullText contains ${quoted(query)} and mimeType != '${DRIVE_FOLDER_MIME}'`,
        pageSize: RESULTS,
        snippetVerbosity: 'BRIEF'
      },
      options
    )
    return {
      state: 'ready',
      account,
      files: found.files.map((file) => ({
        id: file.id,
        title: file.title,
        mimeType: file.mimeType,
        snippet: file.contentSnippet.replace(/\s+/g, ' ').trim().slice(0, SNIPPET_MAX_CHARS),
        owner: file.owner ?? null,
        modifiedTime: file.modifiedTime ?? null,
        url: file.viewUrl && isDriveFileUrl(file.viewUrl) ? file.viewUrl : null
      }))
    }
  }, pick)
}

/** Folders to pick from: inside a folder (My Drive at the top), by name, or the one a link names. */
export function listDriveFolders(
  asked: KbDriveFolderQuery,
  options: Options = {},
  pick: typeof driveAccount = driveAccount
): Promise<KbDriveFolders> {
  const folderOf = (file: DriveEntry): KbDriveFolder => ({
    id: file.id,
    name: file.title,
    owner: file.owner ?? null
  })
  return withAccount<KbDriveFolders>(async (account) => {
    const linked = 'text' in asked ? driveFolderIdOfLink(asked.text) : null
    if (linked) {
      const file = await driveEntry(account, linked, options)
      const folders = file?.mimeType === DRIVE_FOLDER_MIME ? [folderOf(file)] : []
      return { state: 'ready', account, folders, more: false }
    }
    const where =
      'text' in asked
        ? `title contains ${quoted(asked.text)}`
        : `parentId = ${quoted(asked.parentId ?? 'root')}`
    const found = await page(
      account,
      {
        query: `${where} and mimeType = '${DRIVE_FOLDER_MIME}'`,
        pageSize: PAGE,
        excludeContentSnippets: true
      },
      options
    )
    const folders = found.files.map(folderOf).sort((a, b) => a.name.localeCompare(b.name))
    return { state: 'ready', account, folders, more: found.nextPageToken !== undefined }
  }, pick)
}

/** One file or folder; null when it is deleted or not shared with the person any more. */
export async function driveEntry(
  email: string,
  id: string,
  options: Options = {}
): Promise<DriveEntry | null> {
  try {
    const answer = await callDrive(
      email,
      'get_file_metadata',
      { fileId: id, excludeContentSnippets: true },
      options
    )
    const entry = read(FileSchema, granted(answer).value)
    return entry.trashed ? null : entry
  } catch (error) {
    if (error instanceof DriveGatewayError && error.code === 'not_found') {
      return null
    }
    throw error
  }
}

/** Everything under a folder, at any depth. `onPage` may stop a listing that gets too long. */
export async function driveTree(
  email: string,
  folderId: string,
  onPage: (entries: readonly DriveEntry[]) => void = () => {},
  options: Options = {}
): Promise<DriveEntry[]> {
  // Google may repeat an entry on the next page.
  const entries = new Map<string, DriveEntry>()
  const used = new Set<string>()
  let pageToken: string | undefined
  do {
    const found = await page(
      email,
      {
        query: `${quoted(folderId)} in ancestors`,
        pageSize: PAGE,
        excludeContentSnippets: true,
        ...(pageToken ? { pageToken } : {})
      },
      options
    )
    const fresh = found.files.filter((file) => !entries.has(file.id) && !file.trashed)
    fresh.forEach((file) => entries.set(file.id, file))
    onPage(fresh)
    pageToken = found.nextPageToken
    if (pageToken && used.has(pageToken)) {
      // Going around in circles: half a listing would look like deleted files.
      throw new DriveGatewayError('server_error')
    }
    used.add(pageToken ?? '')
  } while (pageToken)
  return [...entries.values()]
}

/** A file's bytes; Google's own document types are exported to `exportMimeType`. */
export async function downloadDriveFile(
  email: string,
  fileId: string,
  exportMimeType: string | null,
  options: Options = {}
): Promise<Buffer> {
  const { value, blob } = granted(
    await callDrive(
      email,
      'download_file_content',
      { fileId, ...(exportMimeType ? { exportMimeType } : {}) },
      { ...options, timeoutMs: DOWNLOAD_TIMEOUT_MS }
    )
  )
  return Buffer.from(blob ?? read(DownloadSchema, value).content, 'base64')
}
