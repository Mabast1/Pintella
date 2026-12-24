import type { LoginConfig } from '../config'
import { isLegacyJwtKey } from '../supabase'
import { UpstreamError } from '../types'
import {
  ORG_ERROR_STATUS,
  OrgError,
  type InvitePreview,
  type OrgAuditEntry,
  type OrgDetail,
  type OrgErrorCode,
  type OrgInvite,
  type OrgMember,
  type OrgRoster,
  type OrgStore,
  type OrgSummary,
  type PlanSummary,
  type RequestContext,
  type StaffActor,
  type StaffOrgDetail,
  type StaffOrgRow,
  type StaffOrgStore,
  type SupportGrant
} from './types'

type Fetch = typeof fetch
type Args = Record<string, unknown>

const TIMEOUT_MS = 15_000

function isOrgErrorCode(value: unknown): value is OrgErrorCode {
  return typeof value === 'string' && Object.hasOwn(ORG_ERROR_STATUS, value)
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// The shared call() keeps only `code`; the database puts the refusal in `message`.
export async function callRpc(
  fetchImpl: Fetch,
  url: string,
  headers: Record<string, string>,
  args: Args,
  asPerson: boolean
): Promise<unknown> {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  const text = await response.text()
  const body: unknown = text ? safeJson(text) : null
  if (response.ok) {
    return body
  }
  const record = (body ?? {}) as Record<string, unknown>
  const code = typeof record.code === 'string' ? record.code : undefined
  if (code === 'P0001' && isOrgErrorCode(record.message)) {
    throw new OrgError(record.message)
  }
  // PGRST3xx is PostgREST rejecting the token itself (expired, malformed, wrong signature).
  if (
    asPerson &&
    (response.status === 401 || (response.status === 403 && code?.startsWith('PGRST3')))
  ) {
    throw new OrgError('not_signed_in')
  }
  throw new UpstreamError(response.status, code)
}

const iso = (epochMs: number): string => new Date(epochMs).toISOString()
const context = (ctx?: RequestContext): RequestContext | null => ctx ?? null

/** Calls made with the person's own access token, so the database decides what they may do. */
export function createSupabaseOrgStore(config: LoginConfig, fetchImpl: Fetch = fetch): OrgStore {
  const rpc = <T>(accessToken: string, name: string, args: Args = {}): Promise<T> =>
    callRpc(
      fetchImpl,
      `${config.supabaseUrl}/rest/v1/rpc/${name}`,
      {
        apikey: config.supabaseAnonKey,
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json'
      },
      args,
      true
    ) as Promise<T>

  return {
    async listMine(accessToken) {
      return (await rpc<OrgSummary[] | null>(accessToken, 'octotek_my_orgs')) ?? []
    },
    get: (accessToken, orgId) => rpc<OrgDetail>(accessToken, 'octotek_org_get', { p_org: orgId }),
    getBySlug: (accessToken, slug) =>
      rpc<OrgDetail | null>(accessToken, 'octotek_org_get_by_slug', { p_slug: slug }),
    rename: (accessToken, orgId, name, ctx) =>
      rpc<OrgDetail>(accessToken, 'octotek_org_rename', {
        p_org: orgId,
        p_name: name,
        p_context: context(ctx)
      }),
    roster: (accessToken, orgId) =>
      rpc<OrgRoster>(accessToken, 'octotek_org_roster', { p_org: orgId }),
    createInvite: (accessToken, orgId, invite, ctx) =>
      rpc<OrgInvite>(accessToken, 'octotek_org_invite_create', {
        p_org: orgId,
        p_email: invite.email,
        p_role: invite.role,
        p_token_hash: invite.tokenHash,
        p_expires_at: iso(invite.expiresAt),
        p_context: context(ctx)
      }),
    resendInvite: (accessToken, orgId, inviteId, fresh, ctx) =>
      rpc<OrgInvite>(accessToken, 'octotek_org_invite_resend', {
        p_org: orgId,
        p_invite: inviteId,
        p_token_hash: fresh.tokenHash,
        p_expires_at: iso(fresh.expiresAt),
        p_context: context(ctx)
      }),
    async revokeInvite(accessToken, orgId, inviteId, ctx) {
      await rpc(accessToken, 'octotek_org_invite_revoke', {
        p_org: orgId,
        p_invite: inviteId,
        p_context: context(ctx)
      })
    },
    acceptInvite: (accessToken, tokenHash, ctx) =>
      rpc<OrgSummary>(accessToken, 'octotek_org_invite_accept', {
        p_token_hash: tokenHash,
        p_context: context(ctx)
      }),
    setMemberRole: (accessToken, orgId, userId, role, ctx) =>
      rpc<OrgMember>(accessToken, 'octotek_org_member_set_role', {
        p_org: orgId,
        p_user: userId,
        p_role: role,
        p_context: context(ctx)
      }),
    setMemberStatus: (accessToken, orgId, userId, status, ctx) =>
      rpc<OrgMember>(accessToken, 'octotek_org_member_set_status', {
        p_org: orgId,
        p_user: userId,
        p_status: status,
        p_context: context(ctx)
      }),
    async leave(accessToken, orgId, ctx) {
      await rpc(accessToken, 'octotek_org_leave', { p_org: orgId, p_context: context(ctx) })
    },
    async transferPrimaryOwner(accessToken, orgId, toUserId, ctx) {
      await rpc(accessToken, 'octotek_org_transfer_primary', {
        p_org: orgId,
        p_user: toUserId,
        p_context: context(ctx)
      })
    },
    supportAccess: (accessToken, orgId) =>
      rpc<SupportGrant | null>(accessToken, 'octotek_org_support_get', { p_org: orgId }),
    grantSupportAccess: (accessToken, orgId, grant, ctx) =>
      rpc<SupportGrant>(accessToken, 'octotek_org_support_grant', {
        p_org: orgId,
        p_hours: grant.hours,
        p_reason: grant.reason,
        p_context: context(ctx)
      }),
    async revokeSupportAccess(accessToken, orgId, ctx) {
      await rpc(accessToken, 'octotek_org_support_revoke', {
        p_org: orgId,
        p_context: context(ctx)
      })
    },
    async audit(accessToken, orgId, page) {
      return (
        (await rpc<OrgAuditEntry[] | null>(accessToken, 'octotek_org_audit_list', {
          p_org: orgId,
          p_limit: page.limit,
          p_before_id: page.beforeId ?? null
        })) ?? []
      )
    }
  }
}

/** Calls made by the staff console with the secret key; each change names the staff member. */
export function createSupabaseStaffOrgStore(
  config: LoginConfig,
  fetchImpl: Fetch = fetch
): StaffOrgStore {
  const headers: Record<string, string> = {
    apikey: config.supabaseServiceRoleKey,
    // New sb_secret_ keys are not JWTs and go in apikey only; legacy service_role keys need both.
    ...(isLegacyJwtKey(config.supabaseServiceRoleKey)
      ? { authorization: `Bearer ${config.supabaseServiceRoleKey}` }
      : {}),
    'content-type': 'application/json'
  }
  const rpc = <T>(name: string, args: Args = {}): Promise<T> =>
    callRpc(
      fetchImpl,
      `${config.supabaseUrl}/rest/v1/rpc/${name}`,
      headers,
      args,
      false
    ) as Promise<T>
  const by = (staff: StaffActor) => ({ p_staff_user: staff.userId, p_staff_email: staff.email })

  return {
    async plans() {
      return (await rpc<PlanSummary[] | null>('octotek_staff_plans')) ?? []
    },
    async list(search, limit, offset) {
      const body = await rpc<{ total?: number; orgs?: StaffOrgRow[] } | null>(
        'octotek_staff_orgs',
        {
          p_search: search || null,
          p_limit: limit,
          p_offset: offset
        }
      )
      return { total: body?.total ?? 0, orgs: body?.orgs ?? [] }
    },
    get: (orgId) => rpc<StaffOrgDetail | null>('octotek_staff_org', { p_org: orgId }),
    create: (staff, org) =>
      rpc<StaffOrgDetail>('octotek_staff_org_create', {
        ...by(staff),
        p_name: org.name,
        p_slug: org.slug,
        p_plan_key: org.planKey,
        p_seat_limit: org.seatLimit,
        p_owner_email: org.ownerEmail,
        p_billing_email: org.billingEmail ?? null,
        p_notes: org.notes ?? null,
        p_token_hash: org.tokenHash,
        p_expires_at: iso(org.expiresAt)
      }),
    update(staff, orgId, changes) {
      // Only keys that are present reach the database: absent leaves a value alone, null clears it.
      const sent: Args = {}
      for (const key of ['name', 'planKey', 'seatLimit', 'billingEmail', 'notes'] as const) {
        if (changes[key] !== undefined) {
          sent[key] = changes[key]
        }
      }
      return rpc<StaffOrgDetail>('octotek_staff_org_update', {
        ...by(staff),
        p_org: orgId,
        p_changes: sent
      })
    },
    setStatus: (staff, orgId, status) =>
      rpc<StaffOrgDetail>('octotek_staff_org_set_status', {
        ...by(staff),
        p_org: orgId,
        p_status: status
      }),
    inviteOwner: (staff, orgId, invite) =>
      rpc<OrgInvite>('octotek_staff_org_invite_owner', {
        ...by(staff),
        p_org: orgId,
        p_email: invite.email,
        p_token_hash: invite.tokenHash,
        p_expires_at: iso(invite.expiresAt)
      }),
    inviteMember: (staff, orgId, invite) =>
      rpc<OrgInvite>('octotek_staff_org_invite_member', {
        ...by(staff),
        p_org: orgId,
        p_email: invite.email,
        p_role: invite.role,
        p_token_hash: invite.tokenHash,
        p_expires_at: iso(invite.expiresAt)
      }),
    setMemberRole: (staff, orgId, userId, role) =>
      rpc<OrgMember>('octotek_staff_org_member_set_role', {
        ...by(staff),
        p_org: orgId,
        p_user: userId,
        p_role: role
      }),
    setMemberStatus: (staff, orgId, userId, status) =>
      rpc<OrgMember>('octotek_staff_org_member_set_status', {
        ...by(staff),
        p_org: orgId,
        p_user: userId,
        p_status: status
      }),
    invitePreview: (tokenHash) =>
      rpc<InvitePreview | null>('octotek_staff_invite_preview', { p_token_hash: tokenHash })
  }
}
