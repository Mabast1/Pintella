// OctoTEK: one call to Google Drive through Google's own gateway for AI apps (its Drive MCP server),
// as the signed-in person. Google requires this route from 2027-02-01. `v1self` is the variant for
// apps that cannot show Google's approval questions; it leaves out what would need one, such as
// files owned by another company.
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { KbDriveTrouble } from '../../shared/octotek/knowledge-drive'
import { GOOGLE_SERVICE_INFO } from '../../shared/google/google-scopes'
import {
  defaultGoogleTokenDeps,
  googleAccessToken,
  GoogleAccountUnavailableError,
  refreshGoogleAccount,
  type GoogleTokenDeps
} from './google-account-tokens'
import {
  listGoogleAccounts,
  readGoogleAccount,
  resolveGoogleDefaultAccount
} from './google-credential-store'

const DRIVE_GATEWAY_URL = 'https://drivemcp.googleapis.com/mcp/v1self'
const GATEWAY_API = 'drivemcp.googleapis.com'
const REQUEST_TIMEOUT_MS = 20_000
const API_OFF = /has not been used in project|is disabled|SERVICE_DISABLED|accessNotConfigured/i
const ADMIN_BLOCK = /admin|domain policy|organization policy/i

const AnswerSchema = lazyZodSchema(() =>
  z.object({
    result: z
      .object({
        isError: z.boolean().optional(),
        structuredContent: z.unknown().optional(),
        content: z
          .array(
            z.object({
              text: z.string().optional(),
              resource: z.object({ blob: z.string().optional() }).optional()
            })
          )
          .optional()
      })
      .optional(),
    error: z.object({ message: z.string().optional() }).optional()
  })
)

type GatewayReply = {
  status: number
  failed: boolean
  text: string
  value: unknown
  /** A file's bytes, base64, when the answer carries them apart from its text. */
  blob: string | null
}

export type DriveCallAnswer =
  | { ok: true; value: unknown; blob: string | null }
  | { ok: false; trouble: KbDriveTrouble }

export class DriveGatewayError extends Error {
  constructor(
    readonly code: 'network_error' | 'rate_limited' | 'server_error' | 'not_found' | 'refused'
  ) {
    super(code)
    this.name = 'DriveGatewayError'
  }
}

const parse = (text: string): unknown => {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return null
  }
}

/** The gateway may answer as one JSON body or as an event stream whose last event is the answer. */
export function readGatewayReply(status: number, contentType: string, body: string): GatewayReply {
  const json = contentType.includes('text/event-stream')
    ? (body
        .split(/\r?\n\r?\n/)
        .map((event) =>
          event
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n')
        )
        .findLast((data) => data !== '') ?? '')
    : body
  const answer = AnswerSchema.safeParse(parse(json)).data
  const parts = answer?.result?.content ?? []
  const text =
    answer?.error?.message ??
    parts
      .map((part) => part.text ?? '')
      .filter((part) => part !== '')
      .join('\n')
  return {
    status,
    failed: status >= 400 || !answer?.result || answer.result.isError === true,
    text,
    // No words at all is an empty answer; words that cannot be read are not.
    value: answer?.result?.structuredContent ?? (text === '' ? {} : parse(text)),
    blob: parts.find((part) => part.resource?.blob)?.resource?.blob ?? null
  }
}

async function send(
  email: string,
  tool: string,
  args: Record<string, unknown>,
  timeoutMs: number,
  deps: GoogleTokenDeps
): Promise<GatewayReply> {
  const post = async (token: string): Promise<GatewayReply> => {
    try {
      const response = await deps.http(DRIVE_GATEWAY_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: tool, arguments: args }
        }),
        signal: AbortSignal.timeout(timeoutMs)
      })
      return readGatewayReply(
        response.status,
        response.headers.get('content-type') ?? '',
        await response.text()
      )
    } catch {
      throw new DriveGatewayError('network_error')
    }
  }
  const reply = await post(await googleAccessToken(email, deps))
  if (reply.status !== 401) {
    return reply
  }
  // Refused before its saved end (a revoked session, a wrong clock): renewed once.
  const renewed = await refreshGoogleAccount(email, deps, true)
  return renewed.status === 'connected' && renewed.accessToken ? post(renewed.accessToken) : reply
}

/** The account to ask: the default one when it has Drive, else the first that does. */
export async function driveAccount(): Promise<string | null> {
  const preferred = (await resolveGoogleDefaultAccount())?.toLowerCase()
  const records = (await listGoogleAccounts())
    .flatMap((entry) => ('record' in entry ? [entry.record] : []))
    .filter((record) =>
      GOOGLE_SERVICE_INFO.drive.scopes.every((scope) => record.grantedScopes.includes(scope))
    )
    .sort(
      (a, b) =>
        Number(b.email.toLowerCase() === preferred) - Number(a.email.toLowerCase() === preferred)
    )
  return (records.find((record) => record.status === 'connected') ?? records[0])?.email ?? null
}

function enableUrl(text: string, projectId: string | undefined): string {
  const project = projectId ?? /project[ =/]([a-z0-9-]+)/i.exec(text)?.[1]
  const url = new URL(`https://console.cloud.google.com/apis/library/${GATEWAY_API}`)
  if (project) {
    url.searchParams.set('project', project)
  }
  return url.toString()
}

/** Calls one tool with one account. What the person can fix is an answer; the rest is thrown. */
export async function callDrive(
  email: string,
  tool: string,
  args: Record<string, unknown>,
  { deps = defaultGoogleTokenDeps, timeoutMs = REQUEST_TIMEOUT_MS } = {}
): Promise<DriveCallAnswer> {
  const record = await readGoogleAccount(email).catch(() => null)
  if (!record) {
    return { ok: false, trouble: { state: 'not_connected' } }
  }
  const reconnect: DriveCallAnswer = { ok: false, trouble: { state: 'reconnect', account: email } }
  if (record.status !== 'connected') {
    return reconnect
  }
  let reply: GatewayReply
  try {
    reply = await send(email, tool, args, timeoutMs, deps)
  } catch (error) {
    if (!(error instanceof GoogleAccountUnavailableError)) {
      throw error
    }
    if ((await readGoogleAccount(email).catch(() => null))?.status !== 'connected') {
      return reconnect
    }
    throw new DriveGatewayError('network_error')
  }
  if (!reply.failed) {
    return { ok: true, value: reply.value, blob: reply.blob }
  }
  if (API_OFF.test(reply.text)) {
    const url = enableUrl(reply.text, record.projectId)
    return { ok: false, trouble: { state: 'gateway_off', account: email, enableUrl: url } }
  }
  if (reply.status === 401 || /insufficient.*scope|SCOPE_INSUFFICIENT/i.test(reply.text)) {
    return reconnect
  }
  if (reply.status === 403 && ADMIN_BLOCK.test(reply.text)) {
    return { ok: false, trouble: { state: 'blocked', account: email } }
  }
  if (reply.status === 429 || /quota|rate limit/i.test(reply.text)) {
    throw new DriveGatewayError('rate_limited')
  }
  if (reply.status === 404 || /not found/i.test(reply.text)) {
    throw new DriveGatewayError('not_found')
  }
  // The tool ran and said no, as opposed to a gateway that did not answer properly.
  throw new DriveGatewayError(reply.status < 500 && reply.text !== '' ? 'refused' : 'server_error')
}
