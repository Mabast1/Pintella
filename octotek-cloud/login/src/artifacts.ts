import { marked } from 'marked'
import { randomToken, safeEqual, seal, sha256Hex, unseal } from './crypto'

/**
 * Artifact sharing: the desktop app's /v1/artifacts contract (list, create, update, delete) plus
 * the public page every share link opens (/a/<slug>).
 */

export const ARTIFACT_TTL_MS = 30 * 24 * 60 * 60_000
export const MAX_ARTIFACT_CONTENT_BYTES = 10 * 1024 * 1024
const MAX_ARTIFACT_BODY_BYTES = 11 * 1024 * 1024
const PAGE_SIZE = 50
const CONTENT_TYPES = ['text/html', 'text/markdown'] as const
type SourceContentType = (typeof CONTENT_TYPES)[number]

/** A stored artifact. `html` is what the share link serves; markdown is rendered on write. */
export type StoredArtifact = {
  slug: string
  userId: string
  title: string | null
  originalFileName: string | null
  sourceContentType: SourceContentType
  html: string
  byteSize: number
  /** The edit token, sealed with the service secret so a create can be replayed. */
  sealedEditToken: string
  editTokenHash: string
  idempotencyKey: string | null
  createdAt: number
  updatedAt: number
  expiresAt: number
}

export type ArtifactSummary = Omit<StoredArtifact, 'html'>

export interface ArtifactStore {
  insert(artifact: StoredArtifact): Promise<'inserted' | 'duplicate'>
  /** Without its html: list rows stay small. */
  findByIdempotencyKey(userId: string, key: string): Promise<ArtifactSummary | null>
  get(slug: string): Promise<StoredArtifact | null>
  getSummary(slug: string): Promise<ArtifactSummary | null>
  update(
    slug: string,
    fields: Pick<
      StoredArtifact,
      | 'title'
      | 'originalFileName'
      | 'sourceContentType'
      | 'html'
      | 'byteSize'
      | 'updatedAt'
      | 'expiresAt'
    >
  ): Promise<ArtifactSummary | null>
  remove(slug: string): Promise<void>
  /** Newest first. */
  list(userId: string, offset: number, limit: number): Promise<ArtifactSummary[]>
}

export type ArtifactRouteDeps = {
  store: ArtifactStore
  codeSecret: string
  /** Throws the handler's 401 when the bearer token is missing or invalid. */
  requireUserId: (request: Request) => Promise<string>
  /** Builds a share link for a slug. */
  shareUrl: (request: Request, slug: string) => string
  now: () => number
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  })
}

function errorJson(status: number, code: string): Response {
  return json(status, { error: code, code })
}

function metadata(artifact: ArtifactSummary) {
  return {
    version: 1 as const,
    slug: artifact.slug,
    title: artifact.title,
    originalFileName: artifact.originalFileName,
    sourceContentType: artifact.sourceContentType,
    renderedContentType: 'text/html' as const,
    createdAt: new Date(artifact.createdAt).toISOString(),
    updatedAt: new Date(artifact.updatedAt).toISOString(),
    expiresAt: new Date(artifact.expiresAt).toISOString(),
    byteSize: artifact.byteSize,
    deletedAt: null
  }
}

function item(artifact: ArtifactSummary, link: (slug: string) => string) {
  return { artifact: metadata(artifact), shareUrl: link(artifact.slug) }
}

type WriteBody = {
  content: string
  contentType: SourceContentType
  fileName: string
  title: string | null
  byteSize: number
}

async function readWriteBody(request: Request): Promise<WriteBody | Response> {
  const text = await request.text()
  if (text.length > MAX_ARTIFACT_BODY_BYTES) {
    return errorJson(413, 'artifact_too_large')
  }
  let body: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return errorJson(400, 'invalid_json')
    }
    body = parsed as Record<string, unknown>
  } catch {
    return errorJson(400, 'invalid_json')
  }
  const { content, contentType, fileName, title } = body
  if (
    typeof content !== 'string' ||
    typeof fileName !== 'string' ||
    !fileName.trim() ||
    fileName.length > 512 ||
    !CONTENT_TYPES.includes(contentType as SourceContentType) ||
    (title !== undefined && (typeof title !== 'string' || title.length > 512))
  ) {
    return errorJson(400, 'invalid_artifact')
  }
  const byteSize = new TextEncoder().encode(content).byteLength
  if (byteSize > MAX_ARTIFACT_CONTENT_BYTES) {
    return errorJson(413, 'artifact_too_large')
  }
  return {
    content,
    contentType: contentType as SourceContentType,
    fileName: fileName.trim(),
    title: typeof title === 'string' && title.trim() ? title.trim() : null,
    byteSize
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** Markdown becomes a plain, readable page; HTML is served as written. */
export function renderArtifact(
  body: Pick<WriteBody, 'content' | 'contentType' | 'fileName' | 'title'>
): string {
  if (body.contentType === 'text/html') {
    return body.content
  }
  const title = escapeHtml(body.title ?? body.fileName)
  const rendered = marked.parse(body.content, { async: false, gfm: true }) as string
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #F6EDE6; color: #2A2530; }
main { max-width: 760px; margin: 0 auto; padding: 48px 24px 80px; }
a { color: #C8284B; }
pre { background: rgba(42,37,48,.06); padding: 12px 16px; border-radius: 8px; overflow-x: auto; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .9em; }
table { border-collapse: collapse; } th, td { border: 1px solid rgba(42,37,48,.2); padding: 6px 10px; }
img { max-width: 100%; }
blockquote { margin: 0; padding-left: 16px; border-left: 3px solid #F24E6E; color: rgba(42,37,48,.75); }
@media (prefers-color-scheme: dark) {
  body { background: #1E1A22; color: #F6EDE6; }
  a { color: #F7B6C8; }
  pre { background: rgba(246,237,230,.08); }
  th, td { border-color: rgba(246,237,230,.2); }
  blockquote { color: rgba(246,237,230,.75); }
}
</style>
</head>
<body><main>
${rendered}
</main></body>
</html>`
}

function editTokenMatches(artifact: ArtifactSummary, token: string | null): boolean {
  return token === null || safeEqual(artifact.editTokenHash, sha256Hex(token))
}

const SLUG_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/** Owner-only API under /v1/artifacts. Returns null for paths it does not serve. */
export async function handleArtifactApi(
  request: Request,
  path: string,
  deps: ArtifactRouteDeps
): Promise<Response | null> {
  if (path !== '/v1/artifacts' && !path.startsWith('/v1/artifacts/')) {
    return null
  }
  const { store, codeSecret, now } = deps
  const slug =
    path === '/v1/artifacts' ? null : decodeURIComponent(path.slice('/v1/artifacts/'.length))
  if (slug !== null && !SLUG_PATTERN.test(slug)) {
    return errorJson(404, 'artifact_not_found')
  }
  const userId = await deps.requireUserId(request)
  const shareLink = (artifactSlug: string) => deps.shareUrl(request, artifactSlug)

  if (slug === null && request.method === 'GET') {
    const cursor = new URL(request.url).searchParams.get('cursor')
    const offset = cursor && /^\d{1,7}$/.test(cursor) ? Number(cursor) : 0
    const rows = await store.list(userId, offset, PAGE_SIZE + 1)
    const page = rows.slice(0, PAGE_SIZE)
    return json(200, {
      artifacts: page.map((row) => item(row, shareLink)),
      ...(rows.length > PAGE_SIZE ? { nextCursor: String(offset + PAGE_SIZE) } : {})
    })
  }

  if (slug === null && request.method === 'POST') {
    const idempotencyKey = request.headers.get('idempotency-key')?.trim().slice(0, 200) || null
    if (idempotencyKey) {
      const existing = await store.findByIdempotencyKey(userId, idempotencyKey)
      if (existing) {
        return json(200, {
          ...item(existing, shareLink),
          editToken: unseal(existing.sealedEditToken, codeSecret)
        })
      }
    }
    const body = await readWriteBody(request)
    if (body instanceof Response) {
      return body
    }
    const at = now()
    const editToken = randomToken(32)
    const artifact: StoredArtifact = {
      slug: randomToken(12),
      userId,
      title: body.title,
      originalFileName: body.fileName,
      sourceContentType: body.contentType,
      html: renderArtifact(body),
      byteSize: body.byteSize,
      sealedEditToken: seal(editToken, codeSecret),
      editTokenHash: sha256Hex(editToken),
      idempotencyKey,
      createdAt: at,
      updatedAt: at,
      expiresAt: at + ARTIFACT_TTL_MS
    }
    if ((await store.insert(artifact)) === 'duplicate' && idempotencyKey) {
      // A concurrent replay of the same create won the race: answer with its artifact.
      const existing = await store.findByIdempotencyKey(userId, idempotencyKey)
      if (existing) {
        return json(200, {
          ...item(existing, shareLink),
          editToken: unseal(existing.sealedEditToken, codeSecret)
        })
      }
    }
    return json(201, { ...item(artifact, shareLink), editToken })
  }

  if (slug !== null && (request.method === 'PUT' || request.method === 'DELETE')) {
    const existing = await store.getSummary(slug)
    const editToken = request.headers.get('x-orca-edit-token')
    if (!existing || existing.userId !== userId) {
      return errorJson(404, 'artifact_not_found')
    }
    if (!editTokenMatches(existing, editToken)) {
      return errorJson(403, 'artifact_edit_token_invalid')
    }
    if (request.method === 'DELETE') {
      await store.remove(slug)
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
    }
    const body = await readWriteBody(request)
    if (body instanceof Response) {
      return body
    }
    const at = now()
    const updated = await store.update(slug, {
      title: body.title,
      originalFileName: body.fileName,
      sourceContentType: body.contentType,
      html: renderArtifact(body),
      byteSize: body.byteSize,
      updatedAt: at,
      expiresAt: at + ARTIFACT_TTL_MS
    })
    if (!updated) {
      return errorJson(404, 'artifact_not_found')
    }
    return json(200, item(updated, shareLink))
  }

  return errorJson(405, 'method_not_allowed')
}

/**
 * Anyone with the link can open /a/<slug>. The page runs in a CSP sandbox without
 * allow-same-origin, so its scripts get an opaque origin and cannot reach this service.
 */
export async function handleArtifactPage(
  request: Request,
  path: string,
  deps: Pick<ArtifactRouteDeps, 'store' | 'now'>,
  notFoundPage: (title: string, body: string) => string
): Promise<Response | null> {
  if (!path.startsWith('/a/') || (request.method !== 'GET' && request.method !== 'HEAD')) {
    return null
  }
  return artifactPage(request, decodeURIComponent(path.slice(3)), deps, notFoundPage)
}

/** The share host serves only pages: /<slug> (and old /a/<slug> links). Everything else is 404. */
export async function handleShareHostRequest(
  request: Request,
  path: string,
  deps: Pick<ArtifactRouteDeps, 'store' | 'now'>,
  messagePage: (title: string, body: string) => string
): Promise<Response> {
  const slug = path.startsWith('/a/') ? path.slice(3) : path.slice(1)
  if ((request.method !== 'GET' && request.method !== 'HEAD') || slug.includes('/')) {
    return new Response('Not found', { status: 404 })
  }
  return artifactPage(request, decodeURIComponent(slug), deps, messagePage)
}

async function artifactPage(
  request: Request,
  slug: string,
  deps: Pick<ArtifactRouteDeps, 'store' | 'now'>,
  notFoundPage: (title: string, body: string) => string
): Promise<Response> {
  const artifact = SLUG_PATTERN.test(slug) ? await deps.store.get(slug) : null
  if (!artifact || artifact.expiresAt <= deps.now()) {
    return new Response(
      notFoundPage('Link not available', 'This shared page was removed or has expired.'),
      {
        status: artifact ? 410 : 404,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy':
            "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"
        }
      }
    )
  }
  return new Response(request.method === 'HEAD' ? null : artifact.html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, max-age=60',
      'content-security-policy':
        'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex'
    }
  })
}
