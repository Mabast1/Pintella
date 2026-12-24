// OctoTEK: the work of one import: start each part, send its files a few at a time, follow the reading.
import { createHash } from 'node:crypto'
import { kbMimeForName, type KbResult } from '../../../shared/octotek/knowledge'
import {
  batchKbImportLocalSkips,
  type KbImportJob,
  type KbImportReportRow,
  type KbImportStartFile,
  type KbImportTotals
} from '../../../shared/octotek/knowledge-imports'
import {
  openImportReader,
  type ImportCalls,
  type ImportFile,
  type ImportPlanRecord,
  type ImportReader
} from './knowledge-import-plans'

const PARALLEL_UPLOADS = 2
const POLL_MS = 3000
const RETRY_WAIT_MS = 2000
const READING_PATIENCE_MS = 20 * 60_000
const MAX_SAME_FAILURES = 5
/** Refusals that stop the import once they come several times in a row. */
const STOPS_WHEN_REPEATED = new Set(['network_error', 'import_not_found', 'server_error'])
/** Refusals that every later file would get too, so the import stops instead of repeating them. */
const STOPS_IMPORT = new Set([
  'not_signed_in',
  'not_available',
  'org_suspended',
  'org_not_found',
  'forbidden',
  'storage_limit',
  'document_limit'
])

type Part = {
  importId: string
  sent: number
  /** Files given up after they were announced; the service counts those as failed itself. */
  gaveUp: number
  finished: boolean
  totals: KbImportTotals | null
}

export type ImportJobRecord = {
  view: KbImportJob
  plan: ImportPlanRecord
  calls: ImportCalls
  parts: Part[]
  /** Planned uploads of each part, replaced by the real number once the part starts. */
  planned: number[]
  /** Skips the plan foresaw in each part, set to 0 once that part's rows are in the report. */
  plannedSkips: number[]
  skippedHere: number
  failedHere: number
  streak: { error: string; count: number }
  report: KbImportReportRow[]
  reported: Set<string>
}

export type ImportJobTiming = { sleep: (ms: number) => Promise<void>; now: () => number }
export const IMPORT_JOB_TIMING: ImportJobTiming = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now()
}

export function noteImportRow(
  job: ImportJobRecord,
  path: string,
  outcome: KbImportReportRow['outcome'],
  reason: string
): void {
  job.report.push({ path, outcome, reason })
  job.reported.add(path)
  if (outcome === 'failed') {
    job.failedHere += 1
  } else {
    job.skippedHere += 1
  }
}

export function recountImport(job: ImportJobRecord): void {
  const { view, parts } = job
  view.total = job.planned.reduce((sum, count) => sum + count, 0)
  view.uploaded = parts.reduce((sum, part) => sum + part.sent, 0)
  view.ready = Math.min(
    view.uploaded,
    parts.reduce((sum, part) => sum + (part.totals?.filesDone ?? 0), 0)
  )
  const readFailed = parts.reduce(
    (sum, part) => sum + Math.max(0, (part.totals?.filesFailed ?? 0) - part.gaveUp),
    0
  )
  view.failed = job.failedHere + readFailed
  view.reading = Math.max(0, view.uploaded - view.ready - readFailed)
  // Counted from the first moment: what is in the report, plus what the plan says is still to come.
  view.skipped = job.skippedHere + job.plannedSkips.reduce((sum, count) => sum + count, 0)
  view.handled = view.uploaded + job.failedHere
}

const stopped = (job: ImportJobRecord): boolean => job.view.canceling || job.view.error !== null

/** Files that were never sent: skipped when the person canceled, failed when the import broke. */
function leaveOut(job: ImportJobRecord, paths: readonly string[]): void {
  for (const path of paths) {
    if (job.view.error) {
      noteImportRow(job, path, 'failed', job.view.error)
    } else {
      noteImportRow(job, path, 'skipped', 'canceled')
    }
  }
}

async function sendFile(
  job: ImportJobRecord,
  part: Part,
  reader: ImportReader,
  file: ImportFile,
  row: KbImportStartFile,
  timing: ImportJobTiming
): Promise<void> {
  const name = row.name ?? ''
  const mime = kbMimeForName(name)
  // A file that failed before is sent as a new version of itself, not as a new file.
  const target = row.itemId
    ? { itemId: row.itemId }
    : row.parentId
      ? { parentId: row.parentId }
      : null
  const bytes = mime && target ? await reader.read(file) : null
  if (!mime || !target || !bytes) {
    noteImportRow(job, row.path, 'failed', mime ? 'file_unreadable' : 'unsupported_type')
    return
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const send = (): Promise<KbResult<true> & { announced?: boolean }> =>
    job.calls((api) => api.upload(part.importId, target, { name, mime, sha256, bytes }))
  let result = await send()
  const retryable = (error: string): boolean =>
    error === 'network_error' || error === 'rate_limited'
  // Only a file the service never heard of is tried again; an announced one cannot be announced twice.
  if (!result.ok && retryable(result.error) && !result.announced && !stopped(job)) {
    await timing.sleep(RETRY_WAIT_MS)
    result = await send()
  }
  if (result.ok) {
    part.sent += 1
    job.streak = { error: '', count: 0 }
    return
  }
  part.gaveUp += result.announced ? 1 : 0
  noteImportRow(job, row.path, 'failed', result.error)
  job.streak = {
    error: result.error,
    count: job.streak.error === result.error ? job.streak.count + 1 : 1
  }
  if (
    STOPS_IMPORT.has(result.error) ||
    (STOPS_WHEN_REPEATED.has(result.error) && job.streak.count >= MAX_SAME_FAILURES)
  ) {
    job.view.error ??= result.error
  }
}

async function runPart(
  job: ImportJobRecord,
  index: number,
  reader: ImportReader,
  timing: ImportJobTiming
): Promise<void> {
  const { body, files, planned } = job.plan.parts[index]
  const uploads = planned.filter((file) => file.action === 'upload').map((file) => file.path)
  const skips = planned.filter((file) => file.action === 'skip')
  const notStarted = (): void => {
    job.plannedSkips[index] = 0
    skips.forEach((file) => noteImportRow(job, file.path, 'skipped', file.reason ?? 'not_uploaded'))
    leaveOut(job, uploads)
  }
  if (stopped(job)) {
    notStarted()
    return
  }
  // Files left out on this computer travel with the start, so the saved report names them too.
  const localSkips = batchKbImportLocalSkips(job.plan.localSkips, job.plan.parts.length)[index]
  let started = await job.calls((api) => api.start(body, localSkips))
  if (!started.ok && started.error === 'name_taken') {
    // A folder of the same name appeared since the plan; the next try finds and uses it.
    started = await job.calls((api) => api.start(body, localSkips))
  }
  if (!started.ok || started.value.files.length !== files.length) {
    job.view.error ??= started.ok ? 'server_error' : started.error
    notStarted()
    return
  }
  const part: Part = {
    importId: started.value.importId,
    sent: 0,
    gaveUp: 0,
    finished: false,
    totals: started.value.totals
  }
  job.parts.push(part)
  job.view.importIds.push(part.importId)
  job.view.foldersCreated += started.value.totals.foldersCreated
  const queue: { file: ImportFile; row: KbImportStartFile }[] = []
  job.plannedSkips[index] = 0
  started.value.files.forEach((row, at) => {
    if (row.action === 'upload') {
      queue.push({ file: files[at], row })
    } else {
      noteImportRow(job, row.path, 'skipped', row.reason ?? 'not_uploaded')
    }
  })
  job.planned[index] = queue.length
  recountImport(job)
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (stopped(job)) {
        leaveOut(job, [next.row.path])
      } else {
        await sendFile(job, part, reader, next.file, next.row, timing)
      }
      recountImport(job)
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_UPLOADS }, worker))
  await job.calls((api) => api.finish(part.importId, job.view.canceling))
  part.finished = true
}

/** True once the service has accounted for every file this part sent. */
function settled(part: Part): boolean {
  const totals = part.totals
  return (
    part.finished &&
    totals !== null &&
    totals.filesDone + Math.max(0, totals.filesFailed - part.gaveUp) >= part.sent
  )
}

async function refresh(job: ImportJobRecord): Promise<void> {
  if (job.parts.some((part) => !settled(part))) {
    // One call covers every part: the list holds the person's last 20 imports.
    const answer = await job.calls((api) => api.list())
    for (const row of answer.ok ? answer.value : []) {
      const part = job.parts.find((candidate) => candidate.importId === row.id)
      if (part) {
        part.totals = row.totals
      }
    }
  }
  recountImport(job)
}

export async function runImport(job: ImportJobRecord, timing: ImportJobTiming): Promise<void> {
  let uploading = true
  const watch = (async () => {
    while (uploading) {
      await timing.sleep(POLL_MS)
      await refresh(job)
    }
  })()
  const reader = await openImportReader(job.plan.source)
  try {
    for (let index = 0; index < job.plan.parts.length; index += 1) {
      await runPart(job, index, reader, timing)
    }
  } finally {
    uploading = false
    await reader.close()
  }
  await watch
  job.view.state = 'reading'
  const since = timing.now()
  await refresh(job)
  while (job.view.reading > 0 && timing.now() - since < READING_PATIENCE_MS) {
    await timing.sleep(POLL_MS)
    await refresh(job)
  }
  for (const part of job.parts) {
    // Files the service could not read are only named in each import's own report.
    const answer = await job.calls((api) => api.get(part.importId))
    for (const row of answer.ok ? (answer.value.report ?? []) : []) {
      if (
        row.outcome === 'failed' &&
        row.reason !== 'not_uploaded' &&
        !job.reported.has(row.path)
      ) {
        job.report.push({ path: row.path, outcome: 'failed', reason: row.reason })
      }
    }
  }
}
