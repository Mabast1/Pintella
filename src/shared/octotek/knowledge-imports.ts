// OctoTEK: groups and bulk imports of the knowledge base. Shapes match octotek-cloud/knowledge/README.md.
import type {
  KbImport,
  KbImportEntry,
  KbImportGroup,
  KbImportJob,
  KbImportPlan,
  KbImportPlanFile,
  KbImportSkipGroup,
  KbImportTotals
} from './knowledge-import-types'

export type * from './knowledge-import-types'

/** The service takes this many files in one import; a bigger folder is sent as several. */
export const KB_IMPORT_MAX_ENTRIES = 2000
/** One plan or start body must stay under the service's 3 MB. */
export const KB_IMPORT_MAX_BODY_BYTES = 2_500_000
export const KB_IMPORT_MAX_FILES = 20_000
export const KB_IMPORT_MAX_TOTAL_BYTES = 5 * 1024 ** 3
export const KB_IMPORT_PATH_MAX_LENGTH = 1000
export const KB_IMPORT_NAME_MAX_LENGTH = 200

/** Refusals of a source that is too big to import in one go. */
export const KB_IMPORT_TOO_MANY_FILES = 'import_too_many_files'
export const KB_IMPORT_TOO_BIG = 'import_too_big'
export const KB_IMPORT_NOT_ZIP = 'import_not_zip'
export const KB_IMPORT_SINGLE_FILE = 'import_single_file'

/** Why a file was left out before the service saw it. */
export type KbImportLocalSkip =
  | 'link'
  | 'unsafe_path'
  | 'name_invalid'
  | 'unreadable'
  | 'too_many_files'
/** The service saves this many local skips with one import, and their paths must fit its body. */
const KB_IMPORT_MAX_LOCAL_SKIPS = 2000
const KB_IMPORT_LOCAL_SKIP_BYTES = 1_000_000

/** Every reason a file of an import can be skipped or fail, so each one gets plain words. */
export const KB_IMPORT_REASONS = [
  'ignored',
  'name_invalid',
  'unsupported_type',
  'empty_file',
  'too_large',
  'too_deep',
  'duplicate',
  'name_taken',
  'forbidden',
  'document_limit',
  'storage_limit',
  'limit_reached',
  'not_uploaded',
  'link',
  'unsafe_path',
  'unreadable',
  'too_many_files',
  'canceled',
  'duplicate_file',
  'file_too_large',
  'file_unreadable',
  'upload_mismatch',
  'import_not_found',
  'item_not_found',
  'rate_limited',
  'network_error',
  'server_error',
  'not_signed_in',
  'org_suspended',
  'unreadable_file',
  'no_text',
  'encrypted_file',
  'too_large_unpacked',
  'file_missing',
  'embedding_failed',
  'too_many_attempts'
] as const

export type KbImportReason = (typeof KB_IMPORT_REASONS)[number]

const utf8Length = (text: string): number => new TextEncoder().encode(text).length

/** Splits the files of one source into imports the service accepts, keeping their order. */
export function batchKbImportEntries<T extends KbImportEntry>(entries: readonly T[]): T[][] {
  const batches: T[][] = []
  let batch: T[] = []
  let size = 0
  for (const entry of entries) {
    // Each character may be escaped in JSON; the rest is the row's keys and the number.
    const cost = utf8Length(JSON.stringify(entry.path)) + 40
    if (
      batch.length >= KB_IMPORT_MAX_ENTRIES ||
      (batch.length > 0 && size + cost > KB_IMPORT_MAX_BODY_BYTES)
    ) {
      batches.push(batch)
      batch = []
      size = 0
    }
    batch.push(entry)
    size += cost
  }
  if (batch.length > 0) {
    batches.push(batch)
  }
  return batches
}

/** Shares the locally skipped files over the parts of an import, within what one start accepts. */
export function batchKbImportLocalSkips<T extends { path: string }>(
  skips: readonly T[],
  parts: number
): T[][] {
  const batches: T[][] = Array.from({ length: Math.max(1, parts) }, () => [])
  let part = 0
  let size = 0
  for (const skip of skips) {
    const cost = utf8Length(JSON.stringify(skip.path)) + 60
    if (
      batches[part].length >= KB_IMPORT_MAX_LOCAL_SKIPS ||
      (batches[part].length > 0 && size + cost > KB_IMPORT_LOCAL_SKIP_BYTES)
    ) {
      part += 1
      size = 0
      // More than every part can carry: the rest stays in the live report only.
      if (part >= batches.length) {
        break
      }
    }
    batches[part].push(skip)
    size += cost
  }
  return batches
}

const PART = / \(part (\d+) of (\d+)\)$/

/** The name one part of a split import carries, so its parts can be shown as one again. */
export function kbImportPartName(name: string, part: number, parts: number): string {
  const base = name.trim() || 'Import'
  if (parts <= 1) {
    return base.slice(0, KB_IMPORT_NAME_MAX_LENGTH)
  }
  const suffix = ` (part ${part} of ${parts})`
  return `${base.slice(0, KB_IMPORT_NAME_MAX_LENGTH - suffix.length).trimEnd()}${suffix}`
}

export function parseKbImportPartName(name: string): { name: string; part: number; parts: number } {
  const match = PART.exec(name)
  const part = match ? Number(match[1]) : 1
  const parts = match ? Number(match[2]) : 1
  return match && part >= 1 && part <= parts
    ? { name: name.slice(0, match.index), part, parts }
    : { name, part: 1, parts: 1 }
}

/** The plans of every part as one: folders once, files in order, totals added up. */
export function combineKbImportPlans(plans: readonly KbImportPlan[]): KbImportPlan {
  const folders = new Set<string>()
  const files: KbImportPlanFile[] = []
  let filesToUpload = 0
  let filesToReplace = 0
  let filesSkipped = 0
  let bytesToUpload = 0
  for (const plan of plans) {
    for (const folder of plan.foldersToCreate) {
      folders.add(folder)
    }
    files.push(...plan.files)
    filesToUpload += plan.totals.filesToUpload
    filesToReplace += plan.totals.filesToReplace ?? 0
    filesSkipped += plan.totals.filesSkipped
    bytesToUpload += plan.totals.bytesToUpload
  }
  return {
    foldersToCreate: [...folders],
    files,
    totals: {
      foldersToCreate: folders.size,
      filesToUpload,
      filesToReplace,
      filesSkipped,
      bytesToUpload
    },
    audience: plans[0]?.audience ?? null,
    widerThanStarter: plans.some((plan) => plan.widerThanStarter)
  }
}

const NO_TOTALS: KbImportTotals = {
  foldersCreated: 0,
  filesPlanned: 0,
  filesWaiting: 0,
  filesProcessing: 0,
  filesDone: 0,
  filesFailed: 0,
  filesSkipped: 0,
  bytesPlanned: 0
}

export function sumKbImportTotals(all: readonly KbImportTotals[]): KbImportTotals {
  const sum = { ...NO_TOTALS }
  for (const totals of all) {
    sum.foldersCreated += totals.foldersCreated
    sum.filesPlanned += totals.filesPlanned
    sum.filesWaiting += totals.filesWaiting
    sum.filesProcessing += totals.filesProcessing
    sum.filesDone += totals.filesDone
    sum.filesFailed += totals.filesFailed
    sum.filesSkipped += totals.filesSkipped
    sum.bytesPlanned += totals.bytesPlanned
  }
  return sum
}

/** Puts the parts of split imports back together; the list keeps its newest-first order. */
export function groupKbImports(imports: readonly KbImport[]): KbImportGroup[] {
  const groups: { key: string; parts: Map<number, KbImport>; total: number; name: string }[] = []
  for (const row of imports) {
    const parsed = parseKbImportPartName(row.sourceName)
    const key = `${row.createdBy}\n${row.targetItemId ?? ''}\n${row.sourceKind}\n${parsed.name}\n${parsed.parts}`
    // A part joins the newest group of its import that does not hold that part yet.
    const open =
      parsed.parts > 1
        ? groups.find((group) => group.key === key && !group.parts.has(parsed.part))
        : undefined
    if (open) {
      open.parts.set(parsed.part, row)
    } else {
      groups.push({
        key,
        parts: new Map([[parsed.part, row]]),
        total: parsed.parts,
        name: parsed.name
      })
    }
  }
  return groups.map((group) => {
    const rows = [...group.parts.entries()].sort(([a], [b]) => a - b).map(([, row]) => row)
    const first = rows[0]
    const running = rows.some((row) => row.status === 'running')
    const canceled = rows.some((row) => row.status === 'canceled')
    const finished = rows.map((row) => row.finishedAt ?? '').sort()
    return {
      ids: rows.map((row) => row.id),
      sourceKind: first.sourceKind,
      sourceName: group.name,
      targetItemId: first.targetItemId,
      // Parts that never started mean the import was stopped early.
      status: running ? 'running' : canceled || rows.length < group.total ? 'canceled' : 'done',
      totals: sumKbImportTotals(rows.map((row) => row.totals)),
      createdByEmail: first.createdByEmail,
      createdAt: rows.map((row) => row.createdAt).sort()[0],
      finishedAt: running ? null : (finished.at(-1) ?? '') || null
    }
  })
}

/** Skipped or failed files by reason, most common first, with a few paths of each. */
export function groupKbImportReasons(
  rows: readonly { path: string; reason?: string | null }[],
  examples = 5
): KbImportSkipGroup[] {
  const groups = new Map<string, KbImportSkipGroup>()
  for (const row of rows) {
    const reason = row.reason || 'not_uploaded'
    const group = groups.get(reason) ?? { reason, count: 0, examples: [] }
    group.count += 1
    if (group.examples.length < examples) {
      group.examples.push(row.path)
    }
    groups.set(reason, group)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count)
}

export const isKbImportJobOver = (job: Pick<KbImportJob, 'state'>): boolean =>
  job.state === 'done' || job.state === 'canceled'
