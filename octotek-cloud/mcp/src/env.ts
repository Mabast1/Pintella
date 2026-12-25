import type { OutsideApi } from '../../knowledge/src/outside'

type Limiter = { limit(options: { key: string }): Promise<{ success: boolean }> }

export type Env = {
  OAUTH_KV: KVNamespace
  /** The knowledge service's `Outside` entrypoint. */
  KNOWLEDGE: OutsideApi
  VISITORS: Limiter
  SIGN_INS: Limiter
  CALLS: Limiter
  PORTAL_URL: string
  OUTSIDE_ACCESS?: string
}
