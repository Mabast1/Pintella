// The organization console (/company, /join): where client organizations manage their members, invites,
// support access and audit log. Every store call carries the person's own token, so the database
// decides; these pages only hide what would be refused.
import { isSameOrigin } from '../admin'
import type { LoginConfig } from '../config'
import { randomToken, sha256Base64Url, sha256Hex } from '../crypto'
import { UpstreamError, type AuthProvider, type SupabaseSession, type SupabaseUser } from '../types'
import { INVITE_CALLS_PER_MINUTE } from './api'
import {
  COMPANY_CSP,
  ERROR_TEXT,
  ROLE_LABEL,
  auditPage,
  canActOn,
  codePage,
  companiesPage,
  invalidInvitePage,
  joinPage,
  memberPage,
  membersPage,
  messagePage,
  notFoundPage,
  overviewPage,
  restrictedPage,
  settingsPage,
  signInPage,
  type FlashView,
  type Frame,
  type Viewer
} from './company-pages'
import { groupAction } from './groups-console'
import { groupPage, groupsPage } from './groups-pages'
import { outsideAction } from './outside-console'
import {
  connectPage,
  connectUnavailablePage,
  handBackPage,
  outsidePage,
  sourcePage
} from './outside-pages'
import {
  hashInviteSecret,
  inviteLink,
  inviterName,
  isInviteSecret,
  newInviteSecret
} from './invite-links'
import {
  OrgError,
  ROLE_RANK,
  type GroupStore,
  type InviteMailer,
  type InvitePreview,
  type OrgDetail,
  type OrgErrorCode,
  type OrgInvite,
  type OrgStore,
  type OutsideStore,
  type StaffOrgStore
} from './types'
import {
  AUDIT_PAGE_DEFAULT,
  FormError,
  createRateLimiter,
  readLimitedText,
  isUuid,
  parseEmail,
  parseMemberStatus,
  parseOrgName,
  parseRole,
  parseSupportHours,
  parseSupportReason,
  requestContext
} from './validate'
import {
  clearCookie,
  connectIdOf,
  cookie,
  joinSecretOf,
  openJson,
  safeNext,
  sealJson
} from './web-session'

export type CompanyDeps = {
  config: LoginConfig
  auth: AuthProvider
  store: OrgStore
  /** Reads what an invite link is for before the visitor signs in. */
  staff?: Pick<StaffOrgStore, 'invitePreview'>
  mailer?: InviteMailer
  /** Groups; the section is not shown when missing. */
  groups?: GroupStore
  /** Outside AI apps; also needs config.mcpUrl, and nothing about them is shown without both. */
  outside?: OutsideStore
  now: () => number
}

export const COMPANY_SESSION_COOKIE = '__Host-pintella-company'
const PENDING_COOKIE = '__Host-pintella-company-pending'
const FLASH_COOKIE = '__Host-pintella-company-flash'
/** People sign in to the console again at least every 7 days. */
export const COMPANY_SESSION_MAX_MS = 7 * 24 * 60 * 60_000
const PENDING_MAX_MS = 15 * 60_000
const FLASH_MAX_MS = 2 * 60_000
/** The emailed link and the provider sign-in come back through the callback Supabase already allows. */
export const COMPANY_CALLBACK_FLAG = 'company'
/** Invite pages one address may open per minute: the link secret is the only gate there. */
export const JOIN_VIEWS_PER_MINUTE = 30
/** Sign-in emails one address may ask for per minute. */
export const SIGN_IN_EMAILS_PER_MINUTE = 10
const RATE_WINDOW_MS = 60_000
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
/** Holds the ids of a thousand departments twice, the largest form there is. */
const MAX_FORM_BYTES = 128 * 1024

type Session = { a: string; r: string; e: number; s: number }
type Pending = {
  email: string
  verifier: string
  exp: number
  next: string | null
  tries?: number
}
const MAX_CODE_TRIES = 5
type StoredFlash = {
  u: string
  exp: number
  ok?: string
  error?: string
  invite?: { email: string; secret: string; emailed: boolean; expiresAt: string; resent: boolean }
  /** What was typed into a group form that was refused, so the person does not type it again. */
  draft?: { name: string; description: string }
}
type Who = { session: Session; user: SupabaseUser; viewer: Viewer }
/** One request: cookies gathered here go on whatever response it ends with. */
type Visit = { request: Request; url: URL; cookies: string[] }

function page(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': COMPANY_CSP,
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow'
    }
  })
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
  })
}

class FormTooLarge extends Error {}

async function readForm(request: Request): Promise<URLSearchParams> {
  const text = await readLimitedText(request, MAX_FORM_BYTES)
  // Never read as an empty form: that would mean "nothing checked".
  if (text === null) throw new FormTooLarge()
  return new URLSearchParams(text)
}

function viewerOf(user: SupabaseUser): Viewer {
  const email = (user.email ?? '').trim().toLowerCase()
  const name = inviterName(user)
  return { id: user.id, email, name: name && name !== user.email ? name : null }
}

export function createCompanyConsole(deps: CompanyDeps) {
  const { config, auth, store, mailer, now } = deps
  const secret = config.codeSecret
  const outside = config.mcpUrl ? deps.outside : undefined
  const limiter = (perWindow: number) =>
    createRateLimiter({ perWindow, windowMs: RATE_WINDOW_MS, now })
  const joinLimited = limiter(JOIN_VIEWS_PER_MINUTE)
  const signInLimited = limiter(SIGN_IN_EMAILS_PER_MINUTE)
  const inviteLimited = limiter(INVITE_CALLS_PER_MINUTE)
  const verifyLimited = limiter(20)
  const addressOf = (request: Request) => requestContext(request).ip ?? 'unknown'
  const publicUrl = (visit: Visit) => config.publicUrl || visit.url.origin

  // ---- session

  const sessionCookie = (session: SupabaseSession, startedAt: number) =>
    cookie(
      COMPANY_SESSION_COOKIE,
      sealJson(
        { a: session.accessToken, r: session.refreshToken, e: session.expiresAt, s: startedAt },
        secret
      ),
      startedAt + COMPANY_SESSION_MAX_MS - now()
    )

  /** Who is signed in; refreshes a token that is about to expire. */
  async function signedIn(visit: Visit): Promise<Who | null> {
    const session = openJson<Session>(visit.request, COMPANY_SESSION_COOKIE, secret)
    const end = () => {
      visit.cookies.push(clearCookie(COMPANY_SESSION_COOKIE))
      return null
    }
    if (!session) return null
    if (
      typeof session.a !== 'string' ||
      typeof session.r !== 'string' ||
      typeof session.e !== 'number' ||
      typeof session.s !== 'number' ||
      session.s + COMPANY_SESSION_MAX_MS <= now()
    ) {
      return end()
    }
    let current = session
    if (current.e - 60_000 <= now()) {
      try {
        const fresh = await auth.refresh(current.r)
        current = { a: fresh.accessToken, r: fresh.refreshToken, e: fresh.expiresAt, s: session.s }
        visit.cookies.push(sessionCookie(fresh, session.s))
      } catch (error) {
        const gone = error instanceof UpstreamError && error.status < 500 && error.status !== 429
        if (gone) return end()
        throw error
      }
    }
    try {
      const user = await auth.getUser(current.a)
      return { session: current, user, viewer: viewerOf(user) }
    } catch (error) {
      if (error instanceof UpstreamError && (error.status === 401 || error.status === 403)) {
        return end()
      }
      throw error
    }
  }

  function toSignIn(visit: Visit, path: string): Response {
    const next = safeNext(`${path}${visit.url.search}`)
    return redirect(
      next && next !== '/company'
        ? `/company/login?next=${encodeURIComponent(next)}`
        : '/company/login'
    )
  }

  // ---- flash: one message carried across the redirect after a form

  function setFlash(visit: Visit, who: Who, flash: Omit<StoredFlash, 'u' | 'exp'>): void {
    const stored: StoredFlash = { ...flash, u: who.user.id, exp: now() + FLASH_MAX_MS }
    visit.cookies.push(cookie(FLASH_COOKIE, sealJson(stored, secret), FLASH_MAX_MS))
  }

  function takeFlash(visit: Visit, who: Who): FlashView | null {
    const stored = openJson<StoredFlash>(visit.request, FLASH_COOKIE, secret)
    if (!stored) return null
    visit.cookies.push(clearCookie(FLASH_COOKIE))
    if (stored.u !== who.user.id || !(stored.exp > now())) return null
    const invite =
      stored.invite && isInviteSecret(stored.invite.secret)
        ? {
            email: stored.invite.email,
            link: inviteLink(publicUrl(visit), stored.invite.secret),
            emailed: stored.invite.emailed,
            expiresAt: stored.invite.expiresAt,
            resent: stored.invite.resent
          }
        : undefined
    const draft =
      typeof stored.draft?.name === 'string' && typeof stored.draft.description === 'string'
        ? stored.draft
        : undefined
    return { ok: stored.ok, error: stored.error, invite, draft }
  }

  // ---- sign-in

  const callbackUrl = (visit: Visit) => {
    const back = new URL('/v1/desktop/auth/oauth-callback', publicUrl(visit))
    back.searchParams.set(COMPANY_CALLBACK_FLAG, '1')
    return back.toString()
  }

  const setPending = (visit: Visit, pending: Pending) =>
    visit.cookies.push(cookie(PENDING_COOKIE, sealJson(pending, secret), PENDING_MAX_MS))

  function livePending(visit: Visit): Pending | null {
    const pending = openJson<Pending>(visit.request, PENDING_COOKIE, secret)
    return pending && pending.exp > now() && typeof pending.verifier === 'string' ? pending : null
  }

  function startSession(visit: Visit, fresh: SupabaseSession, next: string | null): Response {
    visit.cookies.push(clearCookie(PENDING_COOKIE), sessionCookie(fresh, now()))
    return redirect(safeNext(next) ?? '/company')
  }

  /** A link that can still be accepted; null for unknown, used, revoked and expired alike. */
  async function livePreview(inviteSecret: string): Promise<InvitePreview | null> {
    if (!deps.staff) return null
    const preview = await deps.staff.invitePreview(hashInviteSecret(inviteSecret))
    return preview && preview.status === 'pending' && Date.parse(preview.expiresAt) > now()
      ? { ...preview, email: preview.email.trim().toLowerCase() }
      : null
  }

  const tooMany = () =>
    page(
      429,
      messagePage('Too many attempts', 'Wait a minute, then try again.', {
        href: '/company/login',
        label: 'Back to sign in'
      })
    )

  async function sendCode(visit: Visit): Promise<Response> {
    const form = await readForm(visit.request)
    const next = safeNext(form.get('next'))
    const inviteSecret = joinSecretOf(next)
    let email: string | null
    if (inviteSecret) {
      if (joinLimited(addressOf(visit.request))) return tooMany()
      // The address comes from the invite, never the form, so the link only ever signs in its owner.
      email = (await livePreview(inviteSecret))?.email ?? null
      if (!email) return page(404, invalidInvitePage())
    } else {
      email = parseEmail(form.get('email'))
      if (!email) {
        return page(
          400,
          signInPage({
            next,
            providers: config.oauthProviders,
            error: 'Enter a valid email address.'
          })
        )
      }
    }
    if (signInLimited(addressOf(visit.request))) return tooMany()
    const verifier = randomToken()
    try {
      await auth.sendEmailCode(email, callbackUrl(visit), sha256Base64Url(verifier))
    } catch (error) {
      const message =
        error instanceof UpstreamError && error.status === 429
          ? 'Too many codes were sent. Wait a minute and try again.'
          : 'We could not send a code right now. Try again in a moment.'
      return page(
        502,
        signInPage({
          next,
          providers: config.oauthProviders,
          error: message,
          fixedEmail: inviteSecret ? email : undefined
        })
      )
    }
    setPending(visit, { email, verifier, exp: now() + PENDING_MAX_MS, next })
    return page(200, codePage({ email, next }))
  }

  async function verifyCode(visit: Visit): Promise<Response> {
    const pending = livePending(visit)
    const tries = pending?.tries ?? 0
    if (!pending || !pending.email || tries >= MAX_CODE_TRIES) {
      visit.cookies.push(clearCookie(PENDING_COOKIE))
      return page(
        400,
        signInPage({
          providers: config.oauthProviders,
          error: 'That sign-in expired. Enter your email again.'
        })
      )
    }
    const code = ((await readForm(visit.request)).get('code') ?? '').replace(/\s+/g, '')
    const failed = () => {
      setPending(visit, { ...pending, tries: tries + 1 })
      return page(
        400,
        codePage({
          email: pending.email,
          next: pending.next,
          error: 'That code did not work. Check it and try again.'
        })
      )
    }
    if (verifyLimited(addressOf(visit.request))) return tooMany()
    if (!/^\d{6,10}$/.test(code)) return failed()
    let fresh: SupabaseSession
    try {
      fresh = await auth.verifyEmailCode(pending.email, code)
    } catch (error) {
      if (error instanceof UpstreamError && error.status >= 500) throw error
      return failed()
    }
    return startSession(visit, fresh, pending.next)
  }

  function providerStart(visit: Visit, provider: string): Response {
    if (!(config.oauthProviders as string[]).includes(provider)) {
      return page(
        404,
        messagePage('Sign-in option not available', 'Use your email address instead.', {
          href: '/company/login',
          label: 'Back to sign in'
        })
      )
    }
    const next = safeNext(visit.url.searchParams.get('next'))
    const verifier = randomToken()
    // The verifier stays in this browser's sealed cookie, so only it can finish the sign-in.
    setPending(visit, { email: '', verifier, exp: now() + PENDING_MAX_MS, next })
    return redirect(auth.oauthAuthorizeUrl(provider, callbackUrl(visit), sha256Base64Url(verifier)))
  }

  /** The emailed link, GitHub and Google all come back here with ?company=1. */
  async function callback(visit: Visit): Promise<Response> {
    const pending = livePending(visit)
    const authCode = visit.url.searchParams.get('code')
    visit.cookies.push(clearCookie(PENDING_COOKIE))
    const expired = (message: string) =>
      page(
        400,
        messagePage('Sign-in did not finish', message, {
          href: '/company/login',
          label: 'Back to sign in'
        })
      )
    if (!pending || !authCode) {
      return expired(
        'Open the link in the browser where you asked for it, or enter the code instead.'
      )
    }
    try {
      return startSession(
        visit,
        await auth.exchangeOAuthCode(authCode, pending.verifier),
        pending.next
      )
    } catch (error) {
      if (error instanceof UpstreamError && error.status >= 500) throw error
      return expired('Ask for a new code and try again.')
    }
  }

  async function signOut(visit: Visit): Promise<Response> {
    const session = openJson<Session>(visit.request, COMPANY_SESSION_COOKIE, secret)
    if (session && typeof session.a === 'string') {
      await auth.logout(session.a).catch(() => undefined)
    }
    visit.cookies.push(
      clearCookie(COMPANY_SESSION_COOKIE),
      clearCookie(PENDING_COOKIE),
      clearCookie(FLASH_COOKIE)
    )
    const next = safeNext((await readForm(visit.request)).get('next'))
    if (connectIdOf(next)) {
      return redirect(`/company/login?next=${encodeURIComponent(next as string)}`)
    }
    return redirect(joinSecretOf(next) ? (next as string) : '/company/login')
  }

  // ---- invites

  async function joinView(visit: Visit, inviteSecret: string, error?: string): Promise<Response> {
    if (joinLimited(addressOf(visit.request))) return tooMany()
    const preview = isInviteSecret(inviteSecret) ? await livePreview(inviteSecret) : null
    if (!preview) return page(404, invalidInvitePage())
    const who = await signedIn(visit)
    return page(
      error ? 400 : 200,
      joinPage({ secret: inviteSecret, preview, signedInAs: who ? who.viewer.email : null, error })
    )
  }

  async function joinAccept(visit: Visit, inviteSecret: string): Promise<Response> {
    if (joinLimited(addressOf(visit.request))) return tooMany()
    if (!isInviteSecret(inviteSecret)) return page(404, invalidInvitePage())
    const who = await signedIn(visit)
    if (!who) return redirect(`/join/${inviteSecret}`)
    try {
      const joined = await store.acceptInvite(
        who.session.a,
        hashInviteSecret(inviteSecret),
        requestContext(visit.request)
      )
      setFlash(visit, who, {
        ok: `Welcome to ${joined.name}. You joined as ${ROLE_LABEL[joined.role]}.`
      })
      return redirect(joined.slug ? `/company/${joined.slug}` : '/company')
    } catch (error) {
      if (!(error instanceof OrgError)) throw error
      if (error.code === 'invite_not_found') return page(404, invalidInvitePage())
      if (error.code === 'invite_email_mismatch') return redirect(`/join/${inviteSecret}`)
      if (error.code === 'not_signed_in') return redirect(`/join/${inviteSecret}`)
      if (error.code === 'already_member') {
        return page(
          409,
          messagePage(
            'You are already a member',
            'This account already belongs to that organization, so the invite was not needed.'
          )
        )
      }
      return joinView(visit, inviteSecret, ERROR_TEXT[error.code] ?? ERROR_TEXT.invalid_request)
    }
  }

  /** Never fails the action: the link on the confirmation panel can always be sent by hand. */
  async function emailInvite(
    who: Who,
    org: OrgDetail,
    invite: OrgInvite,
    link: string
  ): Promise<boolean> {
    if (!mailer) return false
    try {
      await mailer.sendInvite({
        to: invite.email,
        orgName: org.name,
        role: invite.role,
        invitedBy: who.user.email ?? null,
        link,
        expiresAt: Date.parse(invite.expiresAt)
      })
      return true
    } catch (error) {
      // The message only: the link holds the secret and must not reach the logs.
      console.error(
        'pintella-company invite email',
        error instanceof Error ? error.message : 'failed'
      )
      return false
    }
  }

  // ---- pages

  async function companies(visit: Visit, who: Who): Promise<Response> {
    const orgs = (await store.listMine(who.session.a)).filter(
      (org) => org.kind === 'team' && org.slug
    )
    if (orgs.length === 1) return redirect(`/company/${orgs[0].slug}`)
    return page(200, companiesPage({ viewer: who.viewer, orgs, flash: takeFlash(visit, who) }))
  }

  const notFound = (who: Who) => page(404, notFoundPage(who.viewer))

  /** Unknown and not-a-member are the same answer, so an organization's existence is never revealed. */
  async function findOrg(who: Who, slug: string): Promise<OrgDetail | null> {
    if (!SLUG.test(slug)) return null
    const org = await store.getBySlug(who.session.a, slug)
    return org && org.kind === 'team' && org.slug === slug ? org : null
  }

  async function companyPage(visit: Visit, who: Who, parts: string[]): Promise<Response> {
    const org = await findOrg(who, parts[0])
    if (!org) return notFound(who)
    const token = who.session.a
    const frame = (): Frame => ({
      viewer: who.viewer,
      org,
      flash: takeFlash(visit, who),
      now: now(),
      groups: Boolean(deps.groups),
      outside: Boolean(outside)
    })
    const admin = ROLE_RANK[org.role] >= ROLE_RANK.admin
    const [, section, item] = parts
    if (parts.length === 1) {
      return page(200, overviewPage(frame()))
    }
    if (section === 'members' && parts.length === 2) {
      return page(200, membersPage(frame(), await store.roster(token, org.id)))
    }
    if (section === 'members' && parts.length === 3) {
      const roster = admin && isUuid(item) ? await store.roster(token, org.id) : null
      const member = roster?.members.find((m) => m.userId === item)
      if (!member || !canActOn(org, who.viewer, member)) {
        return redirect(`/company/${org.slug}/members`)
      }
      return page(200, memberPage(frame(), member))
    }
    if (section === 'groups' && deps.groups && parts.length <= 3) {
      if (!admin) {
        return page(
          403,
          restrictedPage(frame(), 'groups', 'Groups', 'Only owners and admins can manage groups.')
        )
      }
      const groups = await deps.groups.list(token, org.id)
      if (parts.length === 2) return page(200, groupsPage(frame(), groups))
      const group = groups.find((g) => g.id === item)
      if (!group) return redirect(`/company/${org.slug}/groups`)
      return page(200, groupPage(frame(), group, (await store.roster(token, org.id)).members))
    }
    if (outside && org.role !== 'guest' && section === 'ai-access' && parts.length === 2) {
      const address = `${config.mcpUrl}/o/${org.slug}/mcp`
      return page(200, outsidePage(frame(), await outside.get(token, org.id), address))
    }
    if (outside && section === 'source' && parts.length === 3 && isUuid(item)) {
      const at = Number(visit.url.searchParams.get('at') ?? 0)
      try {
        const from = Number.isInteger(at) && at >= 0 && at < 100_000 ? at : 0
        return page(200, sourcePage(frame(), await outside.source(token, org.id, item, from)))
      } catch (error) {
        if (!(error instanceof OrgError)) throw error
        return error.code === 'rate_limited' ? tooMany() : notFound(who)
      }
    }
    if (section === 'settings' && parts.length === 2) {
      const grant = admin ? await store.supportAccess(token, org.id) : null
      const members = org.isPrimaryOwner ? (await store.roster(token, org.id)).members : []
      return page(200, settingsPage(frame(), { grant, members }))
    }
    if (section === 'audit' && parts.length === 2) {
      if (!admin) {
        return page(
          403,
          restrictedPage(
            frame(),
            'audit',
            'Audit log',
            'Only owners and admins can see the audit log.'
          )
        )
      }
      const beforeText = visit.url.searchParams.get('before')
      const before =
        beforeText && /^[1-9][0-9]{0,15}$/.test(beforeText) ? Number(beforeText) : undefined
      const [found, roster] = await Promise.all([
        store.audit(token, org.id, { limit: AUDIT_PAGE_DEFAULT + 1, beforeId: before }),
        store.roster(token, org.id)
      ])
      const entries = found.slice(0, AUDIT_PAGE_DEFAULT)
      return page(
        200,
        auditPage(frame(), {
          entries,
          olderBefore: found.length > AUDIT_PAGE_DEFAULT ? entries[entries.length - 1].id : null,
          paged: before !== undefined,
          members: roster.members
        })
      )
    }
    return notFound(who)
  }

  // ---- actions

  type Done = { to: string; ok?: string; invite?: StoredFlash['invite'] }

  async function companyAction(visit: Visit, who: Who, parts: string[]): Promise<Response> {
    const found = await findOrg(who, parts[0])
    if (!found) return notFound(who)
    const org: OrgDetail = found
    const token = who.session.a
    const ctx = requestContext(visit.request)
    const form = await readForm(visit.request)
    const base = `/company/${org.slug}`
    const members = `${base}/members`
    const settings = `${base}/settings`
    const [, section, item, verb] = parts
    const refuse = (code: OrgErrorCode): never => {
      throw new OrgError(code)
    }
    const sayName = (member: { name: string | null; email: string }) => member.name ?? member.email

    async function invited(
      invite: OrgInvite,
      inviteSecret: string,
      resent: boolean
    ): Promise<Done> {
      const link = inviteLink(publicUrl(visit), inviteSecret)
      return {
        to: members,
        invite: {
          email: invite.email,
          secret: inviteSecret,
          emailed: await emailInvite(who, org, invite, link),
          expiresAt: invite.expiresAt,
          resent
        }
      }
    }

    let back = members
    let run: (() => Promise<Done>) | null = null

    if (section === 'invites' && parts.length === 2) {
      run = async () => {
        const email = parseEmail(form.get('email'))
        const role = parseRole(form.get('role'))
        if (!email || !role) throw new FormError('Enter a valid email address and pick a role.')
        if (inviteLimited(who.user.id)) refuse('rate_limited')
        const fresh = newInviteSecret(now())
        const invite = await store.createInvite(
          token,
          org.id,
          { email, role, tokenHash: fresh.tokenHash, expiresAt: fresh.expiresAt },
          ctx
        )
        return invited(invite, fresh.secret, false)
      }
    } else if (section === 'invites' && parts.length === 4 && isUuid(item) && verb === 'resend') {
      run = async () => {
        if (inviteLimited(who.user.id)) refuse('rate_limited')
        const fresh = newInviteSecret(now())
        const invite = await store.resendInvite(
          token,
          org.id,
          item,
          { tokenHash: fresh.tokenHash, expiresAt: fresh.expiresAt },
          ctx
        )
        return invited(invite, fresh.secret, true)
      }
    } else if (section === 'invites' && parts.length === 4 && isUuid(item) && verb === 'revoke') {
      run = async () => {
        await store.revokeInvite(token, org.id, item, ctx)
        return { to: members, ok: 'Invite revoked. The link no longer works and its seat is free.' }
      }
    } else if (section === 'members' && parts.length === 4 && isUuid(item) && verb === 'role') {
      back = `${members}/${item}`
      run = async () => {
        const role = parseRole(form.get('role')) ?? refuse('invalid_request')
        const member = await store.setMemberRole(token, org.id, item, role, ctx)
        return { to: members, ok: `${sayName(member)} is now ${ROLE_LABEL[member.role]}.` }
      }
    } else if (section === 'members' && parts.length === 4 && isUuid(item) && verb === 'status') {
      back = `${members}/${item}`
      run = async () => {
        const status = parseMemberStatus(form.get('status')) ?? refuse('invalid_request')
        const member = await store.setMemberStatus(token, org.id, item, status, ctx)
        const done =
          status === 'removed'
            ? `${sayName(member)} was removed from ${org.name}.`
            : status === 'suspended'
              ? `${sayName(member)} is suspended and can no longer sign in to ${org.name}.`
              : `${sayName(member)} has access again.`
        return { to: members, ok: done }
      }
    } else if (section === 'rename' && parts.length === 2) {
      back = settings
      run = async () => {
        const name = parseOrgName(form.get('name'))
        if (!name) throw new FormError('Enter an organization name of up to 80 characters.')
        const renamed = await store.rename(token, org.id, name, ctx)
        return { to: settings, ok: `The organization is now called ${renamed.name}.` }
      }
    } else if (section === 'support' && parts.length === 3 && item === 'grant') {
      back = settings
      run = async () => {
        const hours = parseSupportHours(Number(form.get('hours'))) ?? refuse('invalid_request')
        const reason = parseSupportReason(form.get('reason') ?? '')
        if (reason === null) throw new FormError('Keep the reason under 500 characters.')
        await store.grantSupportAccess(token, org.id, { hours, reason }, ctx)
        return { to: settings, ok: 'OctoTEK Support access is on. It ends by itself.' }
      }
    } else if (section === 'support' && parts.length === 3 && item === 'end') {
      back = settings
      run = async () => {
        await store.revokeSupportAccess(token, org.id, ctx)
        return { to: settings, ok: 'OctoTEK Support access is off.' }
      }
    } else if (section === 'transfer' && parts.length === 2) {
      back = settings
      run = async () => {
        const userId = form.get('userId')
        if (!isUuid(userId)) throw new FormError('Choose the new primary owner.')
        if ((form.get('confirm') ?? '').trim() !== org.name) {
          throw new FormError(
            'The organization name you typed does not match. Nothing was changed.'
          )
        }
        await store.transferPrimaryOwner(token, org.id, userId, ctx)
        return { to: settings, ok: 'Primary ownership was transferred. You are still an owner.' }
      }
    } else if (section === 'leave' && parts.length === 2) {
      back = settings
      run = async () => {
        await store.leave(token, org.id, ctx)
        return { to: '/company', ok: `You left ${org.name}.` }
      }
    } else if (section === 'groups' && deps.groups) {
      const action = groupAction({ groups: deps.groups, token, org, ctx, form, parts })
      back = action?.back ?? back
      run = action?.run ?? null
    } else if (section === 'ai-access' && outside) {
      const action = outsideAction({ outside, token, org, ctx, form, parts })
      back = action?.back ?? back
      run = action?.run ?? null
    }

    if (!run) return notFound(who)
    // Clipped so the cookie stays small whatever was posted.
    const draft =
      section === 'groups' && form.has('name')
        ? {
            name: (form.get('name') ?? '').slice(0, 200),
            description: (form.get('description') ?? '').slice(0, 600)
          }
        : undefined
    try {
      const done = await run()
      setFlash(visit, who, { ok: done.ok, invite: done.invite })
      return redirect(done.to)
    } catch (error) {
      if (error instanceof FormError) {
        setFlash(visit, who, { error: error.message, draft })
        return redirect(back)
      }
      if (!(error instanceof OrgError)) throw error
      if (error.code === 'org_not_found') return notFound(who)
      if (error.code === 'not_signed_in') return redirect('/company/login')
      setFlash(visit, who, { error: ERROR_TEXT[error.code] ?? ERROR_TEXT.invalid_request, draft })
      // A person who is gone has no manage page to go back to.
      if (error.code === 'group_not_found') return redirect(`${base}/groups`)
      return redirect(error.code === 'member_not_found' && section !== 'groups' ? members : back)
    }
  }

  // ---- an outside AI app asking for a person's yes

  /** One answer for every reason a stranger could learn from, such as whether the address exists. */
  const unavailable = (who: Who, id: string) => page(404, connectUnavailablePage(who.viewer, id))

  async function connectView(visit: Visit, who: Who, id: string): Promise<Response> {
    if (!outside) return notFound(who)
    try {
      const signIn = await outside.signIn(who.session.a, id)
      return signIn.refusal === 'org_not_found'
        ? unavailable(who, id)
        : page(200, connectPage(who.viewer, signIn))
    } catch (error) {
      if (!(error instanceof OrgError)) throw error
      if (error.code === 'not_signed_in') return toSignIn(visit, `/connect/${id}`)
      return unavailable(who, id)
    }
  }

  async function connectDecide(visit: Visit, who: Who, id: string): Promise<Response> {
    if (!outside) return notFound(who)
    const form = await readForm(visit.request)
    const back = new URL(`${config.mcpUrl}/connected`)
    back.searchParams.set('request', id)
    if (form.get('decision') !== 'allow') {
      back.searchParams.set('denied', '1')
      return page(200, handBackPage(back.toString(), false))
    }
    // The person named on the page must still be the one signed in.
    if (form.get('person') !== who.user.id) return redirect(`/connect/${id}`)
    const code = randomToken()
    try {
      await outside.approve(who.session.a, id, sha256Hex(code))
    } catch (error) {
      if (!(error instanceof OrgError)) throw error
      // Anything else is a refusal the page explains.
      return error.code === 'sign_in_not_found' || error.code === 'org_not_found'
        ? unavailable(who, id)
        : redirect(`/connect/${id}`)
    }
    back.searchParams.set('code', code)
    return page(200, handBackPage(back.toString(), true))
  }

  // ---- routing

  async function get(visit: Visit, path: string): Promise<Response> {
    if (path.startsWith('/join/')) {
      return joinView(visit, path.slice('/join/'.length))
    }
    const parts = path.split('/').slice(2)
    if (parts[0] === 'login') {
      if (parts.length === 2) return providerStart(visit, parts[1])
      if (parts.length > 2)
        return page(404, messagePage('Page not found', 'That page does not exist.'))
      const next = safeNext(visit.url.searchParams.get('next'))
      return (await signedIn(visit))
        ? redirect(next ?? '/company')
        : page(200, signInPage({ next, providers: config.oauthProviders }))
    }
    const who = await signedIn(visit)
    if (!who) return toSignIn(visit, path)
    const connect = connectIdOf(path)
    if (connect) return connectView(visit, who, connect)
    if (parts.length === 0) return companies(visit, who)
    return companyPage(visit, who, parts)
  }

  async function post(visit: Visit, path: string): Promise<Response> {
    if (!isSameOrigin(visit.request)) {
      return page(
        403,
        messagePage('Request blocked', `Open this page directly and try again.`, {
          href: '/company',
          label: 'Go to your organization'
        })
      )
    }
    if (path.startsWith('/join/')) return joinAccept(visit, path.slice('/join/'.length))
    if (path === '/company/login') return sendCode(visit)
    if (path === '/company/verify') return verifyCode(visit)
    if (path === '/company/sign-out') return signOut(visit)
    const who = await signedIn(visit)
    const connect = connectIdOf(path)
    if (!who) return connect ? toSignIn(visit, path) : redirect('/company/login')
    if (connect) return connectDecide(visit, who, connect)
    const parts = path.split('/').slice(2)
    return parts.length >= 2 ? companyAction(visit, who, parts) : notFound(who)
  }

  function finish(visit: Visit, response: Response): Response {
    for (const line of visit.cookies) response.headers.append('set-cookie', line)
    return response
  }

  async function guarded(visit: Visit, work: () => Promise<Response>): Promise<Response> {
    try {
      return finish(visit, await work())
    } catch (error) {
      if (error instanceof FormTooLarge) {
        return finish(
          visit,
          page(
            413,
            messagePage('That was too much at once', 'Nothing was changed. Go back and try again.')
          )
        )
      }
      // Never the path: an invite link's secret is part of it.
      console.error('pintella-company', error instanceof Error ? error.message : 'failed')
      return finish(
        visit,
        page(
          502,
          messagePage(
            'Something went wrong',
            'We could not reach the service. Try again in a moment.'
          )
        )
      )
    }
  }

  return {
    /** Handles /company, /join and /connect; null for any other path. */
    async handle(request: Request, url: URL, rawPath: string): Promise<Response | null> {
      const path = rawPath.replace(/\/+$/, '')
      const join = /^\/join\/[^/]+$/.test(path)
      if (path !== '/company' && !path.startsWith('/company/') && !join && !connectIdOf(path)) {
        return null
      }
      const visit: Visit = { request, url, cookies: [] }
      return guarded(visit, async () => {
        if (request.method === 'GET' || request.method === 'HEAD') return get(visit, path)
        if (request.method === 'POST') return post(visit, path)
        return page(405, messagePage('Not allowed', 'That request is not allowed here.'))
      })
    },
    /** The sign-in callback, when it carries ?company=1. */
    emailLink(request: Request, url: URL): Promise<Response> {
      const visit: Visit = { request, url, cookies: [] }
      return guarded(visit, () => callback(visit))
    }
  }
}
