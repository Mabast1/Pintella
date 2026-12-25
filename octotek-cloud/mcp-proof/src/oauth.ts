import {
  OAuthAuthorizationServer,
  OAuthError,
  type TokenExchangeCallbackOptions
} from '@cloudflare/workers-oauth-provider'
import { appOf } from './apps'
import type { Env } from './env'
import { ORGS, type OrgSlug } from './library'
import { TOTAL_DAYS } from './registry'

export const SCOPE = 'knowledge:read'

export type Props = { connection: string; org: OrgSlug }

export const registryOf = (env: Env) => env.REGISTRY.get(env.REGISTRY.idFromName('proof'))

export const resourceOf = (origin: string, org: OrgSlug) => `${origin}/o/${org}/mcp`

export function orgOfResource(origin: string, resource: string | undefined): OrgSlug | null {
  return (
    (Object.keys(ORGS) as OrgSlug[]).find((org) => resourceOf(origin, org) === resource) ?? null
  )
}

/** A renewed ticket needs a live connection too, so a disconnect cannot be waited out. */
async function checkConnection(options: TokenExchangeCallbackOptions<Env>): Promise<void> {
  const props = options.props as Props
  const admission = await registryOf(options.env).admit(props.connection, props.org)
  if (!admission.ok) {
    throw new OAuthError('invalid_grant', {
      description: 'This connection has ended. Connect again.'
    })
  }
}

const servers = new Map<string, OAuthAuthorizationServer<Env>>()

export function authorizationServer(origin: string): OAuthAuthorizationServer<Env> {
  const known = servers.get(origin)
  if (known) {
    return known
  }
  const server = new OAuthAuthorizationServer<Env>({
    issuer: origin,
    resources: (Object.keys(ORGS) as OrgSlug[]).map((org) => resourceOf(origin, org)),
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [SCOPE],
    accessTokenTTL: 15 * 60,
    refreshTokenTTL: TOTAL_DAYS * 86_400,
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
  servers.set(origin, server)
  return server
}
