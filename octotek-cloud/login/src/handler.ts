import { PRODUCT_NAME } from './product-name'
import { ICON_PNG_BASE64 } from './logo'
import {
  handleArtifactApi,
  handleArtifactPage,
  handleShareHostRequest,
  type ArtifactStore
} from './artifacts'
import type { LoginConfig } from './config'
import { isRelayHostId, mintRelayToken, relayHostIdFor, relayJwks } from './relay-token'
import { isConnectorMachineId, mintConnectorToken } from './connector-token'
import { randomToken, seal, sha256Base64Url, sha256Hex, unseal, verifyPkce } from './crypto'
import { CODE_SCRIPT_HASH, codePage, emailPage, messagePage } from './pages'
import { ADMIN_CALLBACK_FLAG, createAdminHandler } from './admin'
import type { AdminStore, DeviceReport, MfaProvider } from './admin-supabase'
import { deviceReport } from './device-report'
import type { ResourceFiles } from './resources'
import { ORGS_FLAG, createOrgApi } from './orgs/api'
import { GROUPS_FLAG } from './orgs/groups-api'
import { COMPANY_CALLBACK_FLAG, createCompanyConsole } from './orgs/company-console'
import type {
  GroupStore,
  InviteMailer,
  OrgStore,
  OutsideStore,
  StaffOrgStore,
  StaffOutsideStore
} from './orgs/types'
import {
  UpstreamError,
  type AuthProvider,
  type LoginStore,
  type PendingRequest,
  type ColleagueRecord,
  type SettingsDocument,
  type SupabaseSession,
  type SupabaseUser
} from './types'

export type HandlerDeps = {
  config: LoginConfig
  auth: AuthProvider
  store: LoginStore
  artifacts: ArtifactStore
  /** Super admin portal (/admin) and device check-ins; off when missing. */
  admin?: { mfa: MfaProvider; store: AdminStore; resources?: ResourceFiles }
  /** Organizations, seats and invites; also needs config.orgsEnabled. */
  orgs?: {
    store: OrgStore
    staff?: StaffOrgStore
    mailer?: InviteMailer
    groups?: GroupStore
    /** Outside AI apps; only used while config.mcpUrl is set. */
    outside?: OutsideStore
    staffOutside?: StaffOutsideStore
  }
  /** The knowledge service (/v1/knowledge), which checks each caller's token itself; off when missing. */
  knowledge?: (request: Request) => Promise<Response>
  now?: () => number
}

/** Work that may finish after the response (Cloudflare's ctx.waitUntil). */
export type Defer = (work: Promise<unknown>) => void

const REQUEST_TTL_MS = 15 * 60_000
const CODE_TTL_MS = 2 * 60_000
const MAX_SETTINGS_BYTES = 256 * 1024
/** One colleague: its SOUL.md, skills and picture. The table allows a little under 4 MB. */
export const MAX_COLLEAGUE_BYTES = 3 * 1024 * 1024
export const COLLEAGUE_SYNC_FLAG = 'octotek.colleagueSync'
const COLLEAGUE_PATH = /^\/v1\/octotek\/colleagues\/([a-z0-9-]{8,64})$/
export const SETTINGS_SYNC_FLAG = 'octotek.settingsSync'
export const KNOWLEDGE_FLAG = 'octotek.knowledge'
/** Settings calls one account may make per minute. The app syncs a few times an hour, so only a
 *  stuck client reaches this; it gets 429 and backs off instead of using up the daily requests. */
export const SETTINGS_CALLS_PER_MINUTE = 30
const SETTINGS_RATE_WINDOW_MS = 60_000

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  })
}

function html(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-frame-options': 'DENY',
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src '${CODE_SCRIPT_HASH}'; img-src data:; form-action 'self' http://127.0.0.1:* http://localhost:*; base-uri 'none'; frame-ancestors 'none'`
    }
  })
}

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } })
}

/** The app listens on a loopback port it picks; nothing else may receive a code. */
export function isLoopbackRedirect(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]') &&
      url.port !== '' &&
      url.pathname === '/auth/callback' &&
      url.search === '' &&
      url.hash === ''
    )
  } catch {
    return false
  }
}

function displayNameOf(user: SupabaseUser): string | undefined {
  const meta = user.user_metadata ?? {}
  for (const key of ['full_name', 'name', 'user_name']) {
    const value = meta[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return undefined
}

/** OctoTEK has one personal workspace per person; its id is the user id. */
function cloudSummary(user: SupabaseUser, now: number) {
  return {
    cloudProfileId: user.id,
    userId: user.id,
    email: user.email ?? '',
    displayName: displayNameOf(user),
    activeOrgId: user.id,
    activeOrgName: 'Personal',
    linkedAt: now
  }
}

function organizations(user: SupabaseUser) {
  return [{ orgId: user.id, name: 'Personal', role: 'owner' }]
}

type Features = { orgs: boolean; knowledge: boolean; groups: boolean }

function capabilities(now: number, { orgs, knowledge, groups }: Features) {
  // relay.use: every OctoTEK account may pair a phone through the OctoTEK relay.
  return {
    flags: {
      [SETTINGS_SYNC_FLAG]: true,
      [COLLEAGUE_SYNC_FLAG]: true,
      'relay.use': true,
      ...(orgs ? { [ORGS_FLAG]: true } : {}),
      ...(knowledge ? { [KNOWLEDGE_FLAG]: true } : {}),
      ...(groups ? { [GROUPS_FLAG]: true } : {})
    },
    refreshedAt: now
  }
}

function sessionBody(session: SupabaseSession, now: number, features: Features) {
  return {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
    cloud: cloudSummary(session.user, now),
    organizations: organizations(session.user),
    capabilities: capabilities(now, features)
  }
}

function bearer(request: Request): string | null {
  const header = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(.+)$/i.exec(header)
  return match ? match[1].trim() : null
}

async function readJson(
  request: Request,
  maxBytes = MAX_SETTINGS_BYTES
): Promise<Record<string, unknown>> {
  const text = await request.text()
  if (text.length > maxBytes + 4096) {
    throw new HttpError(413, 'body_too_large')
  }
  if (!text) {
    return {}
  }
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    throw new HttpError(400, 'invalid_json')
  }
}

async function readForm(request: Request): Promise<URLSearchParams> {
  const text = await request.text()
  return new URLSearchParams(text.slice(0, 8192))
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(code)
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function createHandler(
  deps: HandlerDeps
): (request: Request, defer?: Defer) => Promise<Response> {
  const { config, auth, store } = deps
  const now = deps.now ?? Date.now
  const admin = deps.admin
    ? createAdminHandler({
        config,
        auth,
        mfa: deps.admin.mfa,
        store: deps.admin.store,
        resources: deps.admin.resources,
        orgs:
          config.orgsEnabled && deps.orgs?.staff
            ? {
                staff: deps.orgs.staff,
                mailer: deps.orgs.mailer,
                outside: deps.orgs.staffOutside
              }
            : undefined,
        now
      })
    : null

  const orgsOn = Boolean(config.orgsEnabled && deps.orgs)
  // Knowledge lives inside organizations (a Personal space included), so it needs them on.
  const knowledgeOn = Boolean(orgsOn && deps.knowledge)
  const features: Features = {
    orgs: orgsOn,
    knowledge: knowledgeOn,
    groups: Boolean(orgsOn && deps.orgs?.groups)
  }

  /** Notes which computer (or relay host) used an account; never blocks or fails the request. */
  function noteDevice(defer: Defer, report: DeviceReport | null): void {
    if (!report || !deps.admin) return
    defer(
      deps.admin.store
        .recordDevice(report)
        .catch((error) =>
          console.error('octotek-login device', error instanceof Error ? error.message : error)
        )
    )
  }

  async function liveRequest(id: string): Promise<PendingRequest | null> {
    if (!id) {
      return null
    }
    const pending = await store.getRequest(id)
    return pending && pending.expiresAt > now() ? pending : null
  }

  const callbackUrl = (origin: string, id: string) =>
    `${config.publicUrl || origin}/v1/desktop/auth/oauth-callback?request=${encodeURIComponent(id)}`

  const url0 = (request: Request) => new URL(request.url).origin

  const expiredPage = () =>
    html(
      410,
      messagePage(
        'This sign-in has already finished or expired',
        `Go back to ${PRODUCT_NAME}. If you are not signed in yet, choose Sign in again.`
      )
    )

  /** The browser finished signing in: hand the app a one-time code on its loopback address. */
  async function finish(requestId: string, session: SupabaseSession): Promise<Response> {
    const pending = await store.takeRequest(requestId)
    if (!pending || pending.expiresAt <= now()) {
      return expiredPage()
    }
    const code = randomToken()
    await store.createCode({
      codeHash: sha256Hex(code),
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      codeChallenge: pending.codeChallenge,
      sealedSession: seal(JSON.stringify(session), config.codeSecret),
      expiresAt: now() + CODE_TTL_MS
    })
    const target = new URL(pending.redirectUri)
    target.searchParams.set('code', code)
    target.searchParams.set('state', pending.state)
    return redirect(target.toString())
  }

  async function authorize(url: URL): Promise<Response> {
    const p = url.searchParams
    const redirectUri = p.get('redirect_uri') ?? ''
    if (p.get('client_id') !== config.clientId || !isLoopbackRedirect(redirectUri)) {
      // Never redirect to an address we do not trust.
      return html(
        400,
        messagePage('Sign-in request not valid', `Open sign-in from the ${PRODUCT_NAME} app.`)
      )
    }
    const state = p.get('state') ?? ''
    const challenge = p.get('code_challenge') ?? ''
    if (
      p.get('response_type') !== 'code' ||
      p.get('code_challenge_method') !== 'S256' ||
      !state ||
      !/^[A-Za-z0-9_-]{43}$/.test(challenge)
    ) {
      const back = new URL(redirectUri)
      back.searchParams.set('error', 'invalid_request')
      if (state) back.searchParams.set('state', state)
      return redirect(back.toString())
    }
    const id = randomToken()
    await store.createRequest({
      id,
      clientId: config.clientId,
      redirectUri,
      state,
      codeChallenge: challenge,
      nonce: p.get('nonce') ?? '',
      localProfileId: p.get('local_profile_id') ?? '',
      expiresAt: now() + REQUEST_TTL_MS
    })
    return html(200, emailPage({ requestId: id, providers: config.oauthProviders }))
  }

  async function email(request: Request): Promise<Response> {
    const form = await readForm(request)
    const id = form.get('request') ?? ''
    const address = (form.get('email') ?? '').trim().toLowerCase()
    if (!(await liveRequest(id))) {
      return expiredPage()
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 254) {
      return html(
        400,
        emailPage({
          requestId: id,
          providers: config.oauthProviders,
          error: 'Enter a valid email address.'
        })
      )
    }
    // The email carries a sign-in link (Supabase's default template) and, with a custom template,
    // a code. The link comes back through the same PKCE callback as GitHub and Google.
    const verifier = randomToken()
    await store.setRequestVerifier(id, verifier)
    try {
      await auth.sendEmailCode(address, callbackUrl(url0(request), id), sha256Base64Url(verifier))
    } catch (error) {
      const message =
        error instanceof UpstreamError && error.status === 429
          ? 'Too many codes were sent. Wait a minute and try again.'
          : 'We could not send a code right now. Try again in a moment.'
      return html(
        502,
        emailPage({ requestId: id, providers: config.oauthProviders, error: message })
      )
    }
    return html(200, codePage({ requestId: id, email: address }))
  }

  async function verify(request: Request): Promise<Response> {
    const form = await readForm(request)
    const id = form.get('request') ?? ''
    const address = (form.get('email') ?? '').trim().toLowerCase()
    const code = (form.get('code') ?? '').replace(/\s+/g, '')
    if (!(await liveRequest(id))) {
      return expiredPage()
    }
    let session: SupabaseSession
    try {
      session = await auth.verifyEmailCode(address, code)
    } catch {
      return html(
        400,
        codePage({
          requestId: id,
          email: address,
          error: 'That code did not work. Check it and try again.'
        })
      )
    }
    return finish(id, session)
  }

  async function oauthStart(url: URL): Promise<Response> {
    const id = url.searchParams.get('request') ?? ''
    const provider = url.searchParams.get('provider') ?? ''
    if (!(config.oauthProviders as string[]).includes(provider)) {
      return html(
        400,
        messagePage('Sign-in option not available', 'Use your email address instead.')
      )
    }
    if (!(await liveRequest(id))) {
      return expiredPage()
    }
    const verifier = randomToken()
    await store.setRequestVerifier(id, verifier)
    const back = callbackUrl(url.origin, id)
    return redirect(auth.oauthAuthorizeUrl(provider, back, sha256Base64Url(verifier)))
  }

  async function oauthCallback(url: URL): Promise<Response> {
    const id = url.searchParams.get('request') ?? ''
    const pending = await liveRequest(id)
    if (!pending || !pending.supabaseVerifier) {
      return expiredPage()
    }
    const authCode = url.searchParams.get('code')
    if (!authCode) {
      return html(
        200,
        emailPage({
          requestId: id,
          providers: config.oauthProviders,
          error: 'That sign-in was cancelled or failed. Try again.'
        })
      )
    }
    let session: SupabaseSession
    try {
      session = await auth.exchangeOAuthCode(authCode, pending.supabaseVerifier)
    } catch {
      return html(
        200,
        emailPage({
          requestId: id,
          providers: config.oauthProviders,
          error: 'That sign-in failed. Try again.'
        })
      )
    }
    return finish(id, session)
  }

  async function cancel(url: URL): Promise<Response> {
    const pending = await store.takeRequest(url.searchParams.get('request') ?? '')
    if (!pending) {
      return html(200, messagePage('Sign-in cancelled', 'You can close this tab.'))
    }
    const back = new URL(pending.redirectUri)
    back.searchParams.set('error', 'access_denied')
    back.searchParams.set('state', pending.state)
    return redirect(back.toString())
  }

  async function sessionExchange(request: Request, defer: Defer): Promise<Response> {
    const body = await readJson(request)
    const code = str(body.code)
    const verifier = str(body.codeVerifier)
    if (!code || !verifier) {
      return json(400, { error: 'invalid_request' })
    }
    const issued = await store.takeCode(sha256Hex(code))
    if (
      !issued ||
      issued.expiresAt <= now() ||
      issued.redirectUri !== str(body.redirectUri) ||
      !verifyPkce(issued.codeChallenge, verifier)
    ) {
      return json(400, { error: 'invalid_grant' })
    }
    const session = JSON.parse(unseal(issued.sealedSession, config.codeSecret)) as SupabaseSession
    noteDevice(defer, deviceReport(request, session.user.id, str(body.machineId), 'seen'))
    return json(200, sessionBody(session, now(), features))
  }

  async function refresh(request: Request, defer: Defer): Promise<Response> {
    const body = await readJson(request)
    const refreshToken = str(body.refreshToken)
    if (!refreshToken) {
      return json(401, { error: 'invalid_refresh_token' })
    }
    try {
      const session = await auth.refresh(refreshToken)
      noteDevice(defer, deviceReport(request, session.user.id, str(body.machineId), 'seen'))
      return json(200, sessionBody(session, now(), features))
    } catch (error) {
      // The app signs out only on this exact answer, so outages must not look like it.
      if (error instanceof UpstreamError && (error.status === 400 || error.status === 401)) {
        return json(401, { error: 'invalid_refresh_token' })
      }
      throw error
    }
  }

  async function requireUser(request: Request): Promise<{ token: string; user: SupabaseUser }> {
    const token = bearer(request)
    if (!token) {
      throw new HttpError(401, 'missing_access_token')
    }
    try {
      return { token, user: await auth.getUser(token) }
    } catch (error) {
      if (error instanceof UpstreamError && (error.status === 401 || error.status === 403)) {
        throw new HttpError(401, 'invalid_access_token')
      }
      throw error
    }
  }

  const orgApi =
    config.orgsEnabled && deps.orgs
      ? createOrgApi({
          store: deps.orgs.store,
          staff: deps.orgs.staff,
          mailer: deps.orgs.mailer,
          groups: deps.orgs.groups,
          requireUser,
          publicUrl: (request) => config.publicUrl || url0(request),
          now
        })
      : null

  const organization =
    config.orgsEnabled && deps.orgs
      ? createCompanyConsole({
          config,
          auth,
          store: deps.orgs.store,
          staff: deps.orgs.staff,
          mailer: deps.orgs.mailer,
          groups: deps.orgs.groups,
          outside: deps.orgs.outside,
          now
        })
      : null

  async function relayToken(request: Request, defer: Defer): Promise<Response> {
    const { user } = await requireUser(request)
    const body = await readJson(request)
    const relayHostId = str(body.relayHostId)
    // The host must hold the key its id is derived from, so a token cannot name another person's host.
    if (!isRelayHostId(relayHostId) || relayHostIdFor(str(body.hostPublicKeyB64)) !== relayHostId) {
      return json(400, { error: 'invalid_request' })
    }
    noteDevice(defer, deviceReport(request, user.id, `relay:${relayHostId}`, 'relay'))
    return json(
      200,
      mintRelayToken({
        codeSecret: config.codeSecret,
        issuer: config.publicUrl || url0(request),
        userId: user.id,
        relayHostId,
        now: now()
      })
    )
  }

  async function connectorToken(request: Request, defer: Defer): Promise<Response> {
    const { user } = await requireUser(request)
    const machineId = str((await readJson(request)).machineId)
    if (!isConnectorMachineId(machineId)) {
      return json(400, { error: 'invalid_request' })
    }
    noteDevice(defer, deviceReport(request, user.id, machineId, 'connector'))
    return json(
      200,
      mintConnectorToken({
        codeSecret: config.codeSecret,
        issuer: config.publicUrl || url0(request),
        userId: user.id,
        machineId,
        now: now()
      })
    )
  }

  async function capabilitiesRoute(request: Request): Promise<Response> {
    const { user } = await requireUser(request)
    return json(200, {
      cloud: cloudSummary(user, now()),
      organizations: organizations(user),
      capabilities: capabilities(now(), features)
    })
  }

  async function profile(request: Request): Promise<Response> {
    const { token } = await requireUser(request)
    const body = await readJson(request)
    const name = str(body.name).slice(0, 120)
    if (name) {
      await auth.updateDisplayName(token, name)
    }
    const refreshToken = str(body.refreshToken)
    if (!refreshToken) {
      return json(400, { error: 'invalid_request' })
    }
    return json(200, sessionBody(await auth.refresh(refreshToken), now(), features))
  }

  async function org(request: Request): Promise<Response> {
    const { user } = await requireUser(request)
    const body = await readJson(request)
    if (str(body.orgId) !== user.id) {
      return json(404, { error: 'org_not_found' })
    }
    return json(200, {
      cloud: cloudSummary(user, now()),
      organizations: organizations(user),
      capabilities: capabilities(now(), features)
    })
  }

  async function logout(request: Request): Promise<Response> {
    const token = bearer(request)
    if (token) {
      // Best effort: an expired access token still means the person is signed out here.
      await auth.logout(token).catch(() => undefined)
    }
    return json(200, { ok: true })
  }

  // Per worker instance: a backstop for a looping client, not an exact quota.
  const settingsCalls = new Map<string, number[]>()

  function settingsRateLimited(userId: string): boolean {
    const at = now()
    const recent = (settingsCalls.get(userId) ?? []).filter(
      (time) => at - time < SETTINGS_RATE_WINDOW_MS
    )
    if (recent.length >= SETTINGS_CALLS_PER_MINUTE) {
      settingsCalls.set(userId, recent)
      return true
    }
    recent.push(at)
    settingsCalls.set(userId, recent)
    if (settingsCalls.size > 10_000) {
      settingsCalls.clear()
    }
    return false
  }

  async function settings(request: Request): Promise<Response> {
    const { token, user } = await requireUser(request)
    if (settingsRateLimited(user.id)) {
      const limited = json(429, { error: 'too_many_requests' })
      limited.headers.set('retry-after', String(SETTINGS_RATE_WINDOW_MS / 1000))
      return limited
    }
    if (request.method === 'GET') {
      const document = await store.getSettings(token, user.id)
      return json(200, document ?? emptySettings())
    }
    if (request.method !== 'PUT') {
      return json(405, { error: 'method_not_allowed' })
    }
    const body = await readJson(request)
    const parsed = parseSettingsUpload(body)
    if (!parsed) {
      return json(400, { error: 'invalid_settings' })
    }
    if (JSON.stringify(parsed.values).length > MAX_SETTINGS_BYTES) {
      return json(413, { error: 'settings_too_large' })
    }
    // Saving the copy the account already has would only bump the revision: hand it back instead.
    const current = await store.getSettings(token, user.id)
    if (
      current &&
      sortedJson(current.values) === sortedJson(parsed.values) &&
      sortedJson(current.updatedAt) === sortedJson(parsed.updatedAt)
    ) {
      return json(200, current)
    }
    const result = await store.saveSettings(
      token,
      parsed.baseRevision,
      parsed.values,
      parsed.updatedAt
    )
    return result.status === 'saved'
      ? json(200, result.document)
      : json(409, { error: 'revision_conflict', current: result.current })
  }

  async function colleagues(request: Request): Promise<Response> {
    const { token, user } = await requireUser(request)
    return json(200, { colleagues: await store.listColleagues(token, user.id) })
  }

  async function colleague(request: Request, syncId: string): Promise<Response> {
    const { token, user } = await requireUser(request)
    if (request.method === 'GET') {
      const found = await store.getColleague(token, user.id, syncId)
      return found ? json(200, found) : json(404, { error: 'not_found' })
    }
    if (request.method !== 'PUT') {
      return json(405, { error: 'method_not_allowed' })
    }
    const parsed = parseColleagueUpload(syncId, await readJson(request, MAX_COLLEAGUE_BYTES))
    if (!parsed) {
      return json(400, { error: 'invalid_colleague' })
    }
    if (JSON.stringify(parsed.data ?? null).length > MAX_COLLEAGUE_BYTES) {
      return json(413, { error: 'colleague_too_large' })
    }
    const result = await store.saveColleague(token, parsed)
    return result.status === 'saved'
      ? json(200, result.colleague)
      : json(409, { error: 'stale', current: result.current })
  }

  return async function handle(
    request: Request,
    defer: Defer = (work) => void work
  ): Promise<Response> {
    const url = new URL(request.url)
    const routed = url.searchParams.get('__path')
    const path = url.pathname.startsWith('/v1/') ? url.pathname : (routed ?? url.pathname)
    url.searchParams.delete('__path')
    const route = `${request.method} ${path.replace(/\/+$/, '') || '/'}`
    const shareHost = config.shareUrl ? new URL(config.shareUrl).host : null
    try {
      if (shareHost && url.host === shareHost) {
        // Client watch links for portal resources share the short address with share links.
        if (admin && url.pathname.startsWith('/watch/')) {
          const watched = await admin.handle(request, url, url.pathname)
          if (watched) return watched
        }
        if (url.pathname === '/' && request.method === 'GET') {
          return html(200, messagePage(`${PRODUCT_NAME}`, 'Open a shared link to see its page.'))
        }
        return await handleShareHostRequest(
          request,
          url.pathname,
          { store: deps.artifacts, now },
          messagePage
        )
      }
      if (url.pathname.startsWith('/v1/knowledge/')) {
        return knowledgeOn && deps.knowledge
          ? await deps.knowledge(request)
          : json(404, { error: 'not_found' })
      }
      const adminResponse = admin ? await admin.handle(request, url, path) : null
      if (adminResponse) {
        return adminResponse
      }
      const artifactResponse =
        (await handleArtifactPage(request, path, { store: deps.artifacts, now }, messagePage)) ??
        (await handleArtifactApi(request, path.replace(/\/+$/, ''), {
          store: deps.artifacts,
          codeSecret: config.codeSecret,
          requireUserId: async (r) => (await requireUser(r)).user.id,
          shareUrl: (r, slug) =>
            config.shareUrl
              ? `${config.shareUrl}/${slug}`
              : `${config.publicUrl || url0(r)}/a/${slug}`,
          now
        }))
      if (artifactResponse) {
        return artifactResponse
      }
      // Seam: the organization console (/company, /join, /connect) is consulted here, before the JSON API.
      const companyResponse = organization ? await organization.handle(request, url, path) : null
      if (companyResponse) {
        return companyResponse
      }
      const orgResponse = orgApi ? await orgApi.handle(request, path.replace(/\/+$/, '')) : null
      if (orgResponse) {
        return orgResponse
      }
      switch (route) {
        case 'GET /':
          return html(
            200,
            messagePage(`${PRODUCT_NAME} sign-in`, `Open ${PRODUCT_NAME} and choose Sign in.`)
          )
        case 'GET /v1/health':
          return json(200, { ok: true })
        case 'GET /v1/brand/octotek-icon.png':
          return new Response(
            Uint8Array.from(atob(ICON_PNG_BASE64), (c) => c.charCodeAt(0)),
            {
              headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=604800' }
            }
          )
        case 'GET /v1/desktop/auth/authorize':
          return await authorize(url)
        case 'POST /v1/desktop/auth/email':
          return await email(request)
        case 'POST /v1/desktop/auth/verify':
          return await verify(request)
        case 'GET /v1/desktop/auth/oauth':
          return await oauthStart(url)
        case 'GET /v1/desktop/auth/oauth-callback':
          return admin && url.searchParams.get(ADMIN_CALLBACK_FLAG) === '1'
            ? await admin.emailLink(request, url)
            : organization && url.searchParams.get(COMPANY_CALLBACK_FLAG) === '1'
              ? await organization.emailLink(request, url)
              : await oauthCallback(url)
        case 'GET /v1/desktop/auth/cancel':
          return await cancel(url)
        case 'POST /v1/desktop/auth/session':
          return await sessionExchange(request, defer)
        case 'POST /v1/desktop/auth/refresh':
          return await refresh(request, defer)
        case 'POST /v1/desktop/auth/capabilities':
          return await capabilitiesRoute(request)
        case 'POST /v1/desktop/auth/profile':
          return await profile(request)
        case 'POST /v1/desktop/auth/org':
          return await org(request)
        case 'POST /v1/desktop/auth/logout':
          return await logout(request)
        case 'POST /v1/desktop/auth/relay-token':
          return await relayToken(request, defer)
        case 'POST /v1/desktop/auth/connector-token':
          return await connectorToken(request, defer)
        case 'GET /.well-known/jwks.json':
          return json(200, relayJwks(config.codeSecret))
        case 'GET /v1/octotek/settings':
        case 'PUT /v1/octotek/settings':
          return await settings(request)
        case 'GET /v1/octotek/colleagues':
          return await colleagues(request)
        default: {
          const colleaguePath = COLLEAGUE_PATH.exec(path.replace(/\/+$/, ''))
          if (colleaguePath && (request.method === 'GET' || request.method === 'PUT')) {
            return await colleague(request, colleaguePath[1])
          }
          return json(404, { error: 'not_found' })
        }
      }
    } catch (error) {
      if (error instanceof HttpError) {
        return json(error.status, { error: error.code })
      }
      console.error('octotek-login', route, error instanceof Error ? error.message : error)
      return json(502, { error: 'upstream_unavailable' })
    }
  }
}

/** JSON with object keys sorted, since jsonb hands keys back in its own order. */
export function sortedJson(value: unknown): string {
  const sort = (entry: unknown): unknown => {
    if (Array.isArray(entry)) {
      return entry.map(sort)
    }
    if (entry && typeof entry === 'object') {
      const record = entry as Record<string, unknown>
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, sort(record[key])])
      )
    }
    return entry
  }
  return JSON.stringify(sort(value)) ?? 'null'
}

export function emptySettings(): SettingsDocument {
  return { revision: 0, values: {}, updatedAt: {} }
}

export function parseSettingsUpload(body: Record<string, unknown>): {
  baseRevision: number
  values: Record<string, unknown>
  updatedAt: Record<string, number>
} | null {
  const { baseRevision, values, updatedAt } = body
  if (
    typeof baseRevision !== 'number' ||
    !Number.isInteger(baseRevision) ||
    baseRevision < 0 ||
    !values ||
    typeof values !== 'object' ||
    Array.isArray(values) ||
    !updatedAt ||
    typeof updatedAt !== 'object' ||
    Array.isArray(updatedAt)
  ) {
    return null
  }
  const stamps: Record<string, number> = {}
  for (const [key, stamp] of Object.entries(updatedAt)) {
    if (typeof stamp !== 'number' || !Number.isFinite(stamp)) {
      return null
    }
    stamps[key] = stamp
  }
  return { baseRevision, values: values as Record<string, unknown>, updatedAt: stamps }
}

export function parseColleagueUpload(
  syncId: string,
  body: Record<string, unknown>
): ColleagueRecord | null {
  const { updatedAt, deleted, hash, data } = body
  if (typeof updatedAt !== 'number' || !Number.isSafeInteger(updatedAt) || updatedAt <= 0) {
    return null
  }
  if (typeof deleted !== 'boolean' || (hash !== undefined && typeof hash !== 'string')) {
    return null
  }
  if (typeof hash === 'string' && hash.length > 128) {
    return null
  }
  if (!deleted && (!data || typeof data !== 'object' || Array.isArray(data))) {
    return null
  }
  return {
    syncId,
    updatedAt,
    deleted,
    hash: typeof hash === 'string' ? hash : '',
    data: deleted ? null : (data as Record<string, unknown>)
  }
}
