// OctoTEK: reads a folder or ZIP picked for import and asks the service what importing it would do.
import { stat } from 'node:fs/promises'
import { basename, extname, parse, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { KbResult } from '../../../shared/octotek/knowledge'
import {
  batchKbImportEntries,
  combineKbImportPlans,
  groupKbImportReasons,
  KB_IMPORT_NOT_ZIP,
  KB_IMPORT_SINGLE_FILE,
  kbImportPartName,
  type KbImportEntry,
  type KbImportPlan,
  type KbImportPlanFile,
  type KbImportPreview,
  type KbImportSource,
  type KbImportSourceKind
} from '../../../shared/octotek/knowledge-imports'
import {
  ImportSourceError,
  listImportFolder,
  readImportFolderFile,
  type FolderEntry,
  type ImportSkip
} from './import-folder-source'
import {
  listZipEntries,
  openImportZip,
  readZipEntry,
  type OpenZip,
  type ZipEntry
} from './import-zip-source'
import type { KbImportBody, KnowledgeImportsApi } from './knowledge-imports-client'

/** Runs import calls as the signed-in person, in one organization for the whole import. */
export type ImportCalls = <T>(
  operation: (api: KnowledgeImportsApi) => Promise<KbResult<T>>
) => Promise<KbResult<T>>

export type ImportFile = FolderEntry | ZipEntry

export type ImportPlanRecord = {
  preview: KbImportPreview
  orgId: string
  source: { kind: 'folder'; root: string } | { kind: 'zip'; path: string }
  /** One entry list per import the service gets, with the plan's verdict on each file. */
  parts: { body: KbImportBody; files: ImportFile[]; planned: KbImportPlanFile[] }[]
  localSkips: ImportSkip[]
  createdAt: number
}

const FOLDER_EXAMPLES = 50
const MAX_KEPT_PLANS = 4
const PLAN_LIFETIME_MS = 60 * 60_000
const fail = <T>(error: string): KbResult<T> => ({ ok: false, error })

const plans = new Map<string, ImportPlanRecord>()

/** What a path on this computer is, for a drop: a folder, a ZIP file, or neither (null). */
export async function importSourceAt(path: string): Promise<KbImportSource | null> {
  const full = resolve(path)
  const info = await stat(full).catch(() => null)
  if (info?.isDirectory()) {
    return { path: full, kind: 'folder', name: basename(full) || parse(full).root }
  }
  return info?.isFile() && extname(full).toLowerCase() === '.zip'
    ? { path: full, kind: 'zip', name: basename(full, extname(full)) }
    : null
}

/** Why a path cannot be imported: a single file that is not a ZIP file gets its own answer. */
async function notImportable(path: string, kind?: KbImportSourceKind): Promise<string> {
  const info = await stat(resolve(path)).catch(() => null)
  if (!info?.isFile()) {
    return 'file_unreadable'
  }
  return kind === 'zip' ? KB_IMPORT_NOT_ZIP : KB_IMPORT_SINGLE_FILE
}

async function listSource(
  source: KbImportSource
): Promise<{ files: ImportFile[]; skipped: ImportSkip[]; root: string }> {
  if (source.kind === 'folder') {
    // The picked folder itself is made again, so its files do not land loose in the target.
    const listing = await listImportFolder(source.path, basename(resolve(source.path)))
    return { files: listing.entries, skipped: listing.skipped, root: listing.root }
  }
  const zip = await openImportZip(source.path)
  try {
    const listing = await listZipEntries(zip.read, zip.size)
    return { files: listing.entries, skipped: listing.skipped, root: source.path }
  } finally {
    await zip.close()
  }
}

/** Asks the service what bringing these files in would do; nothing is written anywhere. */
export async function planImportEntries<T extends KbImportEntry>(
  calls: ImportCalls,
  targetId: string,
  source: Pick<KbImportSource, 'kind' | 'name'>,
  entries: readonly T[],
  skipped: readonly { path: string; reason: string }[]
): Promise<
  KbResult<{
    preview: KbImportPreview
    orgId: string
    parts: { body: KbImportBody; files: T[]; planned: KbImportPlanFile[] }[]
  }>
> {
  const batches = batchKbImportEntries(entries)
  const parts: { body: KbImportBody; files: T[]; planned: KbImportPlanFile[] }[] = []
  const answers: KbImportPlan[] = []
  let orgId = ''
  for (const [index, files] of batches.entries()) {
    const body: KbImportBody = {
      targetId,
      sourceKind: source.kind,
      sourceName: kbImportPartName(source.name, index + 1, batches.length),
      entries: files.map((file) => ({ path: file.path, bytes: file.bytes }))
    }
    const plan = await calls((api) => {
      orgId = api.orgId
      return api.plan(body)
    })
    if (!plan.ok) {
      return plan
    }
    if (!Array.isArray(plan.value.files) || plan.value.files.length !== files.length) {
      return fail('server_error')
    }
    answers.push(plan.value)
    parts.push({ body, files, planned: plan.value.files })
  }
  const combined = combineKbImportPlans(answers)
  const skips = [...skipped, ...combined.files.filter((file) => file.action === 'skip')]
  const preview: KbImportPreview = {
    planId: randomUUID(),
    sourceKind: source.kind,
    sourceName: source.name,
    targetId,
    foldersToCreate: combined.totals.foldersToCreate,
    folderExamples: combined.foldersToCreate.slice(0, FOLDER_EXAMPLES),
    filesToUpload: combined.totals.filesToUpload,
    filesToReplace: combined.totals.filesToReplace ?? 0,
    bytesToUpload: combined.totals.bytesToUpload,
    filesSkipped: skips.length,
    skipped: groupKbImportReasons(skips),
    audience: combined.audience,
    parts: parts.length
  }
  return { ok: true, value: { preview, orgId, parts } }
}

/** Lists the source and plans every part; nothing is written anywhere. */
export async function planKnowledgeImport(
  calls: ImportCalls,
  targetId: string,
  path: string,
  kind?: KbImportSourceKind
): Promise<KbResult<KbImportPreview>> {
  const source = await importSourceAt(path)
  if (!source || (kind && source.kind !== kind)) {
    return fail(await notImportable(path, kind))
  }
  let listed: Awaited<ReturnType<typeof listSource>>
  try {
    listed = await listSource(source)
  } catch (error) {
    const code = error instanceof ImportSourceError ? error.code : 'file_unreadable'
    return fail(source.kind === 'zip' && code === 'file_unreadable' ? KB_IMPORT_NOT_ZIP : code)
  }
  if (listed.files.length === 0) {
    return fail('import_empty')
  }
  const planned = await planImportEntries(calls, targetId, source, listed.files, listed.skipped)
  if (!planned.ok) {
    return planned
  }
  const { preview, orgId, parts } = planned.value
  const now = Date.now()
  for (const [planId, plan] of plans) {
    if (now - plan.createdAt > PLAN_LIFETIME_MS || plans.size >= MAX_KEPT_PLANS) {
      plans.delete(planId)
    }
  }
  plans.set(preview.planId, {
    preview,
    orgId,
    source:
      source.kind === 'folder'
        ? { kind: 'folder', root: listed.root }
        : { kind: 'zip', path: source.path },
    parts,
    localSkips: listed.skipped,
    createdAt: now
  })
  return { ok: true, value: preview }
}

export function takeImportPlan(planId: string): ImportPlanRecord | null {
  const plan = plans.get(planId) ?? null
  plans.delete(planId)
  return plan && Date.now() - plan.createdAt <= PLAN_LIFETIME_MS ? plan : null
}

export type ImportReader = {
  read: (file: ImportFile) => Promise<Buffer | null>
  close: () => Promise<void>
}

/** Opens the source of a plan for reading its files one at a time. */
export async function openImportReader(source: ImportPlanRecord['source']): Promise<ImportReader> {
  if (source.kind === 'folder') {
    return {
      read: (file) =>
        'file' in file ? readImportFolderFile(source.root, file.file) : Promise.resolve(null),
      close: async () => {}
    }
  }
  let zip: OpenZip | null = null
  try {
    zip = await openImportZip(source.path)
  } catch {
    // Every file then fails as unreadable, each with its own row in the report.
  }
  return {
    read: (file) => (zip && 'crc' in file ? readZipEntry(zip.read, file) : Promise.resolve(null)),
    close: async () => zip?.close()
  }
}
