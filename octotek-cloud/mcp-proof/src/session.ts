import { personOf, type Person } from './library'

const COOKIE = '__Host-pintella-proof'
const HOURS = 8
const encoder = new TextEncoder()

async function sign(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Compares hashes, so the time taken says nothing about the text. */
export async function sameText(a: string, b: string): Promise<boolean> {
  const salt = crypto.randomUUID()
  return (await sign(salt, a)) === (await sign(salt, b))
}

export async function sessionCookie(secret: string, person: string, now = Date.now()) {
  const value = `${person}.${now + HOURS * 3_600_000}`
  return `${COOKIE}=${value}.${await sign(secret, value)}; Path=/; Max-Age=${HOURS * 3600}; Secure; HttpOnly; SameSite=Lax`
}

export const ENDED_COOKIE = `${COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`

export async function sessionPerson(
  secret: string,
  request: Request,
  now = Date.now()
): Promise<Person | null> {
  const cookies = (request.headers.get('Cookie') ?? '').split(/;\s*/)
  const found = cookies.find((entry) => entry.startsWith(`${COOKIE}=`))
  const [person, until, mark] = (found?.slice(COOKIE.length + 1) ?? '').split('.')
  if (!person || !until || !mark || Number(until) < now) {
    return null
  }
  return (await sameText(mark, await sign(secret, `${person}.${until}`))) ? personOf(person) : null
}

/** Only pages of this service may be opened after signing in. */
export function safeNext(value: string | null, origin: string): string {
  try {
    const url = new URL(value ?? '/', origin)
    return url.origin === origin && value?.startsWith('/') ? url.pathname + url.search : '/'
  } catch {
    return '/'
  }
}
