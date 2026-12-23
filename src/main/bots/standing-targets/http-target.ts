// A standing instruction's calls to an API the owner named: a fixed address, and no redirects, so a
// saved key only ever reaches the place on the card.
import {
  pathFields,
  type StandingRead,
  type StandingStep
} from '../../../shared/bots/standing-instruction'
import { getMainHttpClient } from '../../network/http-client'
import type { StandingOutcome } from '../standing-instruction-actions'
import { StandingTargetRefused } from './standing-target-refused'

type HttpTarget = Extract<StandingRead['target'] | StandingStep['target'], { via: 'http' }>

const TIMEOUT_MS = 30_000
const MAX_ANSWER_BYTES = 1024 * 1024

export type HttpTargetDeps = {
  /** The saved key by its reference; null once the owner removed it. */
  secret: (ref: string) => Promise<string | null>
  fetch?: typeof fetch
}

type Answer = { status: number; body: unknown }

/** Errors from before a connection stood: Node's codes, and Chromium's on the desktop. */
const NEVER_SENT =
  /^(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|CERT_\w+|\w*_CERT\w*|UNABLE_TO_\w+|ERR_TLS_CERT_ALTNAME_INVALID)$|net::ERR_(?:NAME_NOT_RESOLVED|CONNECTION_REFUSED|ADDRESS_UNREACHABLE|INTERNET_DISCONNECTED|CERT_\w+)/

function neverSent(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  return (
    ('code' in error && NEVER_SENT.test(String(error.code))) ||
    ('message' in error && NEVER_SENT.test(String(error.message))) ||
    ('cause' in error && neverSent(error.cause))
  )
}

/** GET and DELETE fields go in the address, any other method's in a JSON body. */
async function call(
  deps: HttpTargetDeps,
  target: HttpTarget,
  input: Record<string, unknown>,
  signal: AbortSignal
): Promise<Answer> {
  const { path, rest } = filledPath(target.path, input)
  const url = new URL(path, target.origin)
  if (url.origin !== target.origin) {
    throw new StandingTargetRefused("That isn't the address you confirmed.")
  }
  const headers: Record<string, string> = { accept: 'application/json', ...target.headers }
  let key: string | null = null
  if (target.auth) {
    key = await deps.secret(target.auth.secretRef)
    if (key === null) {
      throw new StandingTargetRefused(`The key for ${url.host} is missing.`)
    }
    headers[target.auth.header] = `${target.auth.prefix}${key}`
  }
  const inAddress = target.method === 'GET' || target.method === 'DELETE'
  if (inAddress) {
    Object.entries(rest).forEach(([field, value]) =>
      [value].flat().forEach((entry) => url.searchParams.append(field, textOf(entry)))
    )
  } else {
    headers['content-type'] = 'application/json'
  }
  const send: typeof fetch =
    deps.fetch ?? ((address, init) => getMainHttpClient().fetch(String(address), init))
  const answer = async (): Promise<Answer> => {
    const response = await send(url.href, {
      method: target.method,
      headers,
      ...(inAddress ? {} : { body: JSON.stringify(rest) }),
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
    })
    return { status: response.status, body: await boundedBody(response, key) }
  }
  return answer().catch((error: unknown) => {
    if (neverSent(error)) {
      throw new StandingTargetRefused(`Couldn't reach ${url.host}, so nothing was sent.`)
    }
    // The error itself can quote the header, and so the key.
    throw new Error(`${url.host} gave no answer.`)
  })
}

/** Puts each `{name}` field in the path as one segment, so it can never lead to another address. */
function filledPath(
  path: string,
  input: Record<string, unknown>
): { path: string; rest: Record<string, unknown> } {
  const names = new Set(pathFields(path))
  const filled = path.replace(/\{([A-Za-z0-9_]+)\}/g, (_whole, name: string) => {
    const value = Object.hasOwn(input, name) ? input[name] : undefined
    const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
    if (!text || text === '.' || text === '..') {
      throw new StandingTargetRefused(`"${name}" is missing from the address.`)
    }
    return encodeURIComponent(text)
  })
  return {
    path: filled,
    rest: Object.fromEntries(Object.entries(input).filter(([field]) => !names.has(field)))
  }
}

const textOf = (value: unknown): string =>
  typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value)

async function boundedBody(response: Response, key: string | null): Promise<unknown> {
  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (reader) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    size += value.byteLength
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel()
      break
    }
    chunks.push(value)
  }
  const whole = Buffer.concat(chunks).toString('utf8')
  // Some APIs answer with what they were sent.
  const text = key ? whole.replaceAll(key, '(key)') : whole
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

const refusedBy = (target: HttpTarget, status: number): string =>
  status === 401 || status === 403
    ? `${new URL(target.origin).host} refused the key (${status}).`
    : `${new URL(target.origin).host} answered ${status}.`

export async function readFromHttp(
  deps: HttpTargetDeps,
  target: HttpTarget,
  input: Record<string, unknown>,
  signal: AbortSignal
): Promise<unknown> {
  const { status, body } = await call(deps, target, input, signal)
  if (status < 200 || status >= 300) {
    throw new StandingTargetRefused(refusedBy(target, status))
  }
  return body
}

export async function stepInHttp(
  deps: HttpTargetDeps,
  target: HttpTarget,
  input: Record<string, unknown>,
  signal: AbortSignal
): Promise<StandingOutcome> {
  const { status } = await call(deps, target, input, signal)
  if (status >= 200 && status < 300) {
    return { status: 'done', summary: 'Done' }
  }
  // A 4xx did nothing; a redirect or a server error may come after the change was made.
  return {
    status: status >= 400 && status < 500 && status !== 408 ? 'failed' : 'unknown',
    summary: refusedBy(target, status)
  }
}
