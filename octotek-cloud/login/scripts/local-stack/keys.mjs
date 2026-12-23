// HS256 tokens for the local stack: the API keys and the sign-in tokens share one fixed secret,
// the way a self-hosted Supabase does. Never use this secret anywhere real.
import { createHmac, timingSafeEqual } from 'node:crypto'

export const JWT_SECRET = 'octotek-local-stack-jwt-secret-not-for-production-use'

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const mac = (data, secret) => createHmac('sha256', secret).update(data).digest('base64url')

export function signJwt(claims, secret = JWT_SECRET) {
  const data = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}`
  return `${data}.${mac(data, secret)}`
}

/** The claims of a token signed here and not yet expired, or null. */
export function verifyJwt(token, secret = JWT_SECRET) {
  const [header, payload, signature, ...rest] = String(token ?? '').split('.')
  if (!header || !payload || !signature || rest.length > 0) {
    return null
  }
  const expected = Buffer.from(mac(`${header}.${payload}`, secret))
  const given = Buffer.from(signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return null
  }
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return typeof claims.exp === 'number' && claims.exp * 1000 <= Date.now() ? null : claims
  } catch {
    return null
  }
}

// Legacy-style Supabase keys: the key itself is a token that names its role. Fixed dates keep
// them the same on every run.
const KEY_CLAIMS = { iss: 'octotek-local', iat: 1767225600, exp: 4102444800 }
export const ANON_KEY = signJwt({ ...KEY_CLAIMS, role: 'anon' })
export const SERVICE_KEY = signJwt({ ...KEY_CLAIMS, role: 'service_role' })
