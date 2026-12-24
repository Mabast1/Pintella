// Relay tokens: short ES256 JWTs the desktop shows the OctoTEK relay (cloud/apps/relay-edge) to
// open its host control socket. The relay checks them against this service's JWKS.
import { createHash, hkdfSync } from 'node:crypto'
import { p256 } from '@noble/curves/nist.js'
import { base64Url } from './crypto'

export const RELAY_JWT_AUDIENCE = 'orca-relay'
export const RELAY_TOKEN_TTL_MS = 15 * 60_000
const HOST_ID = /^[A-Za-z0-9_-]{16}$/
const HOST_PUBLIC_KEY_B64 = /^(?:[A-Za-z0-9+/]{4}){10}[A-Za-z0-9+/]{3}=$/

type SigningKey = {
  privateKey: Uint8Array
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string; kid: string; alg: 'ES256'; use: 'sig' }
}

const keys = new Map<string, SigningKey>()

/** One P-256 key, derived from the service's code secret so no extra secret has to be set. */
export function relaySigningKey(codeSecret: string): SigningKey {
  const cached = keys.get(codeSecret)
  if (cached) return cached
  const seed = Buffer.from(
    hkdfSync('sha256', codeSecret, 'octotek-relay', 'octotek-relay-jwt-v1', 48)
  )
  const privateKey = p256.utils.randomSecretKey(seed)
  const point = p256.getPublicKey(privateKey, false)
  const x = base64Url(Buffer.from(point.slice(1, 33)))
  const y = base64Url(Buffer.from(point.slice(33, 65)))
  const kid = base64Url(createHash('sha256').update(`${x}.${y}`).digest()).slice(0, 16)
  const key: SigningKey = {
    privateKey,
    jwk: { kty: 'EC', crv: 'P-256', x, y, kid, alg: 'ES256', use: 'sig' }
  }
  keys.set(codeSecret, key)
  return key
}

export function relayJwks(codeSecret: string): { keys: SigningKey['jwk'][] } {
  return { keys: [relaySigningKey(codeSecret).jwk] }
}

/** The relay host id is the start of the host key's hash, so a token can only name its own host. */
export function relayHostIdFor(hostPublicKeyB64: string): string | null {
  if (!HOST_PUBLIC_KEY_B64.test(hostPublicKeyB64)) return null
  return base64Url(
    createHash('sha256').update(Buffer.from(hostPublicKeyB64, 'base64')).digest()
  ).slice(0, 16)
}

export function isRelayHostId(value: string): boolean {
  return HOST_ID.test(value)
}

export function mintRelayToken(input: {
  codeSecret: string
  issuer: string
  userId: string
  relayHostId: string
  now: number
}): { relayToken: string; expiresAt: number } {
  const key = relaySigningKey(input.codeSecret)
  const expiresAt = input.now + RELAY_TOKEN_TTL_MS
  const header = { alg: 'ES256', typ: 'JWT', kid: key.jwk.kid }
  const payload = {
    iss: input.issuer,
    aud: RELAY_JWT_AUDIENCE,
    sub: input.userId,
    // One personal workspace per person: profile and organization are the user id (see cloudSummary).
    prof: input.userId,
    org: input.userId,
    relayHostId: input.relayHostId,
    purpose: 'host-control',
    iat: Math.floor(input.now / 1000),
    exp: Math.floor(expiresAt / 1000)
  }
  const encode = (value: unknown) => base64Url(Buffer.from(JSON.stringify(value)))
  const signingInput = `${encode(header)}.${encode(payload)}`
  const digest = createHash('sha256').update(signingInput).digest()
  const signature = p256.sign(digest, key.privateKey, { prehash: false, format: 'compact' })
  return { relayToken: `${signingInput}.${base64Url(Buffer.from(signature))}`, expiresAt }
}
