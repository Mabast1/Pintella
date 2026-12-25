// Organizations (organizations), seats and roles: the contract between the database functions
// (supabase/migrations/0006_octotek_organizations.sql), the JSON API, and the two web consoles.

export type { GroupMember, GroupStore, OrgGroup } from './groups-types'
export type {
  OutsideAccess,
  OutsideBlocked,
  OutsideChange,
  OutsideApp,
  OutsideConnection,
  OutsideSignIn,
  OutsideStore,
  SourceView,
  StaffOutsideRequest,
  StaffOutsideState,
  StaffOutsideStore
} from './outside-types'

export type OrgKind = 'personal' | 'team'
export type OrgRole = 'owner' | 'admin' | 'member' | 'guest'
export type OrgStatus = 'active' | 'suspended' | 'scheduled_deletion'
export type MemberStatus = 'active' | 'suspended' | 'removed'
export type InviteStatus = 'pending' | 'accepted' | 'revoked' | 'expired'
export type ActorType = 'user' | 'staff' | 'system'

/** Highest first. A person may never act on, or grant, a role above their own. */
export const ROLE_RANK: Record<OrgRole, number> = { owner: 3, admin: 2, member: 1, guest: 0 }
export const ORG_ROLES: readonly OrgRole[] = ['owner', 'admin', 'member', 'guest']

/** Support access durations an organization admin can pick, in hours (1 day, 7 days, 28 days). */
export const SUPPORT_ACCESS_HOURS: readonly number[] = [24, 168, 672]
export const INVITE_TTL_MS = 14 * 24 * 60 * 60_000

export type PlanSummary = {
  key: string
  name: string
  kind: 'individual' | 'team'
  /** Plan defaults; an organization's own overrides sit on top. */
  limits: Record<string, number>
}

export type SeatUsage = {
  limit: number
  /** Active members who are not guests. */
  members: number
  /** Unexpired pending invites for a non-guest role: they hold a seat until accepted or revoked. */
  pendingInvites: number
  used: number
  available: number
  /** Guests do not take a seat. */
  guests: number
}

export type OrgSummary = {
  id: string
  kind: OrgKind
  name: string
  /** Web address part, e.g. "acme" in /company/acme. Null for a Personal space. */
  slug: string | null
  status: OrgStatus
  planKey: string
  planName: string
  /** The caller's own place in it. */
  role: OrgRole
  isPrimaryOwner: boolean
  /** ISO time when OctoTEK Support access ends; null when it is off. */
  supportAccessUntil: string | null
}

export type OrgDetail = OrgSummary & {
  createdAt: string
  /** Present for owners and admins only. */
  seats: SeatUsage | null
  limits: Record<string, number>
}

export type OrgMember = {
  userId: string
  email: string
  name: string | null
  role: OrgRole
  isPrimaryOwner: boolean
  status: MemberStatus
  joinedAt: string
}

export type OrgInvite = {
  id: string
  email: string
  role: OrgRole
  status: InviteStatus
  invitedByEmail: string | null
  /** True when OctoTEK staff sent it. */
  invitedByStaff: boolean
  createdAt: string
  expiresAt: string
  lastSentAt: string
}

export type OrgRoster = {
  members: OrgMember[]
  /** Pending invites; empty unless the caller is an owner or admin. */
  invites: OrgInvite[]
}

export type SupportGrant = {
  id: string
  grantedByEmail: string
  reason: string | null
  startsAt: string
  expiresAt: string
  revokedAt: string | null
}

export type OrgAuditEntry = {
  id: number
  at: string
  actorType: ActorType
  actorEmail: string | null
  /** Dotted name, e.g. member.invited, member.role_changed, support_access.granted. */
  action: string
  targetType: string | null
  targetLabel: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
}

/** What an unopened invite link shows before sign-in. Never includes the token. */
export type InvitePreview = {
  orgName: string
  orgSlug: string | null
  email: string
  role: OrgRole
  status: InviteStatus
  expiresAt: string
}

/** Every refusal the database or the API can give. The API answers `{ error: <code> }`. */
export type OrgErrorCode =
  | 'not_signed_in'
  | 'org_not_found' // also: not a member (never reveals that an organization exists)
  | 'forbidden' // role too low for this action
  | 'org_suspended'
  | 'seat_limit_reached'
  | 'seats_below_usage' // staff tried to set fewer seats than are in use
  | 'already_member'
  | 'already_invited'
  | 'invite_not_found' // unknown, used, revoked or expired link
  | 'invite_email_mismatch' // signed in with a different email than the invite was sent to
  | 'member_not_found'
  | 'role_not_allowed' // granting or touching a role above your own
  | 'last_owner' // an organization always keeps at least one owner
  | 'primary_owner_protected' // transfer primary ownership first
  | 'personal_org' // Personal spaces have no members, invites or seats to manage
  | 'slug_taken'
  | 'support_access_required' // staff member actions need a live grant from the organization
  | 'group_not_found'
  | 'name_taken' // another group of the organization has that name
  | 'limit_reached' // 200 groups in an organization, 1,000 people in a group
  | 'outside_off' // outside AI apps are not switched on for the organization
  | 'outside_blocked' // an owner or admin ended this person's outside access
  | 'app_not_allowed' // the organization does not allow this kind of outside app
  | 'connection_not_found' // unknown, already ended, or someone else's
  | 'sign_in_not_found' // an app's sign-in that is unknown, used or too old
  | 'item_not_found' // a knowledge file or department the caller cannot see
  | 'invalid_request'
  | 'rate_limited'

export class OrgError extends Error {
  constructor(readonly code: OrgErrorCode) {
    super(code)
    this.name = 'OrgError'
  }
}

/** HTTP status for each refusal. */
export const ORG_ERROR_STATUS: Record<OrgErrorCode, number> = {
  not_signed_in: 401,
  org_not_found: 404,
  forbidden: 403,
  org_suspended: 403,
  seat_limit_reached: 409,
  seats_below_usage: 409,
  already_member: 409,
  already_invited: 409,
  invite_not_found: 404,
  invite_email_mismatch: 403,
  member_not_found: 404,
  role_not_allowed: 403,
  last_owner: 409,
  primary_owner_protected: 409,
  personal_org: 400,
  slug_taken: 409,
  support_access_required: 403,
  group_not_found: 404,
  name_taken: 409,
  limit_reached: 409,
  outside_off: 409,
  outside_blocked: 403,
  app_not_allowed: 403,
  connection_not_found: 404,
  sign_in_not_found: 404,
  item_not_found: 404,
  invalid_request: 400,
  rate_limited: 429
}

/** Where a request came from, written to the audit log. */
export type RequestContext = { ip?: string; userAgent?: string; requestId?: string }

/**
 * Calls made as the signed-in person: every one sends that person's own access token, so the
 * database decides what they may see or do. Throws OrgError for refusals.
 */
export interface OrgStore {
  /** Also creates the caller's Personal space on first use. Personal first, then by name. */
  listMine(accessToken: string): Promise<OrgSummary[]>
  get(accessToken: string, orgId: string): Promise<OrgDetail>
  /** Looks an organization up by its web address part; null when unknown or not a member. */
  getBySlug(accessToken: string, slug: string): Promise<OrgDetail | null>
  rename(accessToken: string, orgId: string, name: string, ctx?: RequestContext): Promise<OrgDetail>
  roster(accessToken: string, orgId: string): Promise<OrgRoster>
  /** `tokenHash` is sha256Hex of the secret in the invite link; the secret itself is never stored. */
  createInvite(
    accessToken: string,
    orgId: string,
    invite: { email: string; role: OrgRole; tokenHash: string; expiresAt: number },
    ctx?: RequestContext
  ): Promise<OrgInvite>
  /** Issues a fresh link: the old one stops working. */
  resendInvite(
    accessToken: string,
    orgId: string,
    inviteId: string,
    fresh: { tokenHash: string; expiresAt: number },
    ctx?: RequestContext
  ): Promise<OrgInvite>
  revokeInvite(
    accessToken: string,
    orgId: string,
    inviteId: string,
    ctx?: RequestContext
  ): Promise<void>
  /** The signed-in email must be the invited one. Returns the organization joined. */
  acceptInvite(accessToken: string, tokenHash: string, ctx?: RequestContext): Promise<OrgSummary>
  setMemberRole(
    accessToken: string,
    orgId: string,
    userId: string,
    role: OrgRole,
    ctx?: RequestContext
  ): Promise<OrgMember>
  /** 'removed' ends access at once and frees the seat; 'suspended' keeps the place but blocks access. */
  setMemberStatus(
    accessToken: string,
    orgId: string,
    userId: string,
    status: MemberStatus,
    ctx?: RequestContext
  ): Promise<OrgMember>
  leave(accessToken: string, orgId: string, ctx?: RequestContext): Promise<void>
  /** Primary owner only. The previous primary owner stays an owner. */
  transferPrimaryOwner(
    accessToken: string,
    orgId: string,
    toUserId: string,
    ctx?: RequestContext
  ): Promise<void>
  /** Current grant, or null when support access is off. Owners and admins. */
  supportAccess(accessToken: string, orgId: string): Promise<SupportGrant | null>
  grantSupportAccess(
    accessToken: string,
    orgId: string,
    grant: { hours: number; reason: string },
    ctx?: RequestContext
  ): Promise<SupportGrant>
  revokeSupportAccess(accessToken: string, orgId: string, ctx?: RequestContext): Promise<void>
  /** Newest first. `beforeId` pages backwards. Owners and admins. */
  audit(
    accessToken: string,
    orgId: string,
    page: { limit: number; beforeId?: number }
  ): Promise<OrgAuditEntry[]>
}

export type StaffActor = { userId: string; email: string }

export type StaffOrgRow = {
  id: string
  name: string
  slug: string
  status: OrgStatus
  planKey: string
  planName: string
  seatLimit: number
  seatsUsed: number
  members: number
  primaryOwnerEmail: string | null
  /** Email of a pending owner invite, when nobody has accepted yet. */
  pendingOwnerEmail: string | null
  supportAccessUntil: string | null
  createdAt: string
}

export type StaffOrgDetail = StaffOrgRow & {
  seats: SeatUsage
  billingEmail: string | null
  /** Staff-only note (who the contact is, invoice reference). Never shown to the organization. */
  notes: string | null
  limits: Record<string, number>
  roster: OrgRoster
  supportGrant: SupportGrant | null
  recentAudit: OrgAuditEntry[]
}

/**
 * Calls made by the staff console with the service's secret key. Each one names the staff member,
 * and is written to both the platform log and the organization's own audit log.
 */
export interface StaffOrgStore {
  plans(): Promise<PlanSummary[]>
  list(
    search: string,
    limit: number,
    offset: number
  ): Promise<{ total: number; orgs: StaffOrgRow[] }>
  get(orgId: string): Promise<StaffOrgDetail | null>
  /** Creates a Team organization and its first owner invite in one step. */
  create(
    staff: StaffActor,
    org: {
      name: string
      slug: string
      planKey: string
      seatLimit: number
      ownerEmail: string
      billingEmail?: string
      notes?: string
      tokenHash: string
      expiresAt: number
    }
  ): Promise<StaffOrgDetail>
  /** Refuses a seat limit below current use (seats_below_usage). */
  update(
    staff: StaffActor,
    orgId: string,
    changes: {
      name?: string
      planKey?: string
      seatLimit?: number
      billingEmail?: string | null
      notes?: string | null
    }
  ): Promise<StaffOrgDetail>
  setStatus(staff: StaffActor, orgId: string, status: OrgStatus): Promise<StaffOrgDetail>
  /** A fresh owner invite, for a new organization or one whose owner invite expired. */
  inviteOwner(
    staff: StaffActor,
    orgId: string,
    invite: { email: string; tokenHash: string; expiresAt: number }
  ): Promise<OrgInvite>
  /** The next three work only while the organization has support access switched on. */
  inviteMember(
    staff: StaffActor,
    orgId: string,
    invite: { email: string; role: OrgRole; tokenHash: string; expiresAt: number }
  ): Promise<OrgInvite>
  setMemberRole(staff: StaffActor, orgId: string, userId: string, role: OrgRole): Promise<OrgMember>
  setMemberStatus(
    staff: StaffActor,
    orgId: string,
    userId: string,
    status: MemberStatus
  ): Promise<OrgMember>
  /** For the join page, before the visitor signs in. Null for an unknown link. */
  invitePreview(tokenHash: string): Promise<InvitePreview | null>
}

/** Sends the invite email. When none is configured the consoles show the link to copy instead. */
export interface InviteMailer {
  sendInvite(message: {
    to: string
    orgName: string
    role: OrgRole
    invitedBy: string | null
    link: string
    expiresAt: number
  }): Promise<void>
}
