import { EmbedError, vectorLiteral, type Embedder } from './embed'
import { KB_ERROR_STATUS, KbError, UpstreamError, type KbErrorCode } from './errors'
import type { Blobs } from './storage'
import type { Database } from './supabase'

export const MAX_FILE_BYTES = 25 * 1024 * 1024
const MAX_JSON_BYTES = 16 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
/** How many found passages the second pass chooses from. */
const RERANK_POOL = 30
type Found = { title?: string; heading?: string | null; content?: string }
const rerankText = (found: Found): string =>
  [found.title, found.heading, found.content].filter(Boolean).join('\n')
const VIA = ['app', 'cli', 'agent', 'mcp', 'console']

export type ApiDeps = {
  db: Database
  blobs: Blobs
  embedder: Embedder
  /** Hands a stored upload to the reader (a queue in production). */
  enqueue: (versionId: string) => Promise<void>
}

type Body = Record<string, unknown>

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  })

const refuse = (code: KbErrorCode): Response => json(KB_ERROR_STATUS[code], { error: code })

function bearer(request: Request): string {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) {
    throw new KbError('not_signed_in')
  }
  return token
}

async function readJson(request: Request): Promise<Body> {
  const text = await request.text()
  if (text.length > MAX_JSON_BYTES) {
    throw new KbError('invalid_request')
  }
  try {
    const body: unknown = text ? JSON.parse(text) : {}
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      return body as Body
    }
  } catch {
    // Falls through to the refusal below.
  }
  throw new KbError('invalid_request')
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const id = (value: unknown): string | null =>
  typeof value === 'string' && UUID.test(value) ? value : null
function need<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new KbError('invalid_request')
  }
  return value
}
const via = (value: unknown): string =>
  typeof value === 'string' && VIA.includes(value) ? value : 'app'

/** Recorded with every change in the audit log. */
const context = (request: Request): Body => ({
  ip: request.headers.get('cf-connecting-ip') ?? undefined,
  userAgent: request.headers.get('user-agent')?.slice(0, 200) ?? undefined,
  requestId: request.headers.get('cf-ray') ?? undefined
})

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Old filenames in a header: ASCII fallback plus the real name, percent-encoded. */
const disposition = (name: string): string =>
  `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`

/**
 * The knowledge API under /v1/knowledge. Every call carries the person's own sign-in token and
 * is answered by a database function that checks their access; this layer holds no rules.
 */
export function createApi(deps: ApiDeps) {
  const { db, blobs, embedder } = deps

  async function route(
    request: Request,
    path: string,
    query: URLSearchParams
  ): Promise<Response | null> {
    const method = request.method
    if (path === '/v1/knowledge/health' && method === 'GET') {
      return json(200, { ok: true, model: embedder.model, maxFileBytes: MAX_FILE_BYTES })
    }
    const match = /^\/v1\/knowledge\/orgs\/([^/]+)(\/.*)?$/.exec(path)
    if (!match) {
      return null
    }
    const token = bearer(request)
    const p_org = need(id(match[1]))
    const rest = match[2] ?? ''
    const call = <T = unknown>(name: string, args: Body = {}) =>
      db.asPerson<T>(token, `octotek_kb_${name}`, { p_org, ...args })
    const p_context = context(request)

    if (rest === '/items' && method === 'GET') {
      if (query.get('trashed') === '1') {
        return json(200, await call('trash_list'))
      }
      const parent = query.get('parent')
      return json(
        200,
        await call('children', {
          p_parent: parent ? need(id(parent)) : null,
          p_oversight: query.get('oversight') === '1',
          p_context
        })
      )
    }
    if (rest === '/shared' && method === 'GET') {
      return json(200, await call('shared_with_me'))
    }
    if (rest === '/usage' && method === 'GET') {
      return json(200, await call('usage_get'))
    }
    if (rest === '/folders' && method === 'POST') {
      const body = await readJson(request)
      return json(
        201,
        await call('folder_create', {
          p_parent: body.parentId == null ? null : need(id(body.parentId)),
          p_name: need(text(body.name)),
          p_open: body.open !== false,
          p_context
        })
      )
    }
    if (rest === '/search' && method === 'POST') {
      return search(call, await readJson(request))
    }
    if (rest === '/read' && method === 'POST') {
      const body = await readJson(request)
      return json(
        200,
        await call('section_read', {
          p_item: need(id(body.itemId)),
          p_chunk_index: Number.isInteger(body.chunkIndex) ? body.chunkIndex : 0,
          p_before: Number.isInteger(body.before) ? body.before : 2,
          p_after: Number.isInteger(body.after) ? body.after : 4,
          p_via: via(body.via)
        })
      )
    }
    if (rest === '/uploads' && method === 'POST') {
      const body = await readJson(request)
      const bytes = Number(body.bytes)
      if (!Number.isInteger(bytes) || bytes < 1) {
        throw new KbError('invalid_request')
      }
      const begun = await call<{ item: unknown; version: { id: string } }>('upload_begin', {
        p_parent: body.parentId == null ? null : need(id(body.parentId)),
        p_item: body.itemId == null ? null : need(id(body.itemId)),
        p_name: need(text(body.name)),
        p_bytes: bytes,
        p_mime: text(body.mime) ?? '',
        p_sha256: need(text(body.sha256)).toLowerCase()
      })
      return json(201, {
        item: begun.item,
        version: begun.version,
        uploadPath: `/v1/knowledge/orgs/${p_org}/uploads/${begun.version.id}`
      })
    }
    const upload = /^\/uploads\/([^/]+)$/.exec(rest)
    if (upload) {
      const p_version = need(id(upload[1]))
      if (method === 'PUT') {
        return receive(request, call, p_version)
      }
      if (method === 'DELETE') {
        return json(200, await call('upload_abort', { p_version }))
      }
    }
    const item = /^\/items\/([^/]+)(\/[a-z/]+)?$/.exec(rest)
    if (!item) {
      return null
    }
    const p_item = need(id(item[1]))
    const action = `${method} ${item[2] ?? ''}`.trim()
    switch (action) {
      case 'GET':
        return json(200, await call('item_get', { p_item }))
      case 'PATCH': {
        const body = await readJson(request)
        if (body.parentId !== undefined) {
          return json(
            200,
            await call('item_move', {
              p_item,
              p_new_parent: need(id(body.parentId)),
              p_dry_run: body.dryRun === true,
              p_context
            })
          )
        }
        return json(
          200,
          await call('item_rename', { p_item, p_name: need(text(body.name)), p_context })
        )
      }
      case 'DELETE':
        return json(200, await call('item_delete', { p_item, p_context }))
      case 'POST /trash':
        return json(200, await call('item_trash', { p_item, p_context }))
      case 'POST /restore':
        return json(200, await call('item_restore', { p_item, p_context }))
      case 'GET /access':
        return json(200, await call('access_get', { p_item, p_context }))
      case 'POST /access':
      case 'POST /access/remove': {
        const body = await readJson(request)
        const everyone = body.principalType === 'everyone'
        const who = {
          p_item,
          p_principal_type: everyone ? 'everyone' : 'user',
          p_principal_id: everyone ? null : need(id(body.principalId)),
          p_context
        }
        return json(
          200,
          action === 'POST /access'
            ? await call('access_share', { ...who, p_level: need(text(body.level)) })
            : await call('access_unshare', who)
        )
      }
      case 'POST /access/restrict':
        return json(200, await call('access_restrict', { p_item, p_context }))
      case 'POST /access/inherit':
        return json(200, await call('access_inherit', { p_item, p_context }))
      case 'GET /content':
        return download(call, p_item, via(query.get('via')))
      default:
        return null
    }
  }

  type Call = <T = unknown>(name: string, args?: Body) => Promise<T>

  async function search(call: Call, body: Body): Promise<Response> {
    const query = need(text(body.query)).trim()
    if (!query || query.length > 1000) {
      throw new KbError('invalid_request')
    }
    const limit = Number.isInteger(body.limit) ? Math.min(Math.max(body.limit as number, 1), 20) : 8
    let embedding: string | null = null
    try {
      embedding = vectorLiteral(await embedder.embedQuery(query))
    } catch (error) {
      if (!(error instanceof EmbedError)) {
        throw error
      }
      // The embedding service is down: answer by keywords alone, and say so.
    }
    const rerank = embedder.rerank?.bind(embedder)
    const found = await call<{ results: Found[] }>('search', {
      p_query: query,
      p_embedding: embedding,
      p_model: embedding ? embedder.model : null,
      // A wider net when a second pass will pick the best of it.
      p_limit: rerank ? RERANK_POOL : limit,
      p_via: via(body.via),
      p_min_similarity: embedder.minSimilarity
    })
    let results = found.results
    let reranked = false
    if (rerank && results.length > 1) {
      try {
        const order = await rerank(query, results.map(rerankText))
        results = order.map((index) => results[index])
        reranked = true
      } catch (error) {
        if (!(error instanceof EmbedError)) {
          throw error
        }
        // The second pass is down: the first ranking stands.
      }
    }
    return json(200, {
      results: results.slice(0, limit),
      keywordsOnly: embedding === null,
      reranked
    })
  }

  async function receive(request: Request, call: Call, p_version: string): Promise<Response> {
    const expected = await call<{
      bytes: number
      sha256: string
      storageKey: string
      mime: string
    }>('upload_get', { p_version })
    const declared = Number(request.headers.get('content-length') ?? expected.bytes)
    if (declared > MAX_FILE_BYTES) {
      throw new KbError('file_too_large')
    }
    const bytes = new Uint8Array(await request.arrayBuffer())
    // The limits were checked against what the uploader announced; hold the bytes to it.
    if (bytes.byteLength !== expected.bytes || (await sha256Hex(bytes)) !== expected.sha256) {
      await call('upload_abort', { p_version }).catch(() => {})
      throw new KbError('upload_mismatch')
    }
    await blobs.put(expected.storageKey, bytes, expected.mime)
    const version = await call('upload_complete', { p_version })
    await deps.enqueue(p_version)
    return json(200, { version })
  }

  async function download(call: Call, p_item: string, p_via: string): Promise<Response> {
    const file = await call<{
      storageKey: string
      item: { name: string }
      version: { mime: string; bytes: number }
    }>('file_get', { p_item, p_via })
    const bytes = await blobs.get(file.storageKey)
    if (!bytes) {
      throw new KbError('item_not_found')
    }
    return new Response(bytes, {
      status: 200,
      headers: {
        // Never rendered by a browser: always a download, never sniffed.
        'content-type': 'application/octet-stream',
        'content-disposition': disposition(file.item.name),
        'content-length': String(bytes.byteLength),
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store'
      }
    })
  }

  return {
    /** Null when the path is not this API's, so a host can fall through to its own routes. */
    async handle(request: Request): Promise<Response | null> {
      const url = new URL(request.url)
      const path = url.pathname.replace(/\/+$/, '')
      if (!path.startsWith('/v1/knowledge')) {
        return null
      }
      try {
        return (await route(request, path, url.searchParams)) ?? json(404, { error: 'not_found' })
      } catch (error) {
        if (error instanceof KbError) {
          return refuse(error.code)
        }
        if (error instanceof UpstreamError) {
          console.error('knowledge upstream', error.message)
          return json(502, { error: 'upstream_unavailable' })
        }
        console.error('knowledge error', error)
        return json(500, { error: 'server_error' })
      }
    }
  }
}
