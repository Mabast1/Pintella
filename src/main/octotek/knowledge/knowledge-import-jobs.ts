// OctoTEK: runs imports in this process, so one keeps going while the person browses elsewhere.
import { randomUUID } from 'node:crypto'
import {
  isKbImportJobOver,
  type KbImportJob,
  type KbImportReportRow
} from '../../../shared/octotek/knowledge-imports'
import type { ImportCalls, ImportPlanRecord } from './knowledge-import-plans'
import {
  IMPORT_JOB_TIMING,
  noteImportRow,
  recountImport,
  runImport,
  type ImportJobRecord,
  type ImportJobTiming
} from './knowledge-import-run'

const MAX_KEPT_JOBS = 10
const jobs = new Map<string, ImportJobRecord>()

/** Starts a planned import and returns at once; `importJob` follows it. */
export function startImportJob(
  plan: ImportPlanRecord,
  calls: ImportCalls,
  timing: ImportJobTiming = IMPORT_JOB_TIMING
): { job: KbImportJob; done: Promise<void> } {
  const view: KbImportJob = {
    jobId: randomUUID(),
    sourceKind: plan.preview.sourceKind,
    sourceName: plan.preview.sourceName,
    targetId: plan.preview.targetId,
    state: 'uploading',
    total: plan.preview.filesToUpload,
    uploaded: 0,
    handled: 0,
    reading: 0,
    ready: 0,
    failed: 0,
    skipped: plan.preview.filesSkipped,
    foldersCreated: 0,
    canceling: false,
    error: null,
    importIds: [],
    startedAt: timing.now(),
    finishedAt: null
  }
  const job: ImportJobRecord = {
    view,
    plan,
    calls,
    parts: [],
    planned: plan.parts.map(
      (part) => part.planned.filter((file) => file.action === 'upload').length
    ),
    plannedSkips: plan.parts.map(
      (part) => part.planned.filter((file) => file.action === 'skip').length
    ),
    skippedHere: 0,
    failedHere: 0,
    streak: { error: '', count: 0 },
    report: [],
    reported: new Set()
  }
  for (const skip of plan.localSkips) {
    noteImportRow(job, skip.path, 'skipped', skip.reason)
  }
  for (const [jobId, kept] of jobs) {
    if (jobs.size >= MAX_KEPT_JOBS && isKbImportJobOver(kept.view)) {
      jobs.delete(jobId)
    }
  }
  jobs.set(view.jobId, job)
  const done = runImport(job, timing)
    .catch((error: unknown) => {
      console.warn('[octotek-knowledge] import stopped', error)
      view.error ??= 'server_error'
    })
    .then(() => {
      recountImport(job)
      view.state = view.canceling ? 'canceled' : 'done'
      view.finishedAt = timing.now()
    })
  return { job: { ...view }, done }
}

export const importJobs = (): KbImportJob[] =>
  [...jobs.values()].map((job) => ({ ...job.view, importIds: [...job.view.importIds] }))

export function importJob(jobId: string): KbImportJob | null {
  const job = jobs.get(jobId)
  return job ? { ...job.view, importIds: [...job.view.importIds] } : null
}

export const importJobReport = (jobId: string): KbImportReportRow[] | null =>
  jobs.get(jobId)?.report.slice() ?? null

/** Stops further uploads; files already sent stay and keep being read. */
export function cancelImportJob(jobId: string): void {
  const job = jobs.get(jobId)
  if (job && !isKbImportJobOver(job.view)) {
    job.view.canceling = true
  }
}

/** Forgets a finished import here; the service keeps its own record. */
export function dismissImportJob(jobId: string): void {
  const job = jobs.get(jobId)
  if (job && isKbImportJobOver(job.view)) {
    jobs.delete(jobId)
  }
}
