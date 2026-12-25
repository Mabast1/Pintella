import {
  OAuthAuthorizationServer,
  OAuthError,
  type TokenExchangeCallbackOptions
} from '@cloudflare/workers-oauth-provider'
import { appOf } from './apps'
import type { Env } from './env'

export const SCOPE = 'knowledge:read'
/** The database ends a connection after 90 days at the latest; a ticket never outlives it. */
const TOTAL_SECONDS = 90 * 86_400
const SLUG = '[a-z0-9][a-z0-9-]{1,38}[a-z0-9]'
const RESOURCE_PATH = new RegExp(`^/o/(${SLUG})/mcp$`)
const OWNER = new RegExp(`^(${SLUG})\\.[0-9a-f-]{36}$`)

export type Props = { connection: string; orgId: string }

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
export function slugOfTicket(ticket: string | null): string | null {
  return OWNER.exec(ticket?.split(':')[0] ?? '')?.[1] ?? null
}

/** A renewed ticket needs a live connection too, so a disconnect cannot be waited out. */
async function checkConnection(options: TokenExchangeCallbackOptions<Env>): Promise<void> {
  const { connection, orgId } = options.props as Props
  const checked = await options.env.KNOWLEDGE.check(connection, orgId)
  if (!checked.ok) {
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
    // Older apps that register themselves get no further than an approved return address.
    clientRegistrationCallback: ({ clientMetadata }) => {
      const uris = clientMetadata.redirect_uris
      const fine =
        Array.isArray(uris) &&
        uris.length > 0 &&
        uris.every((uri) => appOf('registered', String(uri)))
      return fine
        ? undefined
        : {
            code: 'invalid_redirect_uri',
            description: 'This app is not approved for Pintella Knowledge.'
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
  let slug: string | null = null
  if (request.method === 'POST' && new URL(request.url).pathname === '/oauth/token') {
    const form = new URLSearchParams(await request.clone().text())
    slug = slugOfTicket(form.get('code') ?? form.get('refresh_token') ?? form.get('token'))
  }
  const response = await authorizationServer(origin, slug ?? NO_ONE).fetch(request, env, ctx)
  if (!new URL(request.url).pathname.startsWith('/.well-known/') || !response.ok) {
    return response
  }
  // The list of addresses is optional, and it would hold the stand-in instead of the real ones.
  const { protected_resources: _, ...details } = await response.json<Record<string, unknown>>()
  return new Response(JSON.stringify(details), response)
}
