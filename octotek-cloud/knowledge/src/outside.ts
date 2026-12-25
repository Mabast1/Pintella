import type { Embedder } from './embed'
import { KbError, type KbErrorCode } from './errors'
import { find, queryText } from './search'
import type { Database } from './supabase'

// What the public MCP service (octotek-cloud/mcp) may ask. It holds no database key: these few
// questions, over a service binding, are all it can do. The database checks each one.

/** Errors lose their type between services, so refusals travel as values. */
export type Answer<T> = { ok: true; value: T } | { ok: false; error: KbErrorCode }

export type OutsideHit = {
  itemId: string
  title: string
  path: string[]
  chunkIndex: number
  heading: string | null
  pageFrom: number | null
  content: string
  updatedAt: string
}
export type OutsidePart = {
  itemId: string
  title: string
  path: string[]
  updatedAt: string
  passages: Array<{
    chunkIndex: number
    heading: string | null
    pageFrom: number | null
    content: string
  }>
  /** The passage to go on from, or null at the end of the file. */
  next: number | null
}
export type OutsideConnectionMade = {
  connectionId: string
  orgId: string
  userId: string
  expiresAt: string
}

export type OutsideApi = {
  /** The organization behind an address, or null when outside apps are off there or it does not exist. */
  org(slug: string): Promise<Answer<{ id: string; slug: string } | null>>
  start(
    orgId: string,
    app: string,
    clientName: string,
    returnHost: string
  ): Promise<Answer<{ id: string }>>
  finish(signIn: string, codeHash: string): Promise<Answer<OutsideConnectionMade>>
  check(connection: string, orgId: string): Promise<Answer<{ ok: true }>>
  search(
    connection: string,
    orgId: string,
    query: string,
    limit: number
  ): Promise<Answer<{ results: OutsideHit[] }>>
  read(
    connection: string,
    orgId: string,
    item: string,
    from: number,
    limit: number
  ): Promise<Answer<OutsidePart>>
}

async function answer<T>(work: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: true, value: await work() }
  } catch (error) {
    if (error instanceof KbError) {
      return { ok: false, error: error.code }
    }
    throw error
  }
}

export function createOutsideApi({
  db,
  embedder
}: {
  db: Database
  embedder: Embedder
}): OutsideApi {
  const call = <T>(name: string, args: Record<string, unknown>) =>
    db.asService<T>(`octotek_kb_worker_outside_${name}`, args)
  return {
    org: (slug) => answer(() => call('org', { p_slug: slug })),
    start: (orgId, app, clientName, returnHost) =>
      answer(() =>
        call('start', {
          p_org: orgId,
          p_app: app,
          p_client_name: clientName,
          p_return_host: returnHost
        })
      ),
    finish: (signIn, codeHash) =>
      answer(() => call('finish', { p_sign_in: signIn, p_code_hash: codeHash })),
    check: (connection, orgId) =>
      answer(() => call('check', { p_connection: connection, p_org: orgId })),
    search: (connection, orgId, query, limit) =>
      answer(async () => {
        const { results } = await find<OutsideHit>(embedder, queryText(query), limit, (args) =>
          call('search', { p_connection: connection, p_org: orgId, ...args })
        )
        return { results }
      }),
    read: (connection, orgId, item, from, limit) =>
      answer(() =>
        call('read', {
          p_connection: connection,
          p_org: orgId,
          p_item: item,
          p_from: from,
          p_limit: limit
        })
      )
  }
}
