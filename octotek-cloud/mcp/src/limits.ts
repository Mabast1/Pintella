import { ticketIn, ticketOf } from './oauth'
import type { Env } from './env'

/** Far more than the real apps send. Everything sent to register is kept, so it stays small. */
const MOST_BYTES: Record<string, number> = {
  '/oauth/register': 8 * 1024,
  '/oauth/token': 16 * 1024
}

/** The same request with its body read, or null when that is too long whatever its headers say. */
export async function withinSize(request: Request): Promise<Request | null> {
  const url = new URL(request.url)
  const most = request.method === 'POST' ? MOST_BYTES[url.pathname] : undefined
  if (!most || !request.body) {
    return request
  }
  const body = new Uint8Array(most)
  const reader = request.body.getReader()
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    if (size + value.byteLength > most) {
      reader.cancel().catch(() => undefined)
      return null
    }
    body.set(value, size)
    size += value.byteLength
  }
  return new Request(request.url, {
    method: 'POST',
    headers: request.headers,
    body: body.slice(0, size)
  })
}

/** One IPv6 visitor holds a whole /64, so that part of the address counts as one. */
export function visitorOf(request: Request): string {
  const address = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  if (!address.includes(':')) {
    return address
  }
  const [start, end] = address.toLowerCase().split('::')
  const left = start ? start.split(':') : []
  const right = end ? end.split(':') : []
  const zeros = end === undefined ? 0 : Math.max(0, 8 - left.length - right.length)
  const network = [...left, ...Array<string>(zeros).fill('0'), ...right].slice(0, 4)
  return `${network.map((part) => part.replace(/^0+(?=.)/, '')).join(':')}::/64`
}

/**
 * Whose allowance a request uses up. Claude and ChatGPT send everyone's requests and renewals from
 * their own few addresses, so a ticket pays for itself. It is looked up first (one cheap read):
 * made-up tickets use up the allowance of the address they come from.
 */
export async function payerOf(request: Request, env: Env): Promise<string> {
  const { pathname } = new URL(request.url)
  const sent =
    pathname === '/oauth/token' && request.method === 'POST'
      ? ticketIn(await request.clone().text())
      : pathname.startsWith('/o/')
        ? /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1]
        : null
  const ticket = ticketOf(sent)
  // The library's own name for the sign-in behind a ticket; it keeps it as long as the ticket works.
  const known = ticket && (await env.OAUTH_KV.get(`grant:${ticket.grant}`)) !== null
  return known ? ticket.grant : visitorOf(request)
}
