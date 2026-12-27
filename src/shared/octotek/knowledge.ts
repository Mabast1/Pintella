// OctoTEK: the organization knowledge base as the app sees it. Shapes match octotek-cloud/knowledge/README.md.

/** `organization` is the one the person is working in; `private` is always their own library. */
export type KbLibraryScope = 'organization' | 'private'
export type KbItemKind = 'department' | 'folder' | 'file'
export type KbLevel = 'viewer' | 'editor' | 'manager'
export type KbAccessMode = 'inherited' | 'shared' | 'restricted'
export type KbVersionStatus =
  | 'uploading'
  | 'queued'
  | 'processing'
  | 'ready'
  | 'failed'
  | 'superseded'

export type KbFileVersion = {
  id: string
  versionNo: number
  bytes: number
  mime: string | null
  extension: string | null
  originalName: string | null
  status: KbVersionStatus
  /** Why reading failed, e.g. no_text for a scanned PDF. */
  errorCode: string | null
  pages: number | null
  chunkCount: number | null
  createdAt: string
  readyAt: string | null
}

export type KbItem = {
  id: string
  orgId: string
  parentId: string | null
  kind: KbItemKind
  name: string
  /** The signed-in person's own level on it; null when they see it only through oversight. */
  level: KbLevel | null
  access: KbAccessMode
  open: boolean
  status: string
  trashedAt: string | null
  createdAt: string
  updatedAt: string
  file: KbFileVersion | null
  currentVersionId: string | null
  /** The folders above it that the person can see, outermost first; only on a single-item read. */
  path?: string[]
}

export type KbSearchResult = {
  chunkId: string
  itemId: string
  title: string
  path: string[]
  heading: string | null
  pageFrom: number | null
  pageTo: number | null
  chunkIndex: number
  sectionIndex: number | null
  content: string
  score: number
  similarity: number | null
  byMeaning: boolean
  byKeyword: boolean
  versionNo: number
  updatedAt: string
}

export type KbSearchAnswer = {
  results: KbSearchResult[]
  /** True when the meaning search was down and only keywords were used. */
  keywordsOnly: boolean
}

export type KbPassage = {
  chunkIndex: number
  heading: string | null
  pageFrom: number | null
  pageTo: number | null
  content: string
}

export type KbSection = { itemId: string; title: string; path: string[]; passages: KbPassage[] }

export type KbPrincipalType = 'user' | 'group' | 'everyone'

export type KbAccessEntry = {
  principalType: KbPrincipalType
  principalId: string | null
  email: string | null
  /** Set for a group only; missing from a service that has no groups yet. */
  name?: string | null
  memberCount?: number | null
  level: KbLevel
  inherited: boolean
  fromItemId: string | null
  fromItemName: string | null
}

export type KbAccess = { itemId: string; access: KbAccessMode; entries: KbAccessEntry[] }

export type KbUsage = {
  storageBytes: number
  documents: number
  passages: number
  storageLimitBytes: number | null
  documentLimit: number | null
  maxFileBytes: number
}

/** What a move would do, asked before moving across an access boundary. */
export type KbMovePreview = {
  /** True when the move changes who can see the item. */
  accessChanges: boolean
  before: KbAccessEntry[]
  after: KbAccessEntry[]
  /** Who really gets and loses access, counting groups and everyone; an older service omits them. */
  gains?: KbAccessEntry[]
  losses?: KbAccessEntry[]
}

const entryKey = (entry: KbAccessEntry): string =>
  `${entry.principalType}:${entry.principalId ?? ''}`

/** Who a move gives access to and takes it from; without the service's answer, by list entry. */
export function kbMoveChanges(preview: KbMovePreview): {
  gains: KbAccessEntry[]
  losses: KbAccessEntry[]
} {
  const before = new Set(preview.before.map(entryKey))
  const after = new Set(preview.after.map(entryKey))
  return {
    gains: preview.gains ?? preview.after.filter((entry) => !before.has(entryKey(entry))),
    losses: preview.losses ?? preview.before.filter((entry) => !after.has(entryKey(entry)))
  }
}

/** One person in the organization, for picking who to share with. */
export type KbPerson = { userId: string; email: string | null; name: string | null; role: string }

export type KbStatus = {
  /** False when this build has no OctoTEK sign-in or the service has knowledge turned off. */
  available: boolean
  signedIn: boolean
  orgId: string | null
  orgName: string | null
  /** True for the person's own private library, where sharing does not exist. */
  personal: boolean
  role: string | null
  maxFileBytes: number | null
  /** What this version of the service adds; missing means it has none. */
  features?: KbFeatures
}

export type KbFeatures = {
  groups: boolean
  imports: boolean
  /** Items are deleted for good after 30 days in the trash. */
  trashExpires: boolean
}

export const kbHasFeature = (
  status: Pick<KbStatus, 'features'> | null | undefined,
  feature: keyof KbFeatures
): boolean => status?.features?.[feature] === true

/** Refusal codes come from the service (octotek-cloud/knowledge/src/errors.ts) plus these local ones. */
export type KbLocalError =
  | 'not_available'
  | 'not_signed_in'
  | 'no_organization'
  | 'network_error'
  | 'server_error'
  | 'file_unreadable'
  | 'file_too_large'
  | 'canceled'

export type KbResult<T> = { ok: true; value: T } | { ok: false; error: string }

export type KbFailure = { ok: false; error: string }

const kbFailure = (error: KbLocalError): KbFailure => ({ ok: false, error })

/** The refusal for a call that broke before the service could answer. */
export const kbServerError = (): KbFailure => kbFailure('server_error')

/** The refusal where knowledge does not run, such as the browser fallback. */
export const kbNotAvailable = (): KbFailure => kbFailure('not_available')

export type KbUploadResult = { item: KbItem; version: KbFileVersion }

export const KB_FILE_EXTENSIONS = [
  'pdf',
  'docx',
  'pptx',
  'xlsx',
  'csv',
  'html',
  'htm',
  'md',
  'markdown',
  'txt'
] as const

export const KB_MAX_FILE_BYTES = 25 * 1024 * 1024

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  html: 'text/html',
  htm: 'text/html',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain'
}

export function kbFileExtension(name: string): string | null {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : null
}

/** The type to announce for a file name; null when the service does not read that kind. */
export function kbMimeForName(name: string): string | null {
  const extension = kbFileExtension(name)
  return extension ? (MIME_BY_EXTENSION[extension] ?? null) : null
}

/** Where a passage comes from, as one line a person or a colleague can cite. */
export function kbSourceLine(
  result: Pick<KbSearchResult, 'title' | 'path' | 'heading' | 'pageFrom' | 'pageTo'>
): string {
  // The path holds the folders above the file, not the file's own name.
  const folder = result.path.join(' / ')
  const unit = { pptx: 'slide', xlsx: 'sheet' }[kbFileExtension(result.title) ?? ''] ?? 'page'
  const page =
    result.pageFrom === null
      ? ''
      : result.pageTo !== null && result.pageTo !== result.pageFrom
        ? `, ${unit}s ${result.pageFrom}-${result.pageTo}`
        : `, ${unit} ${result.pageFrom}`
  const heading = result.heading ? `, "${result.heading}"` : ''
  return `${folder ? `${folder} / ` : ''}${result.title}${page}${heading}`
}
