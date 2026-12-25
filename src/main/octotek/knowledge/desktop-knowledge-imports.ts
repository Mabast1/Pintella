// OctoTEK: groups and bulk imports for the signed-in person, shared by the Knowledge page and the CLI.
import type { KbResult } from '../../../shared/octotek/knowledge'
import {
  groupKbImports,
  type KbGroup,
  type KbImport,
  type KbImportEntry,
  type KbImportGroup,
  type KbImportJob,
  type KbImportPreview,
  type KbImportReportRow,
  type KbImportSourceKind
} from '../../../shared/octotek/knowledge-imports'
import { openOctotekWorkspaceConsole } from '../workspaces/desktop-workspaces'
import {
  connect,
  getKnowledgeStatus,
  knowledgeOrgId,
  type KnowledgeScope
} from './desktop-knowledge'
import { startImportJob } from './knowledge-import-jobs'
import {
  planImportEntries,
  planKnowledgeImport,
  takeImportPlan,
  type ImportCalls
} from './knowledge-import-plans'
import { knowledgeImportsApi, organizationGroups } from './knowledge-imports-client'

export {
  cancelImportJob,
  dismissImportJob,
  importJob,
  importJobReport,
  importJobs
} from './knowledge-import-jobs'
export { importSourceAt } from './knowledge-import-plans'

const MAX_REPORT_PARTS = 20
const fail = <T>(error: string): KbResult<T> => ({ ok: false, error })

const callsFor =
  (scope: KnowledgeScope, orgId: string): ImportCalls =>
  (operation) =>
    connect(scope, (connection) => operation(knowledgeImportsApi(connection)), orgId)

/** The calls of a scope, held to the organization it reads now; refused where imports do not exist yet. */
async function importCalls(scope: KnowledgeScope): Promise<ImportCalls | null> {
  const status = await getKnowledgeStatus(scope)
  const orgId = status.features?.imports ? await knowledgeOrgId(scope) : null
  return orgId ? callsFor(scope, orgId) : null
}

/** The groups a folder or file can be shared with; empty where the service has no groups yet. */
export async function listKnowledgeGroups(): Promise<KbResult<KbGroup[]>> {
  const status = await getKnowledgeStatus('organization')
  if (status.personal || !status.features?.groups) {
    return { ok: true, value: [] }
  }
  return connect('organization', organizationGroups)
}

/** Opens the Groups page of the organization console, for its owners and admins. */
export async function openKnowledgeGroupsConsole(): Promise<boolean> {
  const status = await getKnowledgeStatus('organization')
  return status.personal || !status.orgId
    ? false
    : openOctotekWorkspaceConsole(status.orgId, 'groups')
}

export async function planImport(
  scope: KnowledgeScope,
  targetId: string,
  path: string,
  kind?: KbImportSourceKind
): Promise<KbResult<KbImportPreview>> {
  const calls = await importCalls(scope)
  return calls ? planKnowledgeImport(calls, targetId, path, kind) : fail('imports_not_available')
}

/** What bringing files from somewhere else than this computer's disk would do. */
export async function planImportOf(
  scope: KnowledgeScope,
  targetId: string,
  name: string,
  files: readonly KbImportEntry[],
  skipped: readonly { path: string; reason: string }[]
): Promise<KbResult<KbImportPreview>> {
  const calls = await importCalls(scope)
  if (!calls) {
    return fail('imports_not_available')
  }
  if (files.length === 0) {
    return fail('import_empty')
  }
  const planned = await planImportEntries(calls, targetId, { kind: 'folder', name }, files, skipped)
  return planned.ok ? { ok: true, value: planned.value.preview } : planned
}

/** Starts the import a plan described; the plan can be used once. */
export function startImport(scope: KnowledgeScope, planId: string): KbResult<KbImportJob> {
  const plan = takeImportPlan(planId)
  return plan
    ? { ok: true, value: startImportJob(plan, callsFor(scope, plan.orgId)).job }
    : fail('import_plan_expired')
}

export async function listImports(scope: KnowledgeScope): Promise<KbResult<KbImportGroup[]>> {
  const calls = await importCalls(scope)
  if (!calls) {
    return fail('imports_not_available')
  }
  const answer = await calls((api) => api.list())
  return answer.ok ? { ok: true, value: groupKbImports(answer.value) } : answer
}

export async function getImport(
  scope: KnowledgeScope,
  importId: string
): Promise<KbResult<KbImport>> {
  const calls = await importCalls(scope)
  return calls ? calls((api) => api.get(importId)) : fail('imports_not_available')
}

/** The failed and skipped files of one import, every part of it together. */
export async function importReport(
  scope: KnowledgeScope,
  importIds: readonly string[]
): Promise<KbResult<KbImportReportRow[]>> {
  const calls = await importCalls(scope)
  if (!calls) {
    return fail('imports_not_available')
  }
  const rows: KbImportReportRow[] = []
  for (const importId of importIds.slice(0, MAX_REPORT_PARTS)) {
    const answer = await calls((api) => api.get(importId))
    if (!answer.ok) {
      return answer
    }
    for (const row of answer.value.report ?? []) {
      rows.push({ path: row.path, outcome: row.outcome, reason: row.reason })
    }
  }
  return { ok: true, value: rows }
}
