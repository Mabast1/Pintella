// OctoTEK: the knowledge base for the signed-in person, in the organization they are working in.
import { createHash } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { OCTOTEK_LOGIN_ACTIVE } from '../../../shared/branding/cloud-sign-in'
import {
  KB_MAX_FILE_BYTES,
  kbMimeForName,
  type KbPerson,
  type KbResult,
  type KbStatus,
  type KbUploadResult
} from '../../../shared/octotek/knowledge'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { currentAccount, getActiveOctotekWorkspace } from '../workspaces/desktop-workspaces'
import { WorkspacesRequestError } from '../workspaces/workspaces-client'
import {
  KnowledgeAuthError,
  knowledgeApi,
  knowledgeHealth,
  organizationPeople,
  type KnowledgeApi,
  type KnowledgeConnection,
  type KnowledgeFetch
} from './knowledge-client'

/** `organization` is the one the person is working in; `private` is their own library. */
export type KnowledgeScope = 'organization' | 'private'

const HEALTH_GAP_MS = 5 * 60_000
const fetchImpl: KnowledgeFetch = (url, init) => mainSessionFetch(url, init)
const fail = <T>(error: string): KbResult<T> => ({ ok: false, error })

let health: { at: number; maxFileBytes: number | null } | null = null

async function maxFileBytes(apiBaseUrl: string): Promise<number | null> {
  if (!health || Date.now() - health.at > HEALTH_GAP_MS) {
    const answer = await knowledgeHealth(fetchImpl, apiBaseUrl)
    health = { at: Date.now(), maxFileBytes: answer?.maxFileBytes ?? null }
  }
  return health.maxFileBytes
}

const NOT_AVAILABLE: KbStatus = {
  available: false,
  signedIn: false,
  orgId: null,
  orgName: null,
  personal: true,
  role: null,
  maxFileBytes: null
}

export async function getKnowledgeStatus(
  scope: KnowledgeScope = 'organization'
): Promise<KbStatus> {
  const account = OCTOTEK_LOGIN_ACTIVE ? await currentAccount() : null
  if (!account) {
    return NOT_AVAILABLE
  }
  const limit = await maxFileBytes(account.apiBaseUrl)
  const active = scope === 'organization' ? await getActiveOctotekWorkspace() : null
  const team = active && active.kind === 'team' ? active : null
  return {
    available: limit !== null,
    signedIn: true,
    orgId: team?.id ?? account.userId,
    orgName: team?.name ?? null,
    personal: !team,
    role: team?.role ?? 'owner',
    maxFileBytes: limit
  }
}

async function connect<T>(
  scope: KnowledgeScope,
  operation: (connection: KnowledgeConnection) => Promise<KbResult<T>>
): Promise<KbResult<T>> {
  const account = OCTOTEK_LOGIN_ACTIVE ? await currentAccount() : null
  if (!account) {
    return fail('not_signed_in')
  }
  const active = scope === 'organization' ? await getActiveOctotekWorkspace() : null
  const orgId = active && active.kind === 'team' ? active.id : account.userId
  try {
    const result = await account.withAccessToken((accessToken) =>
      operation({ fetch: fetchImpl, apiBaseUrl: account.apiBaseUrl, accessToken, orgId }).catch(
        (error: unknown) => {
          // Lets the session refresh once on an expired token, as the organizations calls do.
          throw error instanceof KnowledgeAuthError ? new WorkspacesRequestError(401) : error
        }
      )
    )
    return result ? result.value : fail('not_signed_in')
  } catch (error) {
    console.warn('[octotek-knowledge] call failed', error)
    return fail(error instanceof WorkspacesRequestError ? 'not_signed_in' : 'network_error')
  }
}

/** Runs knowledge calls as the signed-in person; every refusal is a code in the result. */
export function withKnowledge<T>(
  scope: KnowledgeScope,
  operation: (api: KnowledgeApi) => Promise<KbResult<T>>
): Promise<KbResult<T>> {
  return connect(scope, (connection) => operation(knowledgeApi(connection)))
}

export function listKnowledgePeople(): Promise<KbResult<KbPerson[]>> {
  return connect('organization', organizationPeople)
}

/** Uploads a file from this computer into a folder, or as a new version of a file. */
export async function uploadKnowledgeFile(
  scope: KnowledgeScope,
  target: { parentId: string } | { itemId: string },
  filePath: string,
  name?: string
): Promise<KbResult<KbUploadResult>> {
  const fileName = (name ?? basename(filePath)).trim()
  const mime = kbMimeForName(fileName)
  if (!mime) {
    return fail('unsupported_type')
  }
  let bytes: Buffer
  try {
    const info = await stat(filePath)
    if (!info.isFile()) {
      return fail('file_unreadable')
    }
    if (info.size > KB_MAX_FILE_BYTES) {
      return fail('file_too_large')
    }
    bytes = await readFile(filePath)
  } catch {
    return fail('file_unreadable')
  }
  if (bytes.byteLength === 0) {
    return fail('file_unreadable')
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  return withKnowledge(scope, (api) => api.upload(target, { name: fileName, mime, sha256, bytes }))
}

/** Saves the original of a file to a path on this computer. */
export async function saveKnowledgeFile(
  scope: KnowledgeScope,
  itemId: string,
  destinationPath: string
): Promise<KbResult<{ path: string; bytes: number }>> {
  const content = await withKnowledge(scope, (api) => api.download(itemId))
  if (!content.ok) {
    return content
  }
  try {
    await writeFile(destinationPath, content.value)
  } catch {
    return fail('file_unreadable')
  }
  return { ok: true, value: { path: destinationPath, bytes: content.value.byteLength } }
}
