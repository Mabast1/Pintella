import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError
} from '@cloudflare/workers-oauth-provider'
import { appOf } from './apps'
import type { Env } from './env'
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
/** As long as the database lets a person finish. */
const SIGN_IN_SECONDS = 15 * 60

/** What this service remembers while the person is in the portal. */
type Pending = { signIn: string; orgId: string; slug: string }

const cookieName = (signIn: string) => `__Host-pintella-connect-${signIn}`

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
    'It was already used, took longer than 15 minutes, or began in another browser. Start again from the AI app.'
  )
const notAvailable = () =>
  message(
    404,
    'Not available',
    'Outside AI apps are not switched on at this address. Copy the address again from AI access in the Pintella™ console, or ask an owner of your organization.'
  )

/** An app wants to connect: check the app and the address, then hand the person to the portal. */
async function authorize(request: Request, env: Env, url: URL): Promise<Response> {
  const slug = slugOfResource(url.origin, url.searchParams.get('resource'))
  if (!slug) {
    return message(400, 'Unknown address', 'The app did not say which organization it is for.')
  }
  const oauth = authorizationServer(url.origin, slug).getOAuthApi(env)
  const asked = await oauth.parseAuthRequest(request)
  const app = appOf(asked.clientId, asked.redirectUri)
  if (!app) {
    return message(
      403,
      'This app is not approved',
      'Only Claude, ChatGPT and apps on your own computer can connect. This one sends access somewhere else.'
    )
  }
  const org = await env.KNOWLEDGE.org(slug)
  if (!org.ok || !org.value) {
    return notAvailable()
  }
  const { clientName, redirectHost } = await oauth.describeConsent(asked)
  const started = await env.KNOWLEDGE.start(org.value.id, app, clientName ?? '', redirectHost)
  if (!started.ok) {
    return notAvailable()
  }
  const signIn = started.value.id
  const data: Pending = { signIn, orgId: org.value.id, slug }
  const { state, headers } = await oauth.beginUpstream(asked, { data })
  // Kept in this browser alone, so an answer given in another one leads nowhere.
  headers.append(
    'Set-Cookie',
    `${cookieName(signIn)}=${state}; Path=/; Max-Age=${SIGN_IN_SECONDS}; Secure; HttpOnly; SameSite=Lax`
  )
  return redirect(new URL(`/connect/${signIn}`, env.PORTAL_URL).href, headers)
}

/** The person is back from the portal with their answer. */
async function connected(request: Request, env: Env, url: URL): Promise<Response> {
  const signIn = url.searchParams.get('request') ?? ''
  const state = UUID.test(signIn) ? readCookie(request, cookieName(signIn)) : null
  if (!state) {
    return startAgain()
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
  headers.append(
    'Set-Cookie',
    `${cookieName(signIn)}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`
  )
  if (url.searchParams.has('denied')) {
    return redirect(authorizationErrorRedirect(asked, 'access_denied'), headers)
  }
  const code = url.searchParams.get('code') ?? ''
  const made = await env.KNOWLEDGE.finish(signIn, await sha256Hex(code))
  if (!made.ok) {
    return made.error === 'limit_reached'
      ? message(409, 'Too many apps', 'Disconnect one under AI access first, then start again.')
      : startAgain()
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
      return error.redirectTo ? redirect(error.redirectTo) : startAgain()
    }
    if (error instanceof CimdFetchError) {
      return message(400, 'The app could not be checked', 'Start again from the AI app.')
    }
    throw error
  }
}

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
  async fetch(request, env, ctx): Promise<Response> {
    if ((env.OUTSIDE_ACCESS ?? '').trim().toLowerCase() === 'off') {
      return message(503, 'Switched off', 'Outside AI apps are switched off for now.')
    }
    const visitor = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    if (!(await env.VISITORS.limit({ key: visitor })).success) {
      return new Response('Too many requests', { status: 429, headers: { 'Retry-After': '60' } })
    }
    try {
      return await route(request, env, ctx)
    } catch (error) {
      // The path only: a query can hold a code.
      console.error(
        'mcp',
        new URL(request.url).pathname,
        error instanceof Error ? error.message : ''
      )
      return new Response('Something went wrong. Try again in a minute.', { status: 500 })
    }
  }
} satisfies ExportedHandler<Env>
