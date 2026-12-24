import {
  ORG_ROLES,
  SUPPORT_ACCESS_HOURS,
  type MemberStatus,
  type OrgRole,
  type RequestContext
} from './types'

export const ORG_NAME_MAX = 80
export const SUPPORT_REASON_MAX = 500
export const EMAIL_MAX = 254
export const GROUP_NAME_MAX = 80
export const GROUP_DESCRIPTION_MAX = 300
/** People one call may add to or remove from a group. */
export const GROUP_USERS_MAX = 200
export const AUDIT_PAGE_DEFAULT = 50
export const AUDIT_PAGE_MAX = 200

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/
const MEMBER_STATUSES: readonly MemberStatus[] = ['active', 'suspended', 'removed']
// Control and bidi characters could disguise a name in the console, the audit log or an email.
const UNSAFE_TEXT = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}

/** Trimmed and lower case, or null when it is not an address. */
export function parseEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  return email.length <= EMAIL_MAX && EMAIL.test(email) && !UNSAFE_TEXT.test(email) ? email : null
}

export function parseRole(value: unknown): OrgRole | null {
  return typeof value === 'string' && (ORG_ROLES as readonly string[]).includes(value)
    ? (value as OrgRole)
    : null
}

export function parseMemberStatus(value: unknown): MemberStatus | null {
  return typeof value === 'string' && (MEMBER_STATUSES as readonly string[]).includes(value)
    ? (value as MemberStatus)
    : null
}

export function parseOrgName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim().replace(/\s+/g, ' ')
  const ok =
    name.length >= 1 &&
    name.length <= ORG_NAME_MAX &&
    !UNSAFE_TEXT.test(name) &&
    !/:\/\/|www\./i.test(name)
  return ok ? name : null
}

/** A group name: trimmed, single spaces, 1 to 80 characters. Null when it is not. */
export function parseGroupName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim().replace(/\s+/g, ' ')
  return name.length >= 1 && name.length <= GROUP_NAME_MAX && !UNSAFE_TEXT.test(name) ? name : null
}

/** Optional: '' clears it. Null when it is not text, too long or holds control characters. */
export function parseGroupDescription(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const description = value.trim().replace(/\s+/g, ' ')
  return description.length <= GROUP_DESCRIPTION_MAX && !UNSAFE_TEXT.test(description)
    ? description
    : null
}

/** 1 to 200 distinct user ids. Null when the list is empty, too long or holds anything else. */
export function parseUserIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > GROUP_USERS_MAX) return null
  return value.every(isUuid) ? [...new Set(value.map((id) => id.toLowerCase()))] : null
}

/** A message for the person who sent a form, shown back on the page they came from. */
export class FormError extends Error {}

export function parseSupportHours(value: unknown): number | null {
  return typeof value === 'number' && SUPPORT_ACCESS_HOURS.includes(value) ? value : null
}

/** Optional: missing or blank is ''. Null when it is not text or too long. */
export function parseSupportReason(value: unknown): string | null {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return null
  const reason = value.trim()
  return reason.length <= SUPPORT_REASON_MAX &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(reason)
    ? reason
    : null
}

/** `limit` and `before` of the audit list, from the query string. Null when either is malformed. */
export function parseAuditPage(
  params: URLSearchParams
): { limit: number; beforeId?: number } | null {
  const limitText = params.get('limit')
  const beforeText = params.get('before')
  const whole = /^[1-9][0-9]{0,15}$/
  if (
    (limitText !== null && !whole.test(limitText)) ||
    (beforeText !== null && !whole.test(beforeText))
  ) {
    return null
  }
  const limit = limitText === null ? AUDIT_PAGE_DEFAULT : Number(limitText)
  if (limit > AUDIT_PAGE_MAX) return null
  return beforeText === null ? { limit } : { limit, beforeId: Number(beforeText) }
}

function header(request: Request, name: string, max: number): string | undefined {
  const value = (request.headers.get(name) ?? '').trim()
  return value ? value.slice(0, max) : undefined
}

/** Where the request came from, for the audit log. */
export function requestContext(request: Request): RequestContext {
  const forwarded = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
  const ip =
    header(request, 'cf-connecting-ip', 64) ?? (forwarded ? forwarded.slice(0, 64) : undefined)
  const userAgent = header(request, 'user-agent', 256)
  const requestId = header(request, 'cf-ray', 64)
  return {
    ...(ip ? { ip } : {}),
    ...(userAgent ? { userAgent } : {}),
    ...(requestId ? { requestId } : {})
  }
}

/** The body as text, or null once it passes maxBytes; stops reading there. */
export async function readLimitedText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > maxBytes) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    all.set(chunk, at)
    at += chunk.byteLength
  }
  return new TextDecoder().decode(all)
}

/** Per worker instance: a backstop for a looping or abusive client, not an exact quota. */
export function createRateLimiter(options: {
  perWindow: number
  windowMs: number
  now: () => number
}): (key: string) => boolean {
  const calls = new Map<string, number[]>()
  return (key) => {
    const at = options.now()
    const recent = (calls.get(key) ?? []).filter((time) => at - time < options.windowMs)
    if (recent.length >= options.perWindow) {
      calls.set(key, recent)
      return true
    }
    recent.push(at)
    calls.set(key, recent)
    if (calls.size > 10_000) {
      calls.clear()
    }
    return false
  }
}
