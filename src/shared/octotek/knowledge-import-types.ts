// OctoTEK: shapes of groups and bulk imports. They match octotek-cloud/knowledge/README.md.
import type { KbAccessEntry } from './knowledge'

/** A named set of people in the organization, as the share picker needs it. */
export type KbGroup = {
  id: string
  name: string
  description: string | null
  memberCount: number
  mine: boolean
}

export type KbImportSourceKind = 'folder' | 'zip'

/** A folder or ZIP file on this computer that a person picked or dropped. */
export type KbImportSource = { path: string; kind: KbImportSourceKind; name: string }

export type KbImportEntry = { path: string; bytes: number }

export type KbImportPlanFile = {
  path: string
  action: 'upload' | 'skip'
  reason?: string | null
  /** True when the upload replaces a file already there that could not be read before. */
  replaces?: boolean
}

/** A file left out on this computer, saved with the import so its report is whole. */
export type KbImportLocalSkipRow = { path: string; reason: string }

export type KbImportPlan = {
  foldersToCreate: string[]
  files: KbImportPlanFile[]
  totals: {
    foldersToCreate: number
    filesToUpload: number
    /** Uploads that replace a file that failed before; part of filesToUpload. */
    filesToReplace?: number
    filesSkipped: number
    bytesToUpload: number
  }
  audience: KbAccessEntry[] | null
  widerThanStarter: boolean
}

export type KbImportTotals = {
  foldersCreated: number
  filesPlanned: number
  filesWaiting: number
  filesProcessing: number
  filesDone: number
  filesFailed: number
  filesSkipped: number
  bytesPlanned: number
}

export type KbImportStartFile = {
  path: string
  parentId: string | null
  name: string | null
  /** The file this upload replaces as a new version; announce it by this id instead of the folder. */
  itemId?: string | null
  action: 'upload' | 'skip'
  reason: string | null
}

export type KbImportStart = {
  importId: string
  folders: Record<string, string>
  files: KbImportStartFile[]
  totals: KbImportTotals
}

export type KbImportStatus = 'running' | 'done' | 'canceled'

export type KbImportReportRow = { path: string; outcome: 'failed' | 'skipped'; reason: string }

/** One import as the service keeps it; `report` only on a single-import read. */
export type KbImport = {
  id: string
  orgId: string
  targetItemId: string | null
  sourceKind: KbImportSourceKind
  sourceName: string
  status: KbImportStatus
  totals: KbImportTotals
  createdBy: string
  createdByEmail: string | null
  createdAt: string
  updatedAt: string
  finishedAt: string | null
  report?: KbImportReportRow[]
}

/** One import as a person thinks of it: every part of a split import together. */
export type KbImportGroup = {
  /** The service's import ids, first part first. */
  ids: string[]
  sourceKind: KbImportSourceKind
  sourceName: string
  targetItemId: string | null
  status: KbImportStatus
  totals: KbImportTotals
  createdByEmail: string | null
  createdAt: string
  finishedAt: string | null
}

export type KbImportSkipGroup = { reason: string; count: number; examples: string[] }

/** What an import would do, shown before it starts. */
export type KbImportPreview = {
  planId: string
  sourceKind: KbImportSourceKind
  sourceName: string
  targetId: string
  foldersToCreate: number
  folderExamples: string[]
  filesToUpload: number
  /** Of those, files that failed before and are tried again. */
  filesToReplace: number
  bytesToUpload: number
  filesSkipped: number
  skipped: KbImportSkipGroup[]
  /** Who will be able to see the imported files; null when the service does not say. */
  audience: KbAccessEntry[] | null
  /** How many consecutive imports the service gets; shown to the person as one. */
  parts: number
}

export type KbImportJobState = 'uploading' | 'reading' | 'done' | 'canceled'

/** One running or finished import on this computer, with every part counted together. */
export type KbImportJob = {
  jobId: string
  sourceKind: KbImportSourceKind
  sourceName: string
  targetId: string
  state: KbImportJobState
  /** Files the plan meant to upload. */
  total: number
  uploaded: number
  /** Files that were uploaded or given up before upload: how far the sending is. */
  handled: number
  reading: number
  ready: number
  failed: number
  skipped: number
  foldersCreated: number
  canceling: boolean
  /** Why the import stopped early, when it did. */
  error: string | null
  importIds: string[]
  startedAt: number
  finishedAt: number | null
}
