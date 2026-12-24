// OctoTEK: HTTP calls for groups and bulk imports. Refusals come back as codes, like the rest of knowledge.
import type { KbFileVersion, KbItem, KbResult } from '../../../shared/octotek/knowledge'
import type {
  KbGroup,
  KbImport,
  KbImportEntry,
  KbImportLocalSkipRow,
  KbImportPlan,
  KbImportSourceKind,
  KbImportStart
} from '../../../shared/octotek/knowledge-imports'
import {
  FILE_TIMEOUT_MS,
  isRecord,
  knowledgeCall,
  type KbUploadFile,
  type KnowledgeConnection
} from './knowledge-client'

const id = (value: string): string => encodeURIComponent(value)
const PLAN_TIMEOUT_MS = 120_000

export type KbImportBody = {
  targetId: string
  sourceKind: KbImportSourceKind
  sourceName: string
  entries: KbImportEntry[]
}
/** Where an import's file goes: a new file in a folder, or a new version of a file that failed. */
export type KbImportUploadTarget = { parentId: string } | { itemId: string }

/** The groups of the organization, for the share picker; member lists stay in the console. */
export async function organizationGroups(
  connection: KnowledgeConnection
): Promise<KbResult<KbGroup[]>> {
  const answer = await knowledgeCall<{ groups?: unknown }>(
    connection,
    'GET',
    `/v1/orgs/${id(connection.orgId)}/groups`
  )
  if (!answer.ok) {
    return answer
  }
  const rows: unknown[] = Array.isArray(answer.value.groups) ? answer.value.groups : []
  const groups: KbGroup[] = []
  for (const row of rows) {
    if (isRecord(row) && typeof row.id === 'string' && typeof row.name === 'string') {
      groups.push({
        id: row.id,
        name: row.name,
        description: typeof row.description === 'string' ? row.description : null,
        memberCount: typeof row.memberCount === 'number' ? row.memberCount : 0,
        mine: row.mine === true
      })
    }
  }
  return { ok: true, value: groups }
}

export type KbImportUploadFailure = {
  ok: false
  error: string
  /** True when the file was announced, so the service counts the give-up as a failed file. */
  announced: boolean
}

/** The import calls of one organization, made as the signed-in person. */
export function knowledgeImportsApi(connection: KnowledgeConnection) {
  const base = `/v1/knowledge/orgs/${id(connection.orgId)}`
  return {
    orgId: connection.orgId,
    plan: (body: KbImportBody) =>
      knowledgeCall<KbImportPlan>(connection, 'POST', `${base}/imports/plan`, {
        json: body,
        timeoutMs: PLAN_TIMEOUT_MS
      }),
    start: (body: KbImportBody, localSkips: readonly KbImportLocalSkipRow[] = []) =>
      knowledgeCall<KbImportStart>(connection, 'POST', `${base}/imports`, {
        json: localSkips.length > 0 ? { ...body, localSkips } : body,
        timeoutMs: PLAN_TIMEOUT_MS
      }),
    list: () =>
      knowledgeCall<{ imports?: KbImport[] }>(connection, 'GET', `${base}/imports`).then(
        (answer): KbResult<KbImport[]> =>
          answer.ok ? { ok: true, value: answer.value.imports ?? [] } : answer
      ),
    get: (importId: string) =>
      knowledgeCall<KbImport>(connection, 'GET', `${base}/imports/${id(importId)}`),
    finish: (importId: string, canceled: boolean) =>
      knowledgeCall<KbImport>(connection, 'POST', `${base}/imports/${id(importId)}/finish`, {
        json: canceled ? { canceled: true } : {}
      }),
    /** Announces one planned file of an import, then sends its bytes. */
    async upload(
      importId: string,
      target: KbImportUploadTarget,
      file: KbUploadFile
    ): Promise<{ ok: true; value: true } | KbImportUploadFailure> {
      const announced = await knowledgeCall<{ item: KbItem; version: KbFileVersion }>(
        connection,
        'POST',
        `${base}/uploads`,
        {
          json: {
            importId,
            ...target,
            name: file.name,
            bytes: file.bytes.byteLength,
            mime: file.mime,
            sha256: file.sha256
          }
        }
      )
      if (!announced.ok) {
        return { ok: false, error: announced.error, announced: false }
      }
      const version = id(announced.value.version.id)
      const sent = await knowledgeCall<unknown>(connection, 'PUT', `${base}/uploads/${version}`, {
        bytes: file.bytes,
        timeoutMs: FILE_TIMEOUT_MS
      })
      if (!sent.ok) {
        await knowledgeCall<unknown>(connection, 'DELETE', `${base}/uploads/${version}`).catch(
          () => null
        )
        return { ok: false, error: sent.error, announced: true }
      }
      return { ok: true, value: true }
    }
  }
}

export type KnowledgeImportsApi = ReturnType<typeof knowledgeImportsApi>
