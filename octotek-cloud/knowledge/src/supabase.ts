import { KbError, UpstreamError, isKbErrorCode } from './errors'

export type SupabaseConfig = {
  url: string
  /** Sent with a person's own token, so the database decides what they may see. */
  publishableKey: string
  /** For the octotek_kb_worker_* functions only. */
  secretKey: string
}

type Args = Record<string, unknown>

export type Database = {
  /** A call as the signed-in person: every access rule is applied by the database. */
  asPerson<T>(accessToken: string, name: string, args?: Args): Promise<T>
  /** A call as the service: only the worker functions accept it. */
  asService<T>(name: string, args?: Args, timeoutMs?: number): Promise<T>
}

const TIMEOUT_MS = 30_000

export function createDatabase(config: SupabaseConfig, fetchImpl: typeof fetch = fetch): Database {
  const call = async (
    name: string,
    args: Args,
    headers: Record<string, string>,
    person: boolean,
    timeoutMs = TIMEOUT_MS
  ) => {
    const response = await fetchImpl(`${config.url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(timeoutMs)
    })
    const text = await response.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = null
    }
    if (response.ok) {
      return body
    }
    const record = (body ?? {}) as Record<string, unknown>
    const code = typeof record.code === 'string' ? record.code : undefined
    if (code === 'P0001' && isKbErrorCode(record.message)) {
      throw new KbError(record.message)
    }
    // PGRST3xx is the token itself being refused (expired, malformed, wrong signature).
    if (
      person &&
      (response.status === 401 || (response.status === 403 && code?.startsWith('PGRST3')))
    ) {
      throw new KbError('not_signed_in')
    }
    throw new UpstreamError(
      response.status,
      code ?? (typeof record.message === 'string' ? record.message : undefined)
    )
  }
  // New-style secret keys are not JWTs and go in `apikey` alone.
  const serviceHeaders: Record<string, string> = config.secretKey.startsWith('sb_')
    ? { apikey: config.secretKey }
    : { apikey: config.secretKey, authorization: `Bearer ${config.secretKey}` }
  return {
    asPerson: (accessToken, name, args = {}) =>
      call(
        name,
        args,
        { apikey: config.publishableKey, authorization: `Bearer ${accessToken}` },
        true
      ) as never,
    asService: (name, args = {}, timeoutMs) =>
      call(name, args, serviceHeaders, false, timeoutMs) as never
  }
}
