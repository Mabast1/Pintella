// OctoTEK: what the Knowledge page may ask the main process, and the channel each call travels on.
import type {
  KbAccess,
  KbItem,
  KbLevel,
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
  'octotekKnowledge:importReport'
] as const

/** `organization` is the one the person is working in; `private` is always their own library. */
export type KbScope = 'organization' | 'private'

/** A file on this computer, named by its path; its bytes never cross to the page. */
export type KbLocalFile = { path: string; name: string; bytes: number }

export type KbGrantTarget = { principalType: KbPrincipalType; principalId: string | null }

export type KbUploadTarget = { parentId: string } | { itemId: string }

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
  download: (scope: KbScope, itemId: string, name: string) => Promise<KbResult<{ path: string }>>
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
}
