import { OAuthResourceServer } from '@cloudflare/workers-oauth-provider'
import { createMcpHandler } from '@modelcontextprotocol/server'
import type { Env } from './env'
import { authorizationServer, resourceOf, SCOPE, stateOf, type Props } from './oauth'
import { buildServer } from './tools'

/**
 * One protected address per organization; a ticket for one is refused at every other. Whether an
 * organization exists is never said here, only on the sign-in page.
 */
export function mcpServer(origin: string, slug: string): OAuthResourceServer<Env, Props> {
  return new OAuthResourceServer<Env, Props>({
    resourceMetadata: {
      resource: resourceOf(origin, slug),
      authorization_servers: [origin],
      resource_name: 'Pintella™ Knowledge'
    },
    requiredScopes: [SCOPE],
    validateToken: (env) => async (resource, token) => {
      const ticket = await authorizationServer(origin, slug).validateToken<Props>(
        resource,
        token,
        env
      )
      if (!ticket || !ticket.scope?.includes(SCOPE)) {
        return null
      }
      // Asked every time, so switching off or disconnecting counts on the next request.
      const state = await stateOf(env, ticket.props)
      if (state === 'ended') {
        return null
      }
      // Let in while suspended, so the app stays connected and its tools can say why.
      return { ...ticket, props: { ...ticket.props, suspended: state === 'suspended' } }
    },
    handler: {
      fetch(request, env, ctx) {
        const { connection, orgId, suspended } = ctx.props
        const portal = env.PORTAL_URL.replace(/\/+$/, '')
        return createMcpHandler(() =>
          buildServer({
            knowledge: env.KNOWLEDGE,
            connection,
            orgId,
            suspended,
            link: (item, passage) => `${portal}/company/${slug}/source/${item}?at=${passage}`,
            allowed: async () => (await env.CALLS.limit({ key: connection })).success
          })
        ).fetch(request)
      }
    }
  })
}
