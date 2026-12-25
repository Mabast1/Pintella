import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
  type AuthRequest
} from '@cloudflare/workers-oauth-provider'
import type { KbErrorCode } from '../../knowledge/src/errors'
import { appOf } from './apps'
import type { Env } from './env'
import { payerOf, visitorOf, withinSize } from './limits'
import { mcpServer } from './mcp'
import {
  authorizationServer,
  NO_ONE,
  ownerOf,
  protocol,
  SCOPE,
  slugOfPath,
  slugOfResource,
  type Props
} from './oauth'
import { message } from './pages'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** As long as the library keeps the saved request. */
const SIGN_IN_SECONDS = 10 * 60

/** What this service remembers while the person is in the portal. */
type Pending = { signIn: string; orgId: string; slug: string }

const cookieName = (signIn: string) => `__Host-pintella-connect-${signIn}`
/** Where a no goes. It stays in the browser, so it works alike when nothing was stored. */
const refusedName = (signIn: string) => `__Host-pintella-refused-${signIn}`
const cookie = (name: string, value: string, seconds: number) =>
  `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`
/** Stands in for the store when a sign-in leads nowhere. */
const FORGETFUL = { put: async () => undefined } as unknown as KVNamespace

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) {
      return value.join('=')
    }
  }
  return null
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function redirect(location: string, headers = new Headers()): Response {
  headers.set('Location', location)
  headers.set('Cache-Control', 'no-store')
  headers.set('Referrer-Policy', 'no-referrer')
  return new Response(null, { status: 302, headers })
}

const startAgain = () =>
  message(
    400,
    'This sign-in is no longer valid',
    'It was already used, took longer than 10 minutes, or began in another browser. Start again from the AI app.'
  )
const unknownApp = () =>
  message(
    400,
    'This app has to be added again',
    'It was set up too long ago without being connected. Remove the connector in the AI app and add it again.'
  )
const notApproved = () =>
  message(
    403,
    'This app is not approved',
    'Only Claude, ChatGPT and apps on your own computer can connect. This one sends access somewhere else.'
  )

/**
 * An app wants to connect: check the app and the address, then hand the person to the portal. An
 * organization that is unknown or off gets the same answer as any other, and nothing is stored: the
 * portal then says that the sign-in is not valid.
 */
async function authorize(request: Request, env: Env, url: URL): Promise<Response> {
  const slug = slugOfResource(url.origin, url.searchParams.get('resource'))
  if (!slug) {
    return message(400, 'Unknown address', 'The app did not say which organization it is for.')
  }
  // Before the library reads the request, because it sends errors to the return address.
  const query = (name: string) => url.searchParams.get(name) ?? ''
  const app = appOf(query('client_id'), query('redirect_uri'))
  if (!app) {
    return notApproved()
  }
  const org = await env.KNOWLEDGE.org(slug)
  const server = authorizationServer(url.origin, slug)
  const oauth = server.getOAuthApi(env)
  if (!query('client_id').includes('://') && !(await oauth.lookupClient(query('client_id')))) {
    return unknownApp()
  }
  let asked: AuthRequest
  try {
    asked = await oauth.parseAuthRequest(request)
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) {
      return redirect(error.redirectTo)
    }
    throw error
  }
  if (appOf(asked.clientId, asked.redirectUri) !== app) {
    return notApproved()
  }
  const { clientName, redirectHost } = await oauth.describeConsent(asked)
  // Asked for a made-up organization too, which is refused, so both take the same steps.
  const orgId = (org.ok && org.value?.id) || crypto.randomUUID()
  const started = await env.KNOWLEDGE.start(orgId, app, clientName ?? '', redirectHost)
  const signIn = started.ok ? started.value.id : crypto.randomUUID()
  const data: Pending = { signIn, orgId, slug }
  const { state, headers } = await (
    started.ok ? oauth : server.getOAuthApi({ ...env, OAUTH_KV: FORGETFUL })
  ).beginUpstream(asked, { data })
  // Kept in this browser alone, so an answer given in another one leads nowhere.
  headers.append('Set-Cookie', cookie(cookieName(signIn), state, SIGN_IN_SECONDS))
  // Only these two of an address's characters mean something in a cookie. Escaping them all could
  // make a long address too big for one.
  const refused = authorizationErrorRedirect(asked, 'access_denied')
    .replaceAll(';', '%3B')
    .replaceAll(',', '%2C')
  headers.append('Set-Cookie', cookie(refusedName(signIn), refused, SIGN_IN_SECONDS))
  return redirect(new URL(`/connect/${signIn}`, env.PORTAL_URL).href, headers)
}

const REFUSED: Partial<Record<KbErrorCode, () => Response>> = {
  limit_reached: () =>
    message(409, 'Too many apps', 'Disconnect one under AI access first, then start again.'),
  outside_blocked: () =>
    message(
      403,
      'Your access was ended',
      'An owner or admin of the organization has ended your access with AI apps. You can ask them to allow it again.'
    ),
  org_suspended: () =>
    message(
      503,
      'Organization suspended',
      'This organization is suspended for now. Start again from the AI app when that ends.'
    )
}

/** The person is back from the portal with their answer. */
async function connected(request: Request, env: Env, url: URL): Promise<Response> {
  const signIn = url.searchParams.get('request') ?? ''
  const state = UUID.test(signIn) ? readCookie(request, cookieName(signIn)) : null
  if (!state) {
    return startAgain()
  }
  const forget = [cookieName(signIn), refusedName(signIn)].map((name) => cookie(name, '', 0))
  if (url.searchParams.has('denied')) {
    const refused = readCookie(request, refusedName(signIn))
    return refused
      ? redirect(refused, new Headers(forget.map((value) => ['Set-Cookie', value])))
      : startAgain()
  }
  const back = new URL(url)
  back.search = new URLSearchParams({ state }).toString()
  // Resuming does not look at the address: the saved request has its own.
  const {
    request: asked,
    data,
    headers
  } = await authorizationServer(url.origin, NO_ONE)
    .getOAuthApi(env)
    .finishUpstream<Pending>(new Request(back, { headers: request.headers }))
  if (data.signIn !== signIn) {
    return startAgain()
  }
  forget.forEach((value) => headers.append('Set-Cookie', value))
  const code = url.searchParams.get('code') ?? ''
  const made = await env.KNOWLEDGE.finish(signIn, await sha256Hex(code))
  if (!made.ok) {
    return REFUSED[made.error]?.() ?? startAgain()
  }
  const props: Props = { connection: made.value.connectionId, orgId: made.value.orgId }
  const { redirectTo } = await authorizationServer(url.origin, data.slug)
    .getOAuthApi(env)
    .completeAuthorization({
      request: asked,
      userId: ownerOf(data.slug, made.value.userId),
      metadata: {},
      scope: [SCOPE],
      props
    })
  return redirect(redirectTo, headers)
}

async function page(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return startAgain()
    }
    if (error instanceof CimdFetchError) {
      return message(400, 'The app could not be checked', 'Start again from the AI app.')
    }
    throw error
  }
}

const tooMany = () =>
  new Response('Too many requests', { status: 429, headers: { 'Retry-After': '60' } })

/** What fills the store or makes the library fetch something, so it has a smaller allowance. */
const startsSignIn = ({ method }: Request, path: string) =>
  (method === 'POST' && path === '/oauth/register') || (method === 'GET' && path === '/authorize')

const openedInBrowser = (request: Request) =>
  request.method === 'GET' &&
  !request.headers.has('Authorization') &&
  (request.headers.get('Accept') ?? '').includes('text/html')

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url)
  const { pathname, origin } = url
  const slug = slugOfPath(pathname.replace(/^\/\.well-known\/oauth-protected-resource(?=\/)/, ''))
  if (slug) {
    return openedInBrowser(request) && pathname.startsWith('/o/')
      ? message(
          200,
          'This address is for AI apps',
          'Nothing to see here in a browser. Add this address as a custom connector in Claude or ChatGPT, and the app will ask you to sign in.'
        )
      : mcpServer(origin, slug).fetch(request, env, ctx)
  }
  if (pathname.startsWith('/oauth/') || pathname.startsWith('/.well-known/oauth-authorization')) {
    return protocol(request, env, ctx, origin)
  }
  if (request.method === 'GET' && pathname === '/authorize') {
    return page(() => authorize(request, env, url))
  }
  if (request.method === 'GET' && pathname === '/connected') {
    return page(() => connected(request, env, url))
  }
  return message(404, 'Not found', 'There is no page at this address.')
}

export default {
  async fetch(received, env, ctx): Promise<Response> {
    if ((env.OUTSIDE_ACCESS ?? '').trim().toLowerCase() === 'off') {
      return message(503, 'Switched off', 'Outside AI apps are switched off for now.')
    }
    const { pathname } = new URL(received.url)
    try {
      const request = await withinSize(received)
      if (!request) {
        return Response.json(
          { error: 'invalid_request', error_description: 'The request is too large' },
          { status: 413, headers: { 'Cache-Control': 'no-store' } }
        )
      }
      if (!(await env.VISITORS.limit({ key: await payerOf(request, env) })).success) {
        return tooMany()
      }
      if (
        startsSignIn(request, pathname) &&
        !(await env.SIGN_INS.limit({ key: visitorOf(request) })).success
      ) {
        return tooMany()
      }
      return await route(request, env, ctx)
    } catch (error) {
      // The path only: a query can hold a code.
      console.error('mcp', pathname, error instanceof Error ? error.message : '')
      return new Response('Something went wrong. Try again in a minute.', { status: 500 })
    }
  }
} satisfies ExportedHandler<Env>
