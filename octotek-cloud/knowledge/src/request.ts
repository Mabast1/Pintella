import { KB_ERROR_STATUS, KbError, type KbErrorCode } from './errors'

export type Body = Record<string, unknown>
/** A database function called as the signed-in person, inside the organization of the route. */
export type Call = <T = unknown>(name: string, args?: Body) => Promise<T>

export const MAX_JSON_BYTES = 16 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  })

export const refuse = (code: KbErrorCode): Response => json(KB_ERROR_STATUS[code], { error: code })

/** The body as a JSON object. Anything else, or more than maxBytes, is invalid_request. */
export async function readJson(request: Request, maxBytes = MAX_JSON_BYTES): Promise<Body> {
  // A body that announces itself as too large is refused before it is read.
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) {
    throw new KbError('invalid_request')
  }
  const text = await request.text()
  if (text.length > maxBytes) {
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

export const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
export const id = (value: unknown): string | null =>
  typeof value === 'string' && UUID.test(value) ? value : null
export function need<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new KbError('invalid_request')
  }
  return value
}

const VIA = ['app', 'cli', 'agent', 'mcp', 'console']
/** Where a read came from, for the audit log. Anything unknown counts as the app. */
export const via = (value: unknown): string =>
  typeof value === 'string' && VIA.includes(value) ? value : 'app'
