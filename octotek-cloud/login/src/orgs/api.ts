import type { SupabaseUser } from '../types'
import { groupRoutes } from './groups-api'
import { hashInviteSecret, inviteLink, isInviteSecret, newInviteSecret } from './invite-links'
import {
  ORG_ERROR_STATUS,
  OrgError,
  type GroupStore,
  type InviteMailer,
  type OrgErrorCode,
  type OrgInvite,
  type OrgStore,
  type RequestContext,
  type StaffOrgStore
} from './types'
import {
  createRateLimiter,
  readLimitedText,
  isUuid,
  parseAuditPage,
  parseEmail,
  parseMemberStatus,
  parseOrgName,
  parseRole,
  parseSupportHours,
  parseSupportReason,
  requestContext
} from './validate'

export const ORGS_FLAG = 'octotek.orgs'
/** Invites one person may create or resend per minute; each one can send an email. */
export const INVITE_CALLS_PER_MINUTE = 30
const INVITE_RATE_WINDOW_MS = 60_000
const MAX_BODY_BYTES = 16 * 1024

export type OrgApiDeps = {
  store: OrgStore
  mailer?: InviteMailer
  /** Groups (/v1/orgs/:org/groups); those routes answer 404 when missing. */
  groups?: GroupStore
  /** Not used by the JSON routes; the join page reads the preview through it. */
  staff?: Pick<StaffOrgStore, 'invitePreview'>
  /** Throws for a missing or dead token; the caller turns that into 401. */
  requireUser(request: Request): Promise<{ token: string; user: SupabaseUser }>
  publicUrl(request: Request): string
  now(): number
}

export type OrgApi = {
  /** Null when the path is not an organizations route. */
  handle(request: Request, path: string): Promise<Response | null>
}

type Call = {
  request: Request
  token: string
  user: SupabaseUser
  ctx: RequestContext
  ids: string[]
}

type Methods = Partial<Record<string, (call: Call) => Promise<Response>>>

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  })
}

function refuse(code: OrgErrorCode): never {
  throw new OrgError(code)
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await readLimitedText(request, MAX_BODY_BYTES)
  if (text === null) {
    refuse('invalid_request')
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    refuse('invalid_request')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    refuse('invalid_request')
  }
  return value as Record<string, unknown>
}

export function createOrgApi(deps: OrgApiDeps): OrgApi {
  const { store, mailer } = deps
  const inviteLimited = createRateLimiter({
    perWindow: INVITE_CALLS_PER_MINUTE,
    windowMs: INVITE_RATE_WINDOW_MS,
    now: deps.now
  })

  /** Never fails the request: the link in the answer can always be sent by hand. */
  async function emailInvite(call: Call, invite: OrgInvite, link: string): Promise<boolean> {
    if (!mailer) {
      return false
    }
    try {
      const org = await store.get(call.token, call.ids[0])
      await mailer.sendInvite({
        to: invite.email,
        orgName: org.name,
        role: invite.role,
        invitedBy: call.user.email ?? null,
        link,
        expiresAt: Date.parse(invite.expiresAt)
      })
      return true
    } catch (error) {
      // The message only: the link holds the secret and must not reach the logs.
      console.error('octotek-login invite email', error instanceof Error ? error.message : 'failed')
      return false
    }
  }

  function limitInvites(call: Call): void {
    if (inviteLimited(call.user.id)) {
      refuse('rate_limited')
    }
  }

  async function invited(call: Call, invite: OrgInvite, secret: string, status: number) {
    const link = inviteLink(deps.publicUrl(call.request), secret)
    return json(status, { invite, link, emailed: await emailInvite(call, invite, link) })
  }

  const collection: Methods = {
    GET: async ({ token }) => json(200, { organizations: await store.listMine(token) })
  }

  const org: Methods = {
    GET: async ({ token, ids }) => json(200, await store.get(token, ids[0])),
    PATCH: async ({ request, token, ids, ctx }) => {
      const name = parseOrgName((await readBody(request)).name) ?? refuse('invalid_request')
      return json(200, await store.rename(token, ids[0], name, ctx))
    }
  }

  const members: Methods = {
    GET: async ({ token, ids }) => json(200, await store.roster(token, ids[0]))
  }

  const member: Methods = {
    PATCH: async ({ request, token, ids, ctx }) => {
      const body = await readBody(request)
      const hasRole = body.role !== undefined
      if (hasRole === (body.status !== undefined)) {
        refuse('invalid_request')
      }
      if (hasRole) {
        const role = parseRole(body.role) ?? refuse('invalid_request')
        return json(200, await store.setMemberRole(token, ids[0], ids[1], role, ctx))
      }
      const status = parseMemberStatus(body.status) ?? refuse('invalid_request')
      return json(200, await store.setMemberStatus(token, ids[0], ids[1], status, ctx))
    },
    DELETE: async ({ token, ids, ctx }) =>
      json(200, await store.setMemberStatus(token, ids[0], ids[1], 'removed', ctx))
  }

  const invites: Methods = {
    POST: async (call) => {
      const body = await readBody(call.request)
      const email = parseEmail(body.email) ?? refuse('invalid_request')
      const role = parseRole(body.role) ?? refuse('invalid_request')
      limitInvites(call)
      const fresh = newInviteSecret(deps.now())
      const invite = await store.createInvite(
        call.token,
        call.ids[0],
        { email, role, tokenHash: fresh.tokenHash, expiresAt: fresh.expiresAt },
        call.ctx
      )
      return invited(call, invite, fresh.secret, 201)
    }
  }

  const invite: Methods = {
    DELETE: async ({ token, ids, ctx }) => {
      await store.revokeInvite(token, ids[0], ids[1], ctx)
      return json(200, { ok: true })
    }
  }

  const inviteResend: Methods = {
    POST: async (call) => {
      limitInvites(call)
      const fresh = newInviteSecret(deps.now())
      const resent = await store.resendInvite(
        call.token,
        call.ids[0],
        call.ids[1],
        { tokenHash: fresh.tokenHash, expiresAt: fresh.expiresAt },
        call.ctx
      )
      return invited(call, resent, fresh.secret, 200)
    }
  }

  const accept: Methods = {
    POST: async ({ request, token, ctx }) => {
      const secret = (await readBody(request)).token
      if (!isInviteSecret(secret)) {
        refuse('invalid_request')
      }
      const organization = await store.acceptInvite(token, hashInviteSecret(secret), ctx)
      return json(200, { organization })
    }
  }

  const leave: Methods = {
    POST: async ({ token, ids, ctx }) => {
      await store.leave(token, ids[0], ctx)
      return json(200, { ok: true })
    }
  }

  const transfer: Methods = {
    POST: async ({ request, token, ids, ctx }) => {
      const userId = (await readBody(request)).userId
      if (!isUuid(userId)) {
        refuse('invalid_request')
      }
      await store.transferPrimaryOwner(token, ids[0], userId, ctx)
      return json(200, { ok: true })
    }
  }

  const supportAccess: Methods = {
    GET: async ({ token, ids }) => json(200, { grant: await store.supportAccess(token, ids[0]) }),
    POST: async ({ request, token, ids, ctx }) => {
      const body = await readBody(request)
      const hours = parseSupportHours(body.hours) ?? refuse('invalid_request')
      const reason = parseSupportReason(body.reason) ?? refuse('invalid_request')
      return json(200, {
        grant: await store.grantSupportAccess(token, ids[0], { hours, reason }, ctx)
      })
    },
    DELETE: async ({ token, ids, ctx }) => {
      await store.revokeSupportAccess(token, ids[0], ctx)
      return json(200, { ok: true })
    }
  }

  const audit: Methods = {
    GET: async ({ request, token, ids }) => {
      const page = parseAuditPage(new URL(request.url).searchParams) ?? refuse('invalid_request')
      return json(200, { entries: await store.audit(token, ids[0], page) })
    }
  }

  const ORG_ACTIONS: Record<string, Methods> = {
    members,
    invites,
    leave,
    transfer,
    'support-access': supportAccess,
    audit
  }

  const groups = deps.groups ? groupRoutes(deps.groups, { json, readBody }) : null

  function match(path: string): { methods: Methods; ids: string[] } | null {
    if (path === '/v1/invites/accept') {
      return { methods: accept, ids: [] }
    }
    const parts = path.split('/').slice(1)
    if (parts[0] !== 'v1' || parts[1] !== 'orgs' || parts.some((part) => part === '')) {
      return null
    }
    const [, , orgId, action, itemId, verb] = parts
    if (parts.length === 2) {
      return { methods: collection, ids: [] }
    }
    if (parts.length === 3) {
      return { methods: org, ids: [orgId] }
    }
    const group = parts.length >= 4 && groups ? groups(orgId, parts.slice(3)) : null
    if (group) {
      return group
    }
    if (parts.length === 4 && Object.hasOwn(ORG_ACTIONS, action)) {
      return { methods: ORG_ACTIONS[action], ids: [orgId] }
    }
    if (parts.length === 5 && action === 'members') {
      return { methods: member, ids: [orgId, itemId] }
    }
    if (parts.length === 5 && action === 'invites') {
      return { methods: invite, ids: [orgId, itemId] }
    }
    if (parts.length === 6 && action === 'invites' && verb === 'resend') {
      return { methods: inviteResend, ids: [orgId, itemId] }
    }
    return null
  }

  return {
    async handle(request, path) {
      const matched = match(path)
      if (!matched) {
        return null
      }
      const run = matched.methods[request.method]
      if (!run) {
        const refused = json(405, { error: 'method_not_allowed' })
        refused.headers.set('allow', Object.keys(matched.methods).join(', '))
        return refused
      }
      const { token, user } = await deps.requireUser(request)
      try {
        if (!matched.ids.every(isUuid)) {
          refuse('invalid_request')
        }
        return await run({ request, token, user, ctx: requestContext(request), ids: matched.ids })
      } catch (error) {
        if (!(error instanceof OrgError)) {
          throw error
        }
        const refused = json(ORG_ERROR_STATUS[error.code] ?? 400, { error: error.code })
        if (error.code === 'rate_limited') {
          refused.headers.set('retry-after', String(INVITE_RATE_WINDOW_MS / 1000))
        }
        return refused
      }
    }
  }
}
