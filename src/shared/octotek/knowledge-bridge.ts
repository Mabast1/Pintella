// OctoTEK: what the Knowledge page may ask the main process, and the channel each call travels on.
import type {
  KbAccess,
  KbItem,
  KbLevel,
  KbLibraryScope,
  KbMovePreview,
  KbPerson,
  KbPrincipalType,
  KbResult,
  KbSearchAnswer,
  KbStatus,
  KbUploadResult,
  KbUsage
} from './knowledge'
import type {
  KbGroup,
  KbImportGroup,
  KbImportJob,
  KbImportPreview,
  KbImportReportRow,
  KbImportSource,
  KbImportSourceKind
} from './knowledge-imports'
import type { KbDriveAnswer, KbDriveFolderQuery, KbDriveFolders } from './knowledge-drive'
import type { KbSourceDocument } from './knowledge-sources'
import type { KbWatchedFolder, KbWatchPreview, KbWatchSource } from './knowledge-watch'

export const OCTOTEK_KNOWLEDGE_IPC_CHANNELS = [
  'octotekKnowledge:status',
  'octotekKnowledge:list',
  'octotekKnowledge:sharedWithMe',
  'octotekKnowledge:usage',
  'octotekKnowledge:get',
  'octotekKnowledge:createFolder',
  'octotekKnowledge:rename',
  'octotekKnowledge:previewMove',
  'octotekKnowledge:move',
  'octotekKnowledge:trash',
  'octotekKnowledge:restore',
  'octotekKnowledge:remove',
  'octotekKnowledge:access',
  'octotekKnowledge:share',
  'octotekKnowledge:unshare',
  'octotekKnowledge:restrict',
  'octotekKnowledge:inherit',
  'octotekKnowledge:people',
  'octotekKnowledge:search',
  'octotekKnowledge:chooseFiles',
  'octotekKnowledge:upload',
  'octotekKnowledge:download',
  'octotekKnowledge:preview',
  'octotekKnowledge:passage',
  'octotekKnowledge:groups',
  'octotekKnowledge:openGroupsConsole',
  'octotekKnowledge:chooseImportSource',
  'octotekKnowledge:importSources',
  'octotekKnowledge:importPlan',
  'octotekKnowledge:importStart',
  'octotekKnowledge:importJobs',
  'octotekKnowledge:importJobReport',
  'octotekKnowledge:importCancel',
  'octotekKnowledge:importDismiss',
  'octotekKnowledge:imports',
  'octotekKnowledge:importReport',
  'octotekKnowledge:watchPreview',
  'octotekKnowledge:watchAdd',
  'octotekKnowledge:watchedFolders',
  'octotekKnowledge:watchPause',
  'octotekKnowledge:watchCheck',
  'octotekKnowledge:watchRemove',
  'octotekKnowledge:driveSearch',
  'octotekKnowledge:driveFolders',
  'octotekKnowledge:openDriveFile'
] as const

export type KbScope = KbLibraryScope

/** A file on this computer, named by its path; the main process reads it. */
export type KbLocalFile = { path: string; name: string; bytes: number }

export type KbGrantTarget = { principalType: KbPrincipalType; principalId: string | null }

export type KbUploadTarget = { parentId: string } | { itemId: string }

/** A document to show in the app. Without `bytes`, `refused` says why there is nothing to show. */
export type KbPreview = { item: KbItem; bytes: Uint8Array | null; refused: string | null }

export const KB_NAME_MAX_LENGTH = 200
export const KB_QUERY_MAX_LENGTH = 500
export const KB_SEARCH_LIMIT = 20

export type OctotekKnowledgeApi = {
  status: (scope: KbScope) => Promise<KbStatus>
  list: (
    scope: KbScope,
    options: { parentId: string | null; trashed?: boolean }
  ) => Promise<KbResult<KbItem[]>>
  sharedWithMe: (scope: KbScope) => Promise<KbResult<KbItem[]>>
  usage: (scope: KbScope) => Promise<KbResult<KbUsage>>
  get: (scope: KbScope, itemId: string) => Promise<KbResult<KbItem>>
  createFolder: (scope: KbScope, parentId: string | null, name: string) => Promise<KbResult<KbItem>>
  rename: (scope: KbScope, itemId: string, name: string) => Promise<KbResult<KbItem>>
  previewMove: (
    scope: KbScope,
    itemId: string,
    parentId: string
  ) => Promise<KbResult<KbMovePreview>>
  move: (scope: KbScope, itemId: string, parentId: string) => Promise<KbResult<KbItem>>
  trash: (scope: KbScope, itemId: string) => Promise<KbResult<KbItem>>
  restore: (scope: KbScope, itemId: string) => Promise<KbResult<KbItem>>
  remove: (scope: KbScope, itemId: string) => Promise<KbResult<true>>
  access: (scope: KbScope, itemId: string) => Promise<KbResult<KbAccess>>
  share: (
    scope: KbScope,
    itemId: string,
    target: KbGrantTarget,
    level: KbLevel
  ) => Promise<KbResult<KbAccess>>
  unshare: (scope: KbScope, itemId: string, target: KbGrantTarget) => Promise<KbResult<KbAccess>>
  restrict: (scope: KbScope, itemId: string) => Promise<KbResult<KbAccess>>
  inherit: (scope: KbScope, itemId: string) => Promise<KbResult<KbAccess>>
  /** The people of the organization the person is working in, for the share picker. */
  people: () => Promise<KbResult<KbPerson[]>>
  search: (scope: KbScope, query: string) => Promise<KbResult<KbSearchAnswer>>
  /** Opens the system file picker (one file with `single`); an empty list when the person backs out. */
  chooseFiles: (single?: boolean) => Promise<KbLocalFile[]>
  upload: (
    scope: KbScope,
    target: KbUploadTarget,
    filePath: string
  ) => Promise<KbResult<KbUploadResult>>
  /** Asks where to save, then writes the original file there; `canceled` when the person backs out. */
  download: (
    scope: KbScope,
    itemId: string,
    name: string,
    orgId?: string | null
  ) => Promise<KbResult<{ path: string }>>
  /** A document and its bytes, to show it. `orgId` reads one organization whichever is active. */
  preview: (scope: KbScope, itemId: string, orgId: string | null) => Promise<KbResult<KbPreview>>
  /** The words of one passage, to mark them in the document. */
  passage: (
    scope: KbScope,
    itemId: string,
    orgId: string | null,
    chunkIndex: number
  ) => Promise<KbResult<string>>
  /** The groups of the organization, for the share picker; empty where there are none yet. */
  groups: () => Promise<KbResult<KbGroup[]>>
  /** Opens the Groups page of the organization console in the browser (owners and admins). */
  openGroupsConsole: () => Promise<boolean>
  /** Opens the system picker for a folder or a ZIP file; null when the person backs out. */
  chooseImportSource: (kind: KbImportSourceKind) => Promise<KbImportSource | null>
  /** Which of these dropped paths are folders or ZIP files. */
  importSources: (paths: string[]) => Promise<KbImportSource[]>
  /** Reads the folder or ZIP and asks what importing it into a folder would do. */
  importPlan: (
    scope: KbScope,
    targetId: string,
    source: Pick<KbImportSource, 'path' | 'kind'>
  ) => Promise<KbResult<KbImportPreview>>
  importStart: (scope: KbScope, planId: string) => Promise<KbResult<KbImportJob>>
  /** The imports running on this computer, and the ones that ended and were not dismissed. */
  importJobs: () => Promise<KbImportJob[]>
  importJobReport: (jobId: string) => Promise<KbImportReportRow[]>
  importCancel: (jobId: string) => Promise<void>
  importDismiss: (jobId: string) => Promise<void>
  /** The last imports the service remembers, split ones put back together. */
  imports: (scope: KbScope) => Promise<KbResult<KbImportGroup[]>>
  importReport: (scope: KbScope, importIds: string[]) => Promise<KbResult<KbImportReportRow[]>>
  /** What keeping a folder current would bring into a folder of Knowledge. */
  watchPreview: (
    scope: KbScope,
    targetId: string,
    source: KbWatchSource
  ) => Promise<KbResult<KbWatchPreview>>
  watchAdd: (
    scope: KbScope,
    targetId: string,
    source: KbWatchSource
  ) => Promise<KbResult<KbWatchedFolder>>
  /** Every folder this computer watches for the signed-in person. */
  watchedFolders: () => Promise<KbWatchedFolder[]>
  watchPause: (id: string, paused: boolean) => Promise<void>
  /** Checks now; `removal` answers a question about files that went away. */
  watchCheck: (id: string, removal?: 'remove' | 'keep') => Promise<void>
  /** Stops watching. Files from this computer stay in Knowledge, files from Google Drive leave it. */
  watchRemove: (id: string) => Promise<void>
  /** Asks Google Drive live, as the person; nothing Google answers is kept. */
  driveSearch: (query: string) => Promise<KbResult<KbDriveAnswer>>
  /** Folders of Google Drive to pick from. */
  driveFolders: (query: KbDriveFolderQuery) => Promise<KbResult<KbDriveFolders>>
  /** Hears `knowledge open` from the CLI; returns how to stop. */
  onOpenPreview: (callback: (document: KbSourceDocument) => void) => () => void
  /** Opens a file of the last answers in the browser. */
  openDriveFile: (url: string) => Promise<boolean>
}
