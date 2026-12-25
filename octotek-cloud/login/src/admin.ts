// OctoTEK super admin portal: the root pages of the login service (portal.octotek.io). Staff only (octotek_staff), with an
// email code and a required authenticator app code (Supabase TOTP, aal2). Server-rendered, no JS.
import type { LoginConfig } from './config'
import { randomToken, seal, sha256Base64Url, unseal } from './crypto'
import {
  ADMIN_CSP,
  adminMessagePage,
  auditPage,
  emailCodePage,
  mfaChallengePage,
  mfaEnrollPage,
  overviewPage,
  presentPage,
  resourcesPage,
  signInPage,
  WATCH_CSP,
  watchPage,
  staffPage,
  userPage,
  usersPage
} from './admin-pages'
import type { AdminStore, MfaProvider, StaffMember } from './admin-supabase'
import { createStaffConsole, isCompanyPath } from './orgs/staff-console'
import type { InviteMailer, StaffOrgStore, StaffOutsideStore } from './orgs/types'
import {
  isResourceId,
  MAX_UPLOAD_BYTES,
  newPublicSlug,
  newResourceId,
  serveFile,
  type Resource,
  type ResourceFiles
} from './resources'
import { UpstreamError, type AuthProvider, type SupabaseSession, type SupabaseUser } from './types'

export type AdminDeps = {
  config: LoginConfig
  auth: AuthProvider
  mfa: MfaProvider
  store: AdminStore
  /** Resources section (R2 bucket); off when missing. */
  resources?: ResourceFiles
  /** Organizations section; off when missing. */
  orgs?: { staff: StaffOrgStore; mailer?: InviteMailer; outside?: StaffOutsideStore }
  now: () => number
}

const SESSION_COOKIE = '__Host-octotek-admin'
const PENDING_COOKIE = '__Host-octotek-admin-pending'
/** An admin signs in again (email code and authenticator) at least every 12 hours. */
export const ADMIN_SESSION_MAX_MS = 12 * 60 * 60_000
const PENDING_MAX_MS = 15 * 60_000
const PAGE_SIZE = 50
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The admin email link comes back through the sign-in callback Supabase already allows. */
export const ADMIN_CALLBACK_FLAG = 'admin'

type AdminSession = { a: string; r: string; e: number; s: number }
type Pending = { email: string; verifier: string; exp: number }

function page(status: number, body: string, cookies: string[] = []): Response {
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': ADMIN_CSP,
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow'
  })
  for (const cookie of cookies) headers.append('set-cookie', cookie)
  return new Response(body, { status, headers })
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store' })
  for (const cookie of cookies) headers.append('set-cookie', cookie)
  return new Response(null, { status: 303, headers })
}

// Lax, not Strict: the emailed sign-in link arrives from a mail client (another site).
// Every POST also checks Origin, so Lax does not open the forms to other sites.
function cookie(name: string, value: string, maxAgeMs: number): string {
  return `${name}=${value}; Path=/; Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}; Secure; HttpOnly; SameSite=Lax`
}
const clear = (name: string) => cookie(name, '', 0)

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return null
}

function open<T>(request: Request, name: string, secret: string): T | null {
  const raw = readCookie(request, name)
  if (!raw) return null
  try {
    return JSON.parse(unseal(raw, `admin:${secret}`)) as T
  } catch {
    return null
  }
}

const close = (value: unknown, secret: string) => seal(JSON.stringify(value), `admin:${secret}`)

/** Claims of a token Supabase has already accepted (getUser), so no signature check here. */
export function tokenClaims(token: string): Record<string, unknown> {
  try {
    const payload = token.split('.')[1] ?? ''
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}

/** Forms only count when this page sent them: blocks other sites posting with the cookie. */
// Browsers send Origin "null" under this portal's no-referrer policy, so Sec-Fetch-Site (which a
// page cannot set) decides when present, and a real Origin otherwise.
export function isSameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site')
  if (site) return site === 'same-origin'
  const origin = request.headers.get('origin')
  return !!origin && origin !== 'null' && origin === new URL(request.url).origin
}

async function readForm(request: Request): Promise<URLSearchParams> {
  return new URLSearchParams((await request.text()).slice(0, 4096))
}

const PORTAL_PATHS = new Set([
  '/',
  '/login',
  '/verify',
  '/mfa',
  '/sign-out',
  '/users',
  '/staff',
  '/audit'
])

/** The staff portal's own pages, at the root of the service's address (portal.octotek.io). */
export function isAdminPath(path: string): boolean {
  return (
    PORTAL_PATHS.has(path) ||
    path === '/resources' ||
    /^\/users\/[^/]+$/.test(path) ||
    RESOURCE_PATH.test(path) ||
    WATCH_PATH.test(path)
  )
}

const RESOURCE_PATH = /^\/resources\/([^/]+)(?:\/(file|poster|share|delete))?$/
const WATCH_PATH = /^\/watch\/([^/]+)(?:\/(file|poster))?$/
const RESOURCE_FLASH: Record<string, string> = {
  added: 'Resource added.',
  deleted: 'Resource deleted.',
  shared: 'Client link created. Copy it from the resource below.',
  unshared: 'Client link turned off. Anyone who had it can no longer watch.'
}

export function createAdminHandler(deps: AdminDeps) {
  const { config, auth, mfa, store, now, resources } = deps
  const secret = config.codeSecret
  const organizations = deps.orgs
    ? createStaffConsole({
        config,
        store: deps.orgs.staff,
        mailer: deps.orgs.mailer,
        outside: config.mcpUrl ? deps.orgs.outside : undefined,
        now,
        page,
        redirect
      })
    : null

  /** Changes the resource list, retrying if another change landed in between. */
  async function editCatalog(change: (list: Resource[]) => Resource[] | null): Promise<boolean> {
    if (!resources) return false
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { resources: list, version } = await resources.catalog()
      const next = change(list)
      if (!next) return false
      if (await resources.saveCatalog(next, version)) return true
    }
    throw new Error('resource catalog kept changing')
  }

  async function findResource(id: string): Promise<Resource | null> {
    if (!resources || !isResourceId(id)) return null
    return (await resources.catalog()).resources.find((r) => r.id === id) ?? null
  }

  function sendResourceFile(
    request: Request,
    r: Resource,
    which: string,
    cookies: string[]
  ): Promise<Response> | Response {
    const key = which === 'poster' ? r.poster : r.file
    if (!resources || !key) return new Response('Not found', { status: 404 })
    const headers: Record<string, string> = {
      'cache-control': 'private, max-age=300',
      'x-robots-tag': 'noindex, nofollow'
    }
    if (which === 'file' && new URL(request.url).searchParams.get('download') === '1') {
      headers['content-disposition'] =
        `attachment; filename*=UTF-8''${encodeURIComponent(r.fileName)}`
    }
    const size = which === 'poster' ? -1 : r.bytes
    return serveResource(
      request,
      key,
      size,
      which === 'poster' ? (r.posterType ?? '') : r.type,
      headers,
      cookies
    )
  }

  async function serveResource(
    request: Request,
    key: string,
    size: number,
    type: string,
    headers: Record<string, string>,
    cookies: string[]
  ): Promise<Response> {
    if (!resources) return new Response('Not found', { status: 404 })
    let response: Response
    if (size < 0) {
      const object = await resources.get(key)
      response = object
        ? new Response(object.body, {
            headers: {
              ...headers,
              'content-type': type || object.contentType,
              'x-content-type-options': 'nosniff'
            }
          })
        : new Response('Not found', { status: 404 })
    } else {
      response = await serveFile(request, resources, key, size, type, headers)
    }
    for (const c of cookies) response.headers.append('set-cookie', c)
    return response
  }

  async function addResource(
    request: Request,
    staffEmail: string,
    audit: (action: string, target?: string, detail?: string) => Promise<void>
  ): Promise<Response> {
    if (!resources) return redirect('/resources')
    const length = Number(request.headers.get('content-length') ?? '0')
    if (length > MAX_UPLOAD_BYTES + 64 * 1024) {
      return redirect('/resources?error=too-big')
    }
    const form = await request.formData()
    const title = String(form.get('title') ?? '')
      .trim()
      .slice(0, 120)
    const description = String(form.get('description') ?? '')
      .trim()
      .slice(0, 600)
    const file = form.get('file')
    const poster = form.get('poster')
    if (!title || !(file instanceof File) || file.size === 0) {
      return redirect('/resources?error=missing')
    }
    if (file.size > MAX_UPLOAD_BYTES) return redirect('/resources?error=too-big')
    const id = newResourceId()
    const fileName = file.name.replace(/[\\/\r\n"]/g, '_').slice(0, 160) || 'file'
    const type = file.type || 'application/octet-stream'
    const fileKey = `files/${id}/${fileName}`
    await resources.put(fileKey, await file.arrayBuffer(), type)
    let posterKey: string | null = null
    let posterType: string | null = null
    if (poster instanceof File && poster.size > 0 && poster.type.startsWith('image/')) {
      posterKey = `files/${id}/poster`
      posterType = poster.type
      await resources.put(posterKey, await poster.arrayBuffer(), poster.type)
    }
    const entry: Resource = {
      id,
      title,
      description,
      type,
      fileName,
      file: fileKey,
      bytes: file.size,
      poster: posterKey,
      posterType,
      addedAt: new Date(now()).toISOString(),
      addedBy: staffEmail,
      publicSlug: null
    }
    await editCatalog((list) => [entry, ...list])
    await audit('add_resource', undefined, title)
    return redirect('/resources?done=added')
  }

  async function changeResource(
    request: Request,
    id: string,
    action: string,
    audit: (action: string, target?: string, detail?: string) => Promise<void>
  ): Promise<Response> {
    const found = await findResource(id)
    if (!resources || !found) return redirect('/resources')
    if (action === 'delete') {
      await editCatalog((list) => list.filter((r) => r.id !== id))
      await resources.delete(found.file)
      if (found.poster) await resources.delete(found.poster)
      await audit('delete_resource', undefined, found.title)
      return redirect('/resources?done=deleted')
    }
    const on = (await readForm(request)).get('on') === '1'
    await editCatalog((list) =>
      list.map((r) =>
        r.id === id ? { ...r, publicSlug: on ? (r.publicSlug ?? newPublicSlug()) : null } : r
      )
    )
    await audit(on ? 'share_resource' : 'unshare_resource', undefined, found.title)
    return redirect(`/resources?done=${on ? 'shared' : 'unshared'}`)
  }

  const publicLink = (origin: string) => (slug: string) =>
    `${config.shareUrl || config.publicUrl || origin}/watch/${slug}`

  /** A client's watch link: works for anyone while the link is on. */
  async function watch(
    request: Request,
    slug: string,
    which: string | undefined
  ): Promise<Response> {
    const notFound = () =>
      new Response(
        adminMessagePage('Link not available', 'This link was turned off or does not exist.'),
        {
          status: 404,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': WATCH_CSP
          }
        }
      )
    if (!resources || !isResourceId(slug)) return notFound()
    const found = (await resources.catalog()).resources.find((r) => r.publicSlug === slug)
    if (!found) return notFound()
    if (which) return sendResourceFile(request, found, which, [])
    return new Response(watchPage(found, slug), {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': WATCH_CSP,
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'x-robots-tag': 'noindex, nofollow'
      }
    })
  }

  const sessionCookie = (session: SupabaseSession, startedAt: number) =>
    cookie(
      SESSION_COOKIE,
      close(
        { a: session.accessToken, r: session.refreshToken, e: session.expiresAt, s: startedAt },
        secret
      ),
      startedAt + ADMIN_SESSION_MAX_MS - now()
    )

  type Signed =
    | { kind: 'none'; cookies: string[] }
    | { kind: 'denied'; cookies: string[] }
    | {
        kind: 'mfa' | 'admin'
        session: AdminSession
        user: SupabaseUser
        staff: StaffMember
        cookies: string[]
      }

  /** Who is signed in: refreshes an expiring token and checks the staff list and aal2. */
  async function signedIn(request: Request): Promise<Signed> {
    const session = open<AdminSession>(request, SESSION_COOKIE, secret)
    if (!session || session.s + ADMIN_SESSION_MAX_MS <= now()) {
      return { kind: 'none', cookies: session ? [clear(SESSION_COOKIE)] : [] }
    }
    const cookies: string[] = []
    let current = session
    if (current.e - 60_000 <= now()) {
      try {
        const fresh = await auth.refresh(current.r)
        current = { a: fresh.accessToken, r: fresh.refreshToken, e: fresh.expiresAt, s: session.s }
        cookies.push(sessionCookie(fresh, session.s))
      } catch (error) {
        if (error instanceof UpstreamError && error.status < 500) {
          return { kind: 'none', cookies: [clear(SESSION_COOKIE)] }
        }
        throw error
      }
    }
    let user: SupabaseUser
    try {
      user = await auth.getUser(current.a)
    } catch (error) {
      if (error instanceof UpstreamError && (error.status === 401 || error.status === 403)) {
        return { kind: 'none', cookies: [clear(SESSION_COOKIE)] }
      }
      throw error
    }
    const claims = tokenClaims(current.a)
    if (claims.sub !== user.id) {
      return { kind: 'none', cookies: [clear(SESSION_COOKIE)] }
    }
    const staff = await store.staffByUserId(user.id)
    if (!staff) {
      await auth.logout(current.a).catch(() => undefined)
      return { kind: 'denied', cookies: [clear(SESSION_COOKIE)] }
    }
    return { kind: claims.aal === 'aal2' ? 'admin' : 'mfa', session: current, user, staff, cookies }
  }

  async function mfaStep(
    session: AdminSession,
    cookies: string[],
    error?: string
  ): Promise<Response> {
    const factors = (await mfa.listFactors(session.a)).filter((f) => f.type === 'totp')
    const verified = factors.find((f) => f.status === 'verified')
    if (verified) {
      return page(error ? 400 : 200, mfaChallengePage(verified.id, error), cookies)
    }
    // Leftover half-finished setups would block a new one with the same name.
    for (const factor of factors) {
      await mfa.unenroll(session.a, factor.id).catch(() => undefined)
    }
    const enrollment = await mfa.enrollTotp(session.a)
    return page(error ? 400 : 200, mfaEnrollPage({ ...enrollment, error }), cookies)
  }

  async function startSession(fresh: SupabaseSession): Promise<Response> {
    return redirect('/', [clear(PENDING_COOKIE), sessionCookie(fresh, now())])
  }

  async function signIn(request: Request, url: URL): Promise<Response> {
    const email = ((await readForm(request)).get('email') ?? '').trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return page(400, signInPage('Enter a valid email address.'))
    }
    const verifier = randomToken()
    // Only staff get an email; everyone sees the same page, so the list cannot be probed.
    if (await store.staffByEmail(email)) {
      const back = new URL('/v1/desktop/auth/oauth-callback', config.publicUrl || url.origin)
      back.searchParams.set(ADMIN_CALLBACK_FLAG, '1')
      try {
        await auth.sendEmailCode(email, back.toString(), sha256Base64Url(verifier))
      } catch (error) {
        const message =
          error instanceof UpstreamError && error.status === 429
            ? 'Too many codes were sent. Wait a minute and try again.'
            : 'We could not send a code right now. Try again in a moment.'
        return page(502, signInPage(message))
      }
    }
    const pending: Pending = { email, verifier, exp: now() + PENDING_MAX_MS }
    return page(200, emailCodePage(email), [
      cookie(PENDING_COOKIE, close(pending, secret), PENDING_MAX_MS)
    ])
  }

  function livePending(request: Request): Pending | null {
    const pending = open<Pending>(request, PENDING_COOKIE, secret)
    return pending && pending.exp > now() ? pending : null
  }

  async function verifyEmail(request: Request): Promise<Response> {
    const pending = livePending(request)
    if (!pending) {
      return page(400, signInPage('That sign-in expired. Enter your email again.'), [
        clear(PENDING_COOKIE)
      ])
    }
    const code = ((await readForm(request)).get('code') ?? '').replace(/\s+/g, '')
    let fresh: SupabaseSession
    try {
      fresh = await auth.verifyEmailCode(pending.email, code)
    } catch {
      return page(
        400,
        emailCodePage(pending.email, 'That code did not work. Check it and try again.')
      )
    }
    return startSession(fresh)
  }

  /** The emailed link: Supabase sends it back to the sign-in callback with ?admin=1. */
  async function emailLink(request: Request, url: URL): Promise<Response> {
    const pending = livePending(request)
    const authCode = url.searchParams.get('code')
    if (!pending || !authCode) {
      return page(
        400,
        adminMessagePage(
          'Sign-in link expired',
          'Open the link in the browser where you asked for it, or enter the code instead.'
        ),
        [clear(PENDING_COOKIE)]
      )
    }
    try {
      return await startSession(await auth.exchangeOAuthCode(authCode, pending.verifier))
    } catch {
      return page(
        400,
        adminMessagePage('Sign-in link expired', 'Ask for a new code and try again.'),
        [clear(PENDING_COOKIE)]
      )
    }
  }

  async function verifyMfa(request: Request): Promise<Response> {
    const who = await signedIn(request)
    if (who.kind === 'none') return redirect('/', who.cookies)
    if (who.kind === 'denied') return page(403, noAccess(), who.cookies)
    if (who.kind === 'admin') return redirect('/', who.cookies)
    const form = await readForm(request)
    const factorId = form.get('factor') ?? ''
    const code = (form.get('code') ?? '').replace(/\s+/g, '')
    const before = await mfa.listFactors(who.session.a)
    const factor = before.find((f) => f.id === factorId && f.type === 'totp')
    if (!factor || !/^\d{6}$/.test(code)) {
      return mfaStep(
        who.session,
        who.cookies,
        'Enter the 6-digit code from your authenticator app.'
      )
    }
    let fresh: SupabaseSession
    try {
      fresh = await mfa.verifyTotp(who.session.a, factorId, code)
    } catch (error) {
      if (error instanceof UpstreamError && error.status < 500) {
        // A new setup's QR code cannot be fetched again, so a failed first check starts a fresh one.
        return factor.status === 'verified'
          ? page(
              400,
              mfaChallengePage(
                factorId,
                'That code did not work. Try the newest code in your app.'
              ),
              who.cookies
            )
          : mfaStep(
              who.session,
              who.cookies,
              'That code did not work. Scan this new QR code and try again.'
            )
      }
      throw error
    }
    await store.audit({
      staffUserId: who.user.id,
      staffEmail: who.staff.email,
      action: factor.status === 'verified' ? 'sign_in' : 'mfa_enrolled'
    })
    return redirect('/', [sessionCookie(fresh, who.session.s)])
  }

  async function signOut(request: Request): Promise<Response> {
    const session = open<AdminSession>(request, SESSION_COOKIE, secret)
    if (session) {
      const user = await auth.getUser(session.a).catch(() => null)
      const staff = user ? await store.staffByUserId(user.id).catch(() => null) : null
      if (user && staff) {
        await store
          .audit({ staffUserId: user.id, staffEmail: staff.email, action: 'sign_out' })
          .catch(() => undefined)
      }
      await auth.logout(session.a).catch(() => undefined)
    }
    return redirect('/', [clear(SESSION_COOKIE), clear(PENDING_COOKIE)])
  }

  const noAccess = () =>
    adminMessagePage(
      'No admin access',
      'This account is not on the OctoTEK staff list. You have been signed out.'
    )

  async function adminPage(request: Request, url: URL, path: string): Promise<Response> {
    const who = await signedIn(request)
    if (who.kind === 'none') {
      return path === '/login'
        ? page(200, signInPage(), who.cookies)
        : redirect('/login', who.cookies)
    }
    if (path === '/login') return redirect('/', who.cookies)
    if (who.kind === 'denied') return page(403, noAccess(), who.cookies)
    if (who.kind === 'mfa') return mfaStep(who.session, who.cookies)
    const staffEmail = who.staff.email
    const viewer = organizations ? { email: staffEmail, organizations: true } : staffEmail
    const audit = (action: string, targetUserId?: string, detail?: string) =>
      store.audit({ staffUserId: who.user.id, staffEmail, action, targetUserId, detail })
    const t = now()
    if (organizations && isCompanyPath(path)) {
      return organizations.handle({
        request,
        url,
        path,
        staff: { userId: who.user.id, email: staffEmail },
        cookies: who.cookies,
        audit: (action, detail) => audit(action, undefined, detail)
      })
    }

    if (path === '/') {
      return page(200, overviewPage(viewer, await store.overview()), who.cookies)
    }
    if (path === '/users') {
      const search = (url.searchParams.get('q') ?? '').trim().slice(0, 120)
      const pageNumber = Math.max(
        1,
        Math.min(10_000, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1)
      )
      const result = await store.users(search, PAGE_SIZE, (pageNumber - 1) * PAGE_SIZE)
      await audit(search ? 'search_users' : 'view_users', undefined, search || undefined)
      return page(
        200,
        usersPage({
          staffEmail: viewer,
          search,
          page: pageNumber,
          pageSize: PAGE_SIZE,
          total: result.total,
          users: result.users,
          now: t
        }),
        who.cookies
      )
    }
    const userMatch = /^\/users\/([^/]+)$/.exec(path)
    if (userMatch) {
      const id = decodeURIComponent(userMatch[1])
      const found = UUID.test(id) ? await store.user(id) : null
      if (!found) {
        return page(
          404,
          adminMessagePage('User not found', 'That user does not exist.'),
          who.cookies
        )
      }
      await audit('view_user', id, typeof found.email === 'string' ? found.email : undefined)
      const shareBase = config.shareUrl || `${config.publicUrl || url.origin}/a`
      return page(200, userPage(viewer, found, t, shareBase), who.cookies)
    }
    if (path === '/resources') {
      const done = RESOURCE_FLASH[url.searchParams.get('done') ?? '']
      const problem = url.searchParams.get('error')
      const error =
        problem === 'too-big'
          ? `That file is over ${Math.round(MAX_UPLOAD_BYTES / 1048576)} MB.`
          : problem === 'missing'
            ? 'Add a title and pick a file.'
            : !resources
              ? 'Resources storage is not connected to this service yet.'
              : undefined
      const list = resources ? (await resources.catalog()).resources : []
      return page(
        200,
        resourcesPage({
          staffEmail: viewer,
          resources: list,
          publicLink: publicLink(url.origin),
          flash: done,
          error,
          maxUploadMb: Math.round(MAX_UPLOAD_BYTES / 1048576)
        }),
        who.cookies
      )
    }
    const resourceMatch = RESOURCE_PATH.exec(path)
    if (resourceMatch) {
      const found = await findResource(decodeURIComponent(resourceMatch[1]))
      const which = resourceMatch[2]
      if (!found || which === 'share' || which === 'delete') {
        return page(
          404,
          adminMessagePage('Resource not found', 'That resource does not exist.'),
          who.cookies
        )
      }
      if (which) return sendResourceFile(request, found, which, who.cookies)
      return page(200, presentPage(found), who.cookies)
    }
    if (path === '/staff') {
      return page(200, staffPage(viewer, await store.listStaff(), t), who.cookies)
    }
    if (path === '/audit') {
      return page(200, auditPage(viewer, await store.recentAudit(200), t), who.cookies)
    }
    return page(
      404,
      adminMessagePage('Page not found', 'That admin page does not exist.'),
      who.cookies
    )
  }

  async function resourcePost(request: Request, path: string): Promise<Response> {
    const who = await signedIn(request)
    if (who.kind === 'none') return redirect('/login', who.cookies)
    if (who.kind === 'denied') return page(403, noAccess(), who.cookies)
    if (who.kind === 'mfa') return redirect('/', who.cookies)
    const audit = async (action: string, targetUserId?: string, detail?: string) =>
      store.audit({
        staffUserId: who.user.id,
        staffEmail: who.staff.email,
        action,
        targetUserId,
        detail
      })
    if (path === '/resources') return addResource(request, who.staff.email, audit)
    const match = RESOURCE_PATH.exec(path)
    const action = match?.[2]
    if (!match || (action !== 'share' && action !== 'delete')) {
      return page(404, adminMessagePage('Page not found', 'That admin page does not exist.'))
    }
    return changeResource(request, decodeURIComponent(match[1]), action, audit)
  }

  async function companyPost(request: Request, url: URL, path: string): Promise<Response> {
    const who = await signedIn(request)
    if (who.kind === 'none') return redirect('/login', who.cookies)
    if (who.kind === 'denied') return page(403, noAccess(), who.cookies)
    if (who.kind === 'mfa' || !organizations) return redirect('/', who.cookies)
    return organizations.handle({
      request,
      url,
      path,
      staff: { userId: who.user.id, email: who.staff.email },
      cookies: who.cookies,
      audit: (action, detail) =>
        store.audit({ staffUserId: who.user.id, staffEmail: who.staff.email, action, detail })
    })
  }

  /** Handles the portal's pages; returns null for any other path. */
  async function handle(request: Request, url: URL, path: string): Promise<Response | null> {
    if (!isAdminPath(path) && !(organizations && isCompanyPath(path))) return null
    try {
      const watchMatch = WATCH_PATH.exec(path)
      if (watchMatch) {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          return new Response('Not allowed', { status: 405 })
        }
        return await watch(request, decodeURIComponent(watchMatch[1]), watchMatch[2])
      }
      if (request.method === 'GET' || request.method === 'HEAD') {
        return await adminPage(request, url, path)
      }
      if (request.method !== 'POST') {
        return page(405, adminMessagePage('Not allowed', 'That request is not allowed here.'))
      }
      if (!isSameOrigin(request)) {
        return page(
          403,
          adminMessagePage('Request blocked', 'Open the admin portal directly and try again.')
        )
      }
      switch (path) {
        case '/login':
          return await signIn(request, url)
        case '/verify':
          return await verifyEmail(request)
        case '/mfa':
          return await verifyMfa(request)
        case '/sign-out':
          return await signOut(request)
        default:
          if (path === '/resources' || RESOURCE_PATH.test(path)) {
            return await resourcePost(request, path)
          }
          if (isCompanyPath(path)) return await companyPost(request, url, path)
          return page(404, adminMessagePage('Page not found', 'That admin page does not exist.'))
      }
    } catch (error) {
      console.error('octotek-admin', path, error instanceof Error ? error.message : error)
      return page(
        502,
        adminMessagePage(
          'Something went wrong',
          'The admin portal could not reach its database. Try again in a moment.'
        )
      )
    }
  }

  return { handle, emailLink }
}
