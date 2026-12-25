import { AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider'
import { docFor, foldersFor } from './access'
import { appOf } from './apps'
import type { Env } from './env'
import { FOLDERS, isOrg, ORGS, PEOPLE, personOf, type OrgSlug } from './library'
import { mcpServer } from './mcp'
import { authorizationServer, orgOfResource, registryOf, SCOPE, type Props } from './oauth'
import {
  connectionsPage,
  consentPage,
  homePage,
  messagePage,
  PAGE_HEADERS,
  signInPage,
  sourcePage,
  switchPerson
} from './pages'
import { ENDED_COOKIE, safeNext, sameText, sessionCookie, sessionPerson } from './session'

export { Registry } from './registry'

const html = (body: string, status = 200, headers?: HeadersInit) => {
  const all = new Headers(headers)
  for (const [name, value] of Object.entries(PAGE_HEADERS)) {
    if (!all.has(name)) {
      all.set(name, value)
    }
  }
  return new Response(body, { status, headers: all })
}

const go = (location: string, headers?: HeadersInit) => {
  const all = new Headers(headers)
  all.set('Location', location)
  return new Response(null, { status: 303, headers: all })
}

const signInFirst = (url: URL) =>
  go(`/sign-in?next=${encodeURIComponent(url.pathname + url.search)}`)

async function signIn(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'POST') {
    return html(signInPage(safeNext(url.searchParams.get('next'), url.origin)))
  }
  const form = await request.formData()
  const next = safeNext(String(form.get('next') ?? '/'), url.origin)
  const registry = registryOf(env)
  if (!(await registry.mayTryPasscode())) {
    return html(signInPage(next, 'Too many tries. Wait ten minutes.'), 429)
  }
  const person = personOf(String(form.get('person') ?? ''))
  if (!person || !(await sameText(String(form.get('passcode') ?? ''), env.TEST_PASSCODE))) {
    await registry.wrongPasscode()
    return html(signInPage(next, 'That passcode is not right.'), 401)
  }
  return go(next, { 'Set-Cookie': await sessionCookie(env.SESSION_SECRET, person.id) })
}

async function signOut(request: Request, origin: string): Promise<Response> {
  if (request.method !== 'POST') {
    return go('/')
  }
  const next = safeNext(String((await request.formData()).get('next') ?? '/'), origin)
  const to = next === '/' ? '/' : `/sign-in?next=${encodeURIComponent(next)}`
  return go(to, { 'Set-Cookie': ENDED_COOKIE })
}

const REFUSED = 'This app is not approved'

async function askConsent(request: Request, env: Env, url: URL): Promise<Response> {
  const oauth = authorizationServer(url.origin).getOAuthApi(env)
  const registry = registryOf(env)
  const asked = await oauth.parseAuthRequest(request)
  const org = orgOfResource(url.origin, asked.resource)
  const app = appOf(asked.clientId, asked.redirectUri)
  if (!org) {
    return html(
      messagePage('Unknown address', 'The app did not name one of the test organizations.'),
      400
    )
  }
  await registry.note(
    org,
    'sign-in',
    `client ${asked.clientId}, returns to ${asked.redirectUri}, resource ${asked.resource}, scope ${asked.scope.join(' ') || 'none'}: ${app ?? 'refused'}`
  )
  if (!app) {
    return html(
      messagePage(
        REFUSED,
        `${ORGS[org]} lets only Claude, ChatGPT and apps on your own computer connect. This one sends access somewhere else.`
      ),
      403
    )
  }
  const person = await sessionPerson(env.SESSION_SECRET, request)
  if (!person) {
    return signInFirst(url)
  }
  const here = url.pathname + url.search
  const refusal = await refusalFor(env, org, person.id, app)
  if (refusal) {
    return html(messagePage('You cannot connect this', refusal, switchPerson(here)), 403)
  }
  const settings = await registry.settings(org)
  const details = await oauth.describeConsent(asked)
  const consent = await oauth.beginConsent(asked)
  const folders = foldersFor(person, org, new Set(settings.keptOut)).map((folder) => folder.name)
  const view = {
    app,
    org,
    person,
    handle: consent.handle,
    clientName: details.clientName,
    redirectHost: details.redirectHost,
    folders,
    here
  }
  return html(consentPage(view), 200, consent.headers)
}

/** Why this person may not connect this app to this organization, or null when they may. */
async function refusalFor(env: Env, org: OrgSlug, id: string, app: string): Promise<string | null> {
  const settings = await registryOf(env).settings(org)
  if (!personOf(id)?.groups[org]) {
    return `You are not a member of ${ORGS[org]}.`
  }
  if (!settings.on) {
    return `${ORGS[org]} has turned outside AI apps off.`
  }
  if (settings.blocked.includes(id)) {
    return `${ORGS[org]} does not let you connect outside AI apps.`
  }
  return app === 'local' && !settings.local
    ? `${ORGS[org]} does not allow apps on a computer.`
    : null
}

async function decideConsent(request: Request, env: Env, url: URL): Promise<Response> {
  const oauth = authorizationServer(url.origin).getOAuthApi(env)
  const form = await request.formData()
  const handle = String(form.get('handle') ?? '')
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle)
    return new Response(null, { status: 302, headers: denied.headers })
  }
  const person = await sessionPerson(env.SESSION_SECRET, request)
  // The person on the page must still be the one signed in.
  if (!person || person.id !== form.get('person')) {
    return html(messagePage('Please start again', 'You signed in as someone else meanwhile.'), 400)
  }
  const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] })
  const { clientId, redirectUri, resource } = approved.request
  const org = orgOfResource(url.origin, resource)
  const app = appOf(clientId, redirectUri)
  const refusal = org && app ? await refusalFor(env, org, person.id, app) : REFUSED
  if (!org || !app || refusal) {
    return html(messagePage('You cannot connect this', refusal ?? REFUSED), 403)
  }
  const connection = await registryOf(env).addConnection({ org, person: person.id, app, clientId })
  const props: Props = { connection, org }
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: person.id,
    metadata: { connection },
    scope: approved.request.scope,
    props
  })
  approved.headers.set('Location', redirectTo)
  return new Response(null, { status: 302, headers: approved.headers })
}

async function authorize(request: Request, env: Env, url: URL): Promise<Response> {
  try {
    return request.method === 'POST'
      ? await decideConsent(request, env, url)
      : await askConsent(request, env, url)
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) {
      return Response.redirect(error.redirectTo, 302)
    }
    if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
      const text =
        error instanceof AuthorizationError ? error.description : 'The app could not be checked.'
      await registryOf(env).note('-', 'sign-in', `failed: ${error.message}`)
      return html(messagePage('This did not work', `${text} Start again from the AI app.`), 400)
    }
    throw error
  }
}

async function connections(request: Request, env: Env, url: URL, org: OrgSlug): Promise<Response> {
  const person = await sessionPerson(env.SESSION_SECRET, request)
  if (!person) {
    return signInFirst(url)
  }
  if (!person.groups[org]?.includes('owner')) {
    return html(messagePage('Owners only', 'Sign in as an owner to manage connected apps.'), 403)
  }
  const registry = registryOf(env)
  if (request.method === 'POST') {
    const form = await request.formData()
    if (form.get('do') === 'disconnect') {
      const id = String(form.get('id') ?? '')
      if ((await registry.connections(org)).some((row) => row.id === id)) {
        await registry.disconnect(id, person.id)
      }
    } else if (form.get('do') === 'save') {
      const keptOut = form.getAll('keptOut').map(String)
      const blocked = form.getAll('blocked').map(String)
      await registry.saveSettings(org, {
        on: form.has('on'),
        local: form.has('local'),
        keptOut: FOLDERS.filter((folder) => folder.org === org && keptOut.includes(folder.id)).map(
          (folder) => folder.id
        ),
        blocked: PEOPLE.filter((entry) => blocked.includes(entry.id)).map((entry) => entry.id)
      })
    }
    return go(url.pathname)
  }
  const [settings, rows, events] = await Promise.all([
    registry.settings(org),
    registry.connections(org),
    registry.events(org)
  ])
  return html(connectionsPage(org, settings, rows, events))
}

async function source(request: Request, env: Env, url: URL, org: OrgSlug, id: string) {
  const person = await sessionPerson(env.SESSION_SECRET, request)
  if (!person) {
    return signInFirst(url)
  }
  const found = docFor(person, org, id)
  return found
    ? html(sourcePage(org, found.folder.name, found.doc, Number(url.searchParams.get('page')) || 1))
    : html(messagePage('Not found', 'This file does not exist, or you cannot see it.'), 404)
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    if (
      !env.TEST_PASSCODE ||
      env.TEST_PASSCODE.length < 20 ||
      (env.SESSION_SECRET?.length ?? 0) < 32
    ) {
      return new Response('The test secrets are not set.', { status: 503 })
    }
    const url = new URL(request.url)
    const { pathname, origin } = url
    const oauthPath =
      pathname.startsWith('/oauth/') || pathname.startsWith('/.well-known/oauth-authorization')
    const [, scoped, slug = '', kind, id = ''] =
      pathname.match(
        /^(\/\.well-known\/oauth-protected-resource)?\/o\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/
      ) ?? []
    if (isOrg(slug) && kind === 'mcp' && !id) {
      return mcpServer(origin, slug).fetch(request, env, ctx)
    }
    if (scoped || oauthPath) {
      return authorizationServer(origin).fetch(request, env, ctx)
    }
    // Forms are accepted only from this service's own pages.
    if (request.method === 'POST' && request.headers.get('Origin') !== origin) {
      return new Response('Forbidden', { status: 403 })
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405 })
    }
    if (isOrg(slug) && kind === 'connections' && !id) {
      return connections(request, env, url, slug)
    }
    if (isOrg(slug) && kind === 'source' && id) {
      return source(request, env, url, slug, id)
    }
    switch (pathname) {
      case '/':
        return html(homePage(origin, await sessionPerson(env.SESSION_SECRET, request)))
      case '/sign-in':
        return signIn(request, env, url)
      case '/sign-out':
        return signOut(request, origin)
      case '/authorize':
        return authorize(request, env, url)
      default:
        return html(messagePage('Not found', 'There is no page at this address.'), 404)
    }
  }
} satisfies ExportedHandler<Env>
