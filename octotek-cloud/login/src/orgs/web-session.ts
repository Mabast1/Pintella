// Cookie and redirect helpers for the organization console (/company, /join, /connect).
import { seal, unseal } from '../crypto'
import { isInviteSecret } from './invite-links'
import { isUuid } from './validate'

// Lax, not Strict: the emailed sign-in link and invite links arrive from a mail client.
// Every POST also checks Origin, so Lax does not open the forms to other sites.
export function cookie(name: string, value: string, maxAgeMs: number): string {
  return `${name}=${value}; Path=/; Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}; Secure; HttpOnly; SameSite=Lax`
}

export const clearCookie = (name: string) => cookie(name, '', 0)

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return null
}

// A key label of its own, so a staff portal cookie can never open as an organization one.
const keyOf = (secret: string) => `company:${secret}`

export function sealJson(value: unknown, secret: string): string {
  return seal(JSON.stringify(value), keyOf(secret))
}

export function openJson<T>(request: Request, name: string, secret: string): T | null {
  const raw = readCookie(request, name)
  if (!raw) return null
  try {
    const value: unknown = JSON.parse(unseal(raw, keyOf(secret)))
    return value && typeof value === 'object' ? (value as T) : null
  } catch {
    return null
  }
}

const JOIN_PATH = /^\/join\/([^/]+)$/

const CONNECT_PATH = /^\/connect\/([^/]+)$/

/** The id in a /connect/<id> path (an outside AI app waiting for a yes), or null. */
export function connectIdOf(path: string | null): string | null {
  const id = path ? CONNECT_PATH.exec(path)?.[1] : undefined
  return isUuid(id) ? id : null
}

/** The invite secret of a /join/<secret> path, or null. */
export function joinSecretOf(path: string | null): string | null {
  const secret = path ? JOIN_PATH.exec(path)?.[1] : undefined
  return isInviteSecret(secret) ? secret : null
}

/** Where sign-in may return to: a path of this site under /company, /join or /connect, or null. */
export function safeNext(value: string | null | undefined): string | null {
  if (!value || value.length > 300 || !value.startsWith('/') || value.startsWith('//')) return null
  if (/[\\\u0000-\u0020\u007f]/.test(value)) return null
  let url: URL
  try {
    url = new URL(value, 'https://next.invalid')
  } catch {
    return null
  }
  if (url.origin !== 'https://next.invalid' || url.hash) return null
  const path = url.pathname
  if (path === '/company' || path.startsWith('/company/')) return `${path}${url.search}`
  return (joinSecretOf(path) || connectIdOf(path)) && !url.search ? path : null
}
