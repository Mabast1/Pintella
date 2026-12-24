// OctoTEK: HTTP calls to the knowledge service. Every refusal comes back as a code, never a throw.
import type {
  KbAccess,
  KbItem,
  KbLevel,
  KbMovePreview,
  KbPerson,
  KbPrincipalType,
  KbResult,
  KbSearchAnswer,
  KbSection,
  KbUploadResult,
  KbUsage
} from '../../../shared/octotek/knowledge'

export type KnowledgeFetch = (url: string, init: RequestInit) => Promise<Response>

/** A 401, thrown so the caller's session refresh can run once and try again. */
export class KnowledgeAuthError extends Error {
  constructor() {
    super('octotek_knowledge_unauthorized')
    this.name = 'KnowledgeAuthError'
  }
}

export type KnowledgeConnection = {
  fetch: KnowledgeFetch
  apiBaseUrl: string
  accessToken: string
  orgId: string
}

const JSON_TIMEOUT_MS = 30_000
export const FILE_TIMEOUT_MS = 5 * 60_000
const CODE = /^[a-z][a-z0-9_]{1,63}$/

const fail = <T>(error: string): KbResult<T> => ({ ok: false, error })

async function refusal<T>(response: Response): Promise<KbResult<T>> {
  if (response.status === 401) {
    throw new KnowledgeAuthError()
  }
  const body: unknown = await response.json().catch(() => null)
  const code = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined
  if (typeof code === 'string' && CODE.test(code) && response.status < 500) {
    // A 404 with no code of ours means the service itself is switched off.
    return fail(code === 'not_found' ? 'not_available' : code)
  }
  return fail(response.status === 404 ? 'not_available' : 'server_error')
}

async function send(
  connection: Pick<KnowledgeConnection, 'fetch' | 'apiBaseUrl' | 'accessToken'>,
  method: string,
  path: string,
  init: { json?: unknown; bytes?: Uint8Array; timeoutMs?: number } = {}
): Promise<Response | KbResult<never>> {
  const headers: Record<string, string> = { authorization: `Bearer ${connection.accessToken}` }
  let body: BodyInit | undefined
  if (init.json !== undefined) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(init.json)
  } else if (init.bytes) {
    headers['content-type'] = 'application/octet-stream'
    body = Buffer.from(init.bytes)
  }
  try {
    return await connection.fetch(new URL(path, `${connection.apiBaseUrl}/`).toString(), {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(init.timeoutMs ?? JSON_TIMEOUT_MS)
    })
  } catch {
    return fail('network_error')
  }
}

/** One JSON call; `knowledge-imports-client` uses it for groups and imports. */
export async function knowledgeCall<T>(
  connection: Pick<KnowledgeConnection, 'fetch' | 'apiBaseUrl' | 'accessToken'>,
  method: string,
  path: string,
  init?: { json?: unknown; bytes?: Uint8Array; timeoutMs?: number }
): Promise<KbResult<T>> {
  const response = await send(connection, method, path, init)
  if (!(response instanceof Response)) {
    return response
  }
  if (!response.ok) {
    return refusal(response)
  }
  const value: unknown = await response.json().catch(() => undefined)
  if (value === undefined) {
    return fail('server_error')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the service answers each route with the shape its caller names; nothing here can check a generic T.
  return { ok: true, value: value as T }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const id = (value: string): string => encodeURIComponent(value)

export type KnowledgeHealth = {
  ok: boolean
  model: string
  maxFileBytes: number
  features?: unknown
}

const isKnowledgeHealth = (body: unknown): body is KnowledgeHealth =>
  isRecord(body) && 'maxFileBytes' in body

/** Null when the service has knowledge switched off or cannot be reached. */
export async function knowledgeHealth(
  fetchImpl: KnowledgeFetch,
  apiBaseUrl: string
): Promise<KnowledgeHealth | null> {
  try {
    const response = await fetchImpl(new URL('/v1/knowledge/health', `${apiBaseUrl}/`).toString(), {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(JSON_TIMEOUT_MS)
    })
    const body: unknown = response.ok ? await response.json() : null
    return isKnowledgeHealth(body) ? body : null
  } catch {
    return null
  }
}

/** The people of an organization, from the organizations API, for the share picker. */
export async function organizationPeople(
  connection: KnowledgeConnection
): Promise<KbResult<KbPerson[]>> {
  const roster = await knowledgeCall<{ members?: unknown }>(
    connection,
    'GET',
    `/v1/orgs/${id(connection.orgId)}/members`
  )
  if (!roster.ok) {
    return roster
  }
  const members: unknown[] = Array.isArray(roster.value.members) ? roster.value.members : []
  const people: KbPerson[] = []
  for (const member of members) {
    if (isRecord(member) && typeof member.userId === 'string' && member.status === 'active') {
      people.push({
        userId: member.userId,
        email: typeof member.email === 'string' ? member.email : null,
        name: typeof member.name === 'string' ? member.name : null,
        role: typeof member.role === 'string' ? member.role : 'member'
      })
    }
  }
  return { ok: true, value: people }
}

export type KbGrantTarget = { principalType: KbPrincipalType; principalId: string | null }

/** The calls of one organization's knowledge base, made as the signed-in person. */
export function knowledgeApi(connection: KnowledgeConnection) {
  const base = `/v1/knowledge/orgs/${id(connection.orgId)}`
  const item = (itemId: string): string => `${base}/items/${id(itemId)}`
  const items = (path: string): Promise<KbResult<KbItem[]>> =>
    knowledgeCall<{ items: KbItem[] }>(connection, 'GET', path).then((result) =>
      result.ok ? { ok: true, value: result.value.items ?? [] } : result
    )
  return {
    list: (options: { parentId?: string | null; trashed?: boolean; oversight?: boolean } = {}) => {
      const query = new URLSearchParams()
      if (options.parentId) {
        query.set('parent', options.parentId)
      }
      if (options.trashed) {
        query.set('trashed', '1')
      }
      if (options.oversight) {
        query.set('oversight', '1')
      }
      const text = query.toString()
      return items(`${base}/items${text ? `?${text}` : ''}`)
    },
    sharedWithMe: () => items(`${base}/shared`),
    usage: () => knowledgeCall<KbUsage>(connection, 'GET', `${base}/usage`),
    get: (itemId: string) => knowledgeCall<KbItem>(connection, 'GET', item(itemId)),
    createFolder: (parentId: string | null, name: string, open?: boolean) =>
      knowledgeCall<KbItem>(connection, 'POST', `${base}/folders`, {
        json: { parentId, name, open }
      }),
    rename: (itemId: string, name: string) =>
      knowledgeCall<KbItem>(connection, 'PATCH', item(itemId), { json: { name } }),
    previewMove: (itemId: string, parentId: string) =>
      knowledgeCall<KbMovePreview>(connection, 'PATCH', item(itemId), {
        json: { parentId, dryRun: true }
      }),
    move: (itemId: string, parentId: string) =>
      knowledgeCall<KbItem>(connection, 'PATCH', item(itemId), { json: { parentId } }),
    trash: (itemId: string) => knowledgeCall<KbItem>(connection, 'POST', `${item(itemId)}/trash`),
    restore: (itemId: string) =>
      knowledgeCall<KbItem>(connection, 'POST', `${item(itemId)}/restore`),
    remove: (itemId: string) => knowledgeCall<unknown>(connection, 'DELETE', item(itemId)),
    access: (itemId: string) =>
      knowledgeCall<KbAccess>(connection, 'GET', `${item(itemId)}/access`),
    share: (itemId: string, target: KbGrantTarget, level: KbLevel) =>
      knowledgeCall<KbAccess>(connection, 'POST', `${item(itemId)}/access`, {
        json: { ...target, level }
      }),
    unshare: (itemId: string, target: KbGrantTarget) =>
      knowledgeCall<KbAccess>(connection, 'POST', `${item(itemId)}/access/remove`, {
        json: target
      }),
    restrict: (itemId: string) =>
      knowledgeCall<KbAccess>(connection, 'POST', `${item(itemId)}/access/restrict`),
    inherit: (itemId: string) =>
      knowledgeCall<KbAccess>(connection, 'POST', `${item(itemId)}/access/inherit`),
    search: (query: string, limit: number, via: string) =>
      knowledgeCall<KbSearchAnswer>(connection, 'POST', `${base}/search`, {
        json: { query, limit, via }
      }),
    read: (itemId: string, chunkIndex: number, before: number, after: number, via: string) =>
      knowledgeCall<KbSection>(connection, 'POST', `${base}/read`, {
        json: { itemId, chunkIndex, before, after, via }
      }),
    /** Announces a file, then sends its bytes; an upload that fails half way is given up cleanly. */
    async upload(target: { parentId: string } | { itemId: string }, file: KbUploadFile) {
      const announced = await knowledgeCall<KbUploadResult>(connection, 'POST', `${base}/uploads`, {
        json: {
          ...target,
          name: file.name,
          bytes: file.bytes.byteLength,
          mime: file.mime,
          sha256: file.sha256
        }
      })
      if (!announced.ok) {
        return announced
      }
      const version = id(announced.value.version.id)
      const sent = await knowledgeCall<{ version: KbUploadResult['version'] }>(
        connection,
        'PUT',
        `${base}/uploads/${version}`,
        { bytes: file.bytes, timeoutMs: FILE_TIMEOUT_MS }
      )
      if (!sent.ok) {
        await knowledgeCall<unknown>(connection, 'DELETE', `${base}/uploads/${version}`).catch(
          () => null
        )
        return sent
      }
      return {
        ok: true,
        value: { item: announced.value.item, version: sent.value.version }
      } satisfies KbResult<KbUploadResult>
    },
    async download(itemId: string): Promise<KbResult<Uint8Array>> {
      const response = await send(connection, 'GET', `${item(itemId)}/content`, {
        timeoutMs: FILE_TIMEOUT_MS
      })
      if (!(response instanceof Response)) {
        return response
      }
      if (!response.ok) {
        return refusal(response)
      }
      return { ok: true, value: new Uint8Array(await response.arrayBuffer()) }
    }
  }
}

export type KbUploadFile = { name: string; mime: string; sha256: string; bytes: Uint8Array }
export type KnowledgeApi = ReturnType<typeof knowledgeApi>
