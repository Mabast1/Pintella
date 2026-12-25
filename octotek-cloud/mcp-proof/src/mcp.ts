import { OAuthResourceServer } from '@cloudflare/workers-oauth-provider'
import { createMcpHandler } from '@modelcontextprotocol/server'
import type { Env } from './env'
import { ORGS, personOf, type OrgSlug } from './library'
import { authorizationServer, registryOf, resourceOf, SCOPE, type Props } from './oauth'
import { buildServer } from './tools'

type Admitted = Props & { person: string; keptOut: string[] }

/** What the app asked for, without anything it searched. Used to learn how each app behaves. */
async function describe(request: Request): Promise<string> {
  const body =
    request.method === 'POST'
      ? await request
          .clone()
          .json()
          .catch(() => null)
      : null
  const message = (Array.isArray(body) ? body[0] : body) as { method?: unknown } | null
  const version = request.headers.get('MCP-Protocol-Version') ?? 'no version header'
  return `${request.method} ${String(message?.method ?? '-')} (${version}, ${request.headers.get('User-Agent') ?? 'no user agent'})`
}

/** One protected address per organization. A ticket for one is refused at every other. */
export function mcpServer(origin: string, org: OrgSlug): OAuthResourceServer<Env, Admitted> {
  return new OAuthResourceServer<Env, Admitted>({
    resourceMetadata: {
      resource: resourceOf(origin, org),
      authorization_servers: [origin],
      resource_name: `Pintella™ Knowledge, ${ORGS[org]} (test)`
    },
    requiredScopes: [SCOPE],
    validateToken: (env) => async (resource, token) => {
      const ticket = await authorizationServer(origin).validateToken<Props>(resource, token, env)
      if (!ticket || ticket.props.org !== org || !ticket.scope?.includes(SCOPE)) {
        return null
      }
      const admission = await registryOf(env).admit(ticket.props.connection, org)
      return admission.ok
        ? {
            ...ticket,
            props: {
              ...ticket.props,
              person: admission.person,
              keptOut: admission.settings.keptOut
            }
          }
        : null
    },
    handler: {
      async fetch(request, env, ctx) {
        const { connection, person: id, keptOut } = ctx.props
        const person = personOf(id)
        if (!person?.groups[org]) {
          return new Response('This person is not in the organization.', { status: 403 })
        }
        const registry = registryOf(env)
        const seen = await describe(request)
        if (!seen.includes('tools/call')) {
          await registry.note(org, `${person.id} / mcp`, seen)
        }
        const handler = createMcpHandler(({ era }) =>
          buildServer({
            origin,
            org,
            person,
            keptOut: new Set(keptOut),
            use: async (what, doc) => {
              if (!(await registry.use(connection, org, person.id, `${what} (${era})`))) {
                return 'Too many requests. Wait a minute and try again.'
              }
              if (doc && !(await registry.open(connection, doc))) {
                return 'This connection has opened its limit of documents for today.'
              }
              return null
            }
          })
        )
        return handler.fetch(request)
      }
    }
  })
}
