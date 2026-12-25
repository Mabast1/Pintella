import {
  OAuthAuthorizationServer,
  OAuthError,
  type TokenExchangeCallbackOptions
} from '@cloudflare/workers-oauth-provider'
import { appOf } from './apps'
import type { Env } from './env'
import { logFailure } from './log'

export const SCOPE = 'knowledge:read'
/** The database ends a connection after 90 days at the latest; a ticket never outlives it. */
const TOTAL_SECONDS = 90 * 86_400
/** A registration nobody signs in with goes sooner. The first ticket extends it to the total. */
const UNUSED_REGISTRATION_SECONDS = 7 * 86_400
const MOST_RETURN_ADDRESSES = 10
const SLUG = '[a-z0-9][a-z0-9-]{1,38}[a-z0-9]'
const RESOURCE_PATH = new RegExp(`^/o/(${SLUG})/mcp$`)
const TICKET = new RegExp(`^((${SLUG})\\.[0-9a-f-]{36}:[\\w-]{16}):[\\w-]{32}$`)

export type Props = {
  connection: string
  orgId: string
  /** Set for one request at a time, never kept in a ticket. */
  suspended?: boolean
}

export const resourceOf = (origin: string, slug: string) => `${origin}/o/${slug}/mcp`

/** The organization's part of an address of this service, or null. */
export function slugOfPath(path: string): string | null {
  return RESOURCE_PATH.exec(path)?.[1] ?? null
}

export function slugOfResource(origin: string, resource: string | null | undefined): string | null {
  return resource?.startsWith(`${origin}/`) ? slugOfPath(resource.slice(origin.length)) : null
}

/** Tickets and codes start with their owner, so a ticket itself says which address it is for. */
export const ownerOf = (slug: string, userId: string) => `${slug}.${userId}`
export function ticketOf(ticket: string | null | undefined) {
  const [, grant, slug] = TICKET.exec(ticket ?? '') ?? []
  return grant ? { grant, slug } : null
}

/** The code or ticket in what an app sends to get, renew or give back a ticket. */
export function ticketIn(body: string): string | null {
  const form = new URLSearchParams(body)
  return form.get('code') ?? form.get('refresh_token') ?? form.get('token')
}

const tryLater = (description: string) =>
  new OAuthError('temporarily_unavailable', {
    description,
    statusCode: 503,
    headers: { 'Retry-After': '60' }
  })

/** Only the clear answer that a connection ended ends it. Anything unexpected is temporary. */
export async function stateOf(env: Env, props: Props): Promise<'live' | 'suspended' | 'ended'> {
  let problem: unknown
  try {
    const checked = await env.KNOWLEDGE.check(props.connection, props.orgId)
    if (checked.ok) {
      return 'live'
    }
    if (checked.error === 'connection_ended') {
      return 'ended'
    }
    if (checked.error === 'org_suspended') {
      return 'suspended'
    }
    problem = checked.error
  } catch (error) {
    problem = error
  }
  logFailure('check', problem)
  throw tryLater('Knowledge is not available right now. Try again in a minute.')
}

/** A renewed ticket needs a live connection too, so a disconnect cannot be waited out. */
async function checkConnection(options: TokenExchangeCallbackOptions<Env>): Promise<void> {
  const state = await stateOf(options.env, options.props as Props)
  if (state === 'suspended') {
    throw tryLater('This organization is suspended for now. The app stays connected.')
  }
  if (state === 'ended') {
    // This code makes the library delete the sign-in for good.
    throw new OAuthError('invalid_grant', {
      description: 'This connection has ended. Connect again.'
    })
  }
}

/**
 * The sign-in side for one organization's address. The library wants its addresses up front, and
 * organizations come and go, so it is made for the one address a request is about.
 */
export function authorizationServer(origin: string, slug: string): OAuthAuthorizationServer<Env> {
  return new OAuthAuthorizationServer<Env>({
    issuer: origin,
    resources: [resourceOf(origin, slug)],
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [SCOPE],
    accessTokenTTL: 15 * 60,
    refreshTokenTTL: TOTAL_SECONDS,
    // Apps register before any organization is named; a ticket names one.
    clientRegistrationTTL: slug === NO_ONE ? UNUSED_REGISTRATION_SECONDS : TOTAL_SECONDS,
    // Older apps that register themselves get no further than an approved return address.
    clientRegistrationCallback: ({ clientMetadata }) => {
      const uris = clientMetadata.redirect_uris
      const fine =
        Array.isArray(uris) &&
        uris.length > 0 &&
        uris.length <= MOST_RETURN_ADDRESSES &&
        uris.every((uri) => appOf('registered', String(uri)))
      return fine
        ? undefined
        : {
            code: 'invalid_redirect_uri',
            // The standard allows plain ASCII only, so no product name with its sign.
            description:
              'Only Claude, ChatGPT and apps on your own computer can connect, with up to 10 return addresses.'
          }
    },
    tokenExchangeCallback: checkConnection
  })
}

/** For what is the same at every address, such as discovery. No organization can have this name. */
export const NO_ONE = '-'

/** The library's own addresses: discovery, tickets, renewal, giving a ticket back, registration. */
export async function protocol(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  origin: string
): Promise<Response> {
  const { pathname } = new URL(request.url)
  const ticket =
    request.method === 'POST' && pathname === '/oauth/token'
      ? ticketOf(ticketIn(await request.clone().text()))
      : null
  const response = await authorizationServer(origin, ticket?.slug ?? NO_ONE).fetch(
    request,
    env,
    ctx
  )
  const discovery = request.method === 'GET' && pathname.startsWith('/.well-known/')
  if (!response.ok || !(discovery || response.status === 201)) {
    return response
  }
  // The list of addresses is optional, and it would hold the stand-in instead of the real ones.
  const { protected_resources: _, ...details } = await response.json<Record<string, unknown>>()
  // A new app that gets a secret is told how long it lasts once the app is in use.
  if (details.client_secret_expires_at) {
    details.client_secret_expires_at = Math.floor(Date.now() / 1000) + TOTAL_SECONDS
  }
  return new Response(JSON.stringify(details), response)
}
