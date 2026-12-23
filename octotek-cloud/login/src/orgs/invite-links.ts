import { randomToken, sha256Hex } from '../crypto'
import { INVITE_TTL_MS } from './types'

const SECRET_SHAPE = /^[A-Za-z0-9_-]{32,128}$/

export type FreshInvite = {
  /** Goes in the link only: never store or log it. */
  secret: string
  /** What the database keeps. */
  tokenHash: string
  expiresAt: number
}

export function newInviteSecret(now: number): FreshInvite {
  const secret = randomToken()
  return { secret, tokenHash: hashInviteSecret(secret), expiresAt: now + INVITE_TTL_MS }
}

export function hashInviteSecret(secret: string): string {
  return sha256Hex(secret)
}

export function isInviteSecret(value: unknown): value is string {
  return typeof value === 'string' && SECRET_SHAPE.test(value)
}

export function inviteLink(publicUrl: string, secret: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/join/${secret}`
}
