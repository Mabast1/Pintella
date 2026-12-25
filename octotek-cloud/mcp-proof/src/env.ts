import type { Registry } from './registry'

export interface Env {
  OAUTH_KV: KVNamespace
  REGISTRY: DurableObjectNamespace<Registry>
  TEST_PASSCODE: string
  SESSION_SECRET: string
}
