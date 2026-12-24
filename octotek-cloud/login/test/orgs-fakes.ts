import { randomUUID } from 'node:crypto'
import { randomToken, sha256Hex } from '../src/crypto'
import {
  INVITE_TTL_MS,
  OrgError,
  ROLE_RANK,
  SUPPORT_ACCESS_HOURS,
  type ActorType,
  type InvitePreview,
  type InviteStatus,
  type MemberStatus,
  type OrgAuditEntry,
  type OrgDetail,
  type OrgErrorCode,
  type OrgInvite,
  type OrgKind,
  type OrgMember,
  type OrgRole,
  type OrgRoster,
  type OrgStatus,
  type OrgStore,
  type OrgSummary,
  type PlanSummary,
  type RequestContext,
  type SeatUsage,
  type StaffActor,
  type StaffOrgDetail,
  type StaffOrgRow,
  type StaffOrgStore,
  type SupportGrant
} from '../src/orgs/types'
import { UpstreamError, type SupabaseUser } from '../src/types'

export type FakeUser = {
  id: string
  email: string
  name: string | null
  /** Absent means confirmed. An unconfirmed address cannot accept an invite. */
  emailConfirmed?: boolean
}

export type FakeOrg = {
  id: string
  kind: OrgKind
  name: string
  slug: string | null
  status: OrgStatus
  planKey: string
  seatLimit: number
  billingEmail: string | null
  notes: string | null
  createdAt: number
}

export type FakeMember = {
  orgId: string
  userId: string
  role: OrgRole
  isPrimaryOwner: boolean
  status: MemberStatus
  provisionedBy: 'invite' | 'staff' | 'system'
  joinedAt: number
}

export type FakeInvite = {
  id: string
  orgId: string
  email: string
  role: OrgRole
  makePrimaryOwner: boolean
  /** sha256 of the link secret; the secret itself is never kept. */
  tokenHash: string
  status: InviteStatus
  invitedBy: string | null
  invitedByEmail: string | null
  invitedByStaff: boolean
  createdAt: number
  expiresAt: number
  lastSentAt: number
  sendCount: number
  acceptedBy: string | null
  /** UTC day of the last resend and how many happened on it: resends are capped per day. */
  resendDay?: string
  resendDayCount?: number
}

export type FakeGrant = {
  id: string
  orgId: string
  grantedByEmail: string
  reason: string | null
  startsAt: number
  expiresAt: number
  revokedAt: number | null
}

export type FakeAudit = {
  id: number
  orgId: string
  at: number
  actorType: ActorType
  actorId: string | null
  actorEmail: string | null
  action: string
  targetType: string | null
  targetId: string | null
  targetLabel: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  context: RequestContext | null
}

export type OrgFakeState = {
  users: Map<string, FakeUser>
  tokens: Map<string, string>
  orgs: Map<string, FakeOrg>
  members: FakeMember[]
  invites: FakeInvite[]
  grants: FakeGrant[]
  audit: FakeAudit[]
}

type Actor = {
  type: ActorType
  id: string
  email: string
  role: OrgRole
  rank: number
  isPrimary: boolean
  ctx?: RequestContext
}

// The seeded rows of octotek_plans. Seats on the team plan come from the organization.
const PLANS: PlanSummary[] = [
  {
    key: 'individual',
    name: 'Individual',
    kind: 'individual',
    limits: { seats: 1, storage_bytes: 1073741824, documents: 500 }
  },
  {
    key: 'team',
    name: 'Team',
    kind: 'team',
    limits: { storage_bytes: 107374182400, documents: 50000 }
  }
]

export const STAFF: StaffActor = {
  userId: '99999999-9999-4999-8999-999999999999',
  email: 'staff@octotek.test'
}

// The limits of supabase/migrations/0006_octotek_organizations.sql, kept in step by the parity test.
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const INVITE_MAX_TTL_MS = 15 * DAY_MS
const CHANGES_PER_HOUR = 2000
const INVITES_PER_ADDRESS_PER_DAY = 5
const RESENDS_PER_INVITE_PER_DAY = 3
const GRANTS_PER_DAY = 10
const SEAT_LIMIT_MAX = 100_000
const NOTES_MAX = 2000
const REASON_MAX = 500
const AUDIT_PAGE_DEFAULT = 50
const AUDIT_PAGE_MAX = 200
const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'app',
  'join',
  'login',
  'company',
  'octotek',
  'pintella',
  'support',
  'www',
  'staff',
  'personal',
  'settings',
  'new',
  'static',
  'assets'
])

const HIDDEN_TEXT =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/
const EMAIL_SHAPE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/
const TOKEN_HASH = /^[0-9a-f]{64}$/
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/

function refuse(code: OrgErrorCode): never {
  throw new OrgError(code)
}

function cleanEmail(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 320) return null
  const email = value.trim().toLowerCase()
  return email.length <= 254 && EMAIL_SHAPE.test(email) && !HIDDEN_TEXT.test(email) ? email : null
}

function cleanName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 400) return null
  const name = value.trim().replace(/\s+/g, ' ')
  return name.length >= 1 && name.length <= 80 && !HIDDEN_TEXT.test(name) ? name : null
}

const isRole = (value: unknown): value is OrgRole =>
  typeof value === 'string' && Object.hasOwn(ROLE_RANK, value)

/** In-memory OrgStore and StaffOrgStore over one state, with the rules of the database functions. */
export function createOrgFakes(options: { now?: () => number } = {}) {
  let clock = 1_800_000_000_000
  const now = options.now ?? (() => clock)
  const state: OrgFakeState = {
    users: new Map(),
    tokens: new Map(),
    orgs: new Map(),
    members: [],
    invites: [],
    grants: [],
    audit: []
  }
  let auditId = 0
  const iso = (at: number) => new Date(at).toISOString()
  const utcDay = (at: number) => iso(at).slice(0, 10)

  /** One call is one database transaction: a refusal leaves nothing behind. */
  async function atomic<T>(work: () => Promise<T>): Promise<T> {
    const orgs = [...state.orgs].map(([id, row]) => ({ id, row, copy: { ...row } }))
    const members = state.members.map((row) => ({ row, copy: { ...row } }))
    const invites = state.invites.map((row) => ({ row, copy: { ...row } }))
    const grants = state.grants.map((row) => ({ row, copy: { ...row } }))
    const auditLength = state.audit.length
    const lastAuditId = auditId
    try {
      return await work()
    } catch (error) {
      state.orgs.clear()
      for (const { id, row, copy } of orgs) state.orgs.set(id, Object.assign(row, copy))
      state.members.splice(0, Infinity, ...members.map(({ row, copy }) => Object.assign(row, copy)))
      state.invites.splice(0, Infinity, ...invites.map(({ row, copy }) => Object.assign(row, copy)))
      state.grants.splice(0, Infinity, ...grants.map(({ row, copy }) => Object.assign(row, copy)))
      state.audit.length = auditLength
      auditId = lastAuditId
      throw error
    }
  }

  function transactional<T extends object>(api: T): T {
    const wrapped: Record<string, unknown> = {}
    for (const [name, method] of Object.entries(api)) {
      wrapped[name] = (...args: unknown[]) =>
        atomic(() => (method as (...a: unknown[]) => Promise<unknown>)(...args))
    }
    return wrapped as T
  }

  // ---- lookups

  function userOf(token: string): FakeUser {
    const user = state.users.get(state.tokens.get(token) ?? '')
    return user ?? refuse('not_signed_in')
  }

  const memberRow = (orgId: string, userId: string) =>
    state.members.find((m) => m.orgId === orgId && m.userId === userId)

  const emailOf = (userId: string) => state.users.get(userId)?.email ?? ''

  const planOf = (org: FakeOrg) => PLANS.find((plan) => plan.key === org.planKey) ?? PLANS[1]

  const isLive = (grant: FakeGrant, at: number) =>
    grant.revokedAt === null && grant.startsAt <= at && grant.expiresAt > at

  function liveGrant(orgId: string): FakeGrant | null {
    const at = now()
    const live = state.grants.filter((g) => g.orgId === orgId && isLive(g, at))
    return live.sort((a, b) => b.expiresAt - a.expiresAt)[0] ?? null
  }

  function expireStale(): void {
    const at = now()
    for (const invite of state.invites) {
      if (invite.status === 'pending' && invite.expiresAt <= at) {
        invite.status = 'expired'
      }
    }
  }

  function pendingInvites(orgId: string): FakeInvite[] {
    expireStale()
    return state.invites.filter((i) => i.orgId === orgId && i.status === 'pending')
  }

  function seatUsage(org: FakeOrg): SeatUsage {
    const active = state.members.filter((m) => m.orgId === org.id && m.status === 'active')
    const members = active.filter((m) => m.role !== 'guest').length
    const pending = pendingInvites(org.id).filter((i) => i.role !== 'guest').length
    const used = members + pending
    return {
      limit: org.seatLimit,
      members,
      pendingInvites: pending,
      used,
      available: Math.max(0, org.seatLimit - used),
      guests: active.length - members
    }
  }

  function needSeat(org: FakeOrg): void {
    if (seatUsage(org).used >= org.seatLimit) {
      refuse('seat_limit_reached')
    }
  }

  /** Guests take no seat; guests plus pending guest invites stay under max(10, 2 x seats). */
  function needGuestPlace(org: FakeOrg): void {
    const guests = seatUsage(org).guests
    const invited = pendingInvites(org.id).filter((i) => i.role === 'guest').length
    if (guests + invited >= Math.max(10, 2 * org.seatLimit)) {
      refuse('seat_limit_reached')
    }
  }

  const activeOwners = (orgId: string) =>
    state.members.filter((m) => m.orgId === orgId && m.status === 'active' && m.role === 'owner')

  function isLastOwner(member: FakeMember): boolean {
    return (
      member.role === 'owner' &&
      member.status === 'active' &&
      activeOwners(member.orgId).length <= 1
    )
  }

  // ---- shapes

  function summary(org: FakeOrg, role: OrgRole, isPrimaryOwner: boolean): OrgSummary {
    const grant = liveGrant(org.id)
    return {
      id: org.id,
      kind: org.kind,
      name: org.name,
      slug: org.slug,
      status: org.status,
      planKey: org.planKey,
      planName: planOf(org).name,
      role,
      isPrimaryOwner,
      supportAccessUntil: grant ? iso(grant.expiresAt) : null
    }
  }

  const limitsOf = (org: FakeOrg) => ({ ...planOf(org).limits, seats: org.seatLimit })

  function detail(org: FakeOrg, actor: Actor): OrgDetail {
    return {
      ...summary(org, actor.role, actor.isPrimary),
      createdAt: iso(org.createdAt),
      seats: actor.rank >= ROLE_RANK.admin ? seatUsage(org) : null,
      limits: limitsOf(org)
    }
  }

  function memberOut(member: FakeMember): OrgMember {
    const user = state.users.get(member.userId)
    return {
      userId: member.userId,
      email: user?.email ?? '',
      name: user?.name?.trim() || null,
      role: member.role,
      isPrimaryOwner: member.isPrimaryOwner,
      status: member.status,
      joinedAt: iso(member.joinedAt)
    }
  }

  function inviteOut(invite: FakeInvite): OrgInvite {
    return {
      id: invite.id,
      email: invite.email,
      role: invite.role,
      status: invite.status === 'pending' && invite.expiresAt <= now() ? 'expired' : invite.status,
      invitedByEmail: invite.invitedByEmail,
      invitedByStaff: invite.invitedByStaff,
      createdAt: iso(invite.createdAt),
      expiresAt: iso(invite.expiresAt),
      lastSentAt: iso(invite.lastSentAt)
    }
  }

  function grantOut(grant: FakeGrant): SupportGrant {
    return {
      id: grant.id,
      grantedByEmail: grant.grantedByEmail,
      reason: grant.reason,
      startsAt: iso(grant.startsAt),
      expiresAt: iso(grant.expiresAt),
      revokedAt: grant.revokedAt === null ? null : iso(grant.revokedAt)
    }
  }

  function auditOut(entry: FakeAudit): OrgAuditEntry {
    return {
      id: entry.id,
      at: iso(entry.at),
      actorType: entry.actorType,
      actorEmail: entry.actorEmail,
      action: entry.action,
      targetType: entry.targetType,
      targetLabel: entry.targetLabel,
      before: entry.before,
      after: entry.after
    }
  }

  /** Level 2 (owners, admins, staff): everyone and pending invites. 1: active people. 0: self. */
  function rosterOf(orgId: string, level: number, selfId: string | null): OrgRoster {
    const members = state.members
      .filter((m) => m.orgId === orgId)
      .filter((m) =>
        level >= 2 ? true : level === 1 ? m.status === 'active' : m.userId === selfId
      )
      .sort(
        (a, b) =>
          Number(b.isPrimaryOwner) - Number(a.isPrimaryOwner) ||
          ROLE_RANK[b.role] - ROLE_RANK[a.role] ||
          emailOf(a.userId).localeCompare(emailOf(b.userId)) ||
          a.userId.localeCompare(b.userId)
      )
      .map(memberOut)
    const invites =
      level >= 2
        ? pendingInvites(orgId)
            .map((invite, index) => ({ invite, index }))
            .sort((a, b) => b.invite.createdAt - a.invite.createdAt || b.index - a.index)
            .map(({ invite }) => inviteOut(invite))
        : []
    return { members, invites }
  }

  function auditPage(orgId: string, limit: number | undefined, beforeId?: number): OrgAuditEntry[] {
    const size = Math.min(Math.max(Math.trunc(limit ?? AUDIT_PAGE_DEFAULT), 1), AUDIT_PAGE_MAX)
    return state.audit
      .filter((e) => e.orgId === orgId && (beforeId === undefined || e.id < beforeId))
      .sort((a, b) => b.id - a.id)
      .slice(0, size)
      .map(auditOut)
  }

  type Target = { type: string; id: string | null; label: string }

  /** Keeps only the three known keys, as short strings, like the database. */
  function cleanContext(ctx?: RequestContext): RequestContext | null {
    const kept: RequestContext = {}
    if (typeof ctx?.ip === 'string') kept.ip = ctx.ip.slice(0, 64)
    if (typeof ctx?.userAgent === 'string') kept.userAgent = ctx.userAgent.slice(0, 512)
    if (typeof ctx?.requestId === 'string') kept.requestId = ctx.requestId.slice(0, 128)
    return Object.keys(kept).length > 0 ? kept : null
  }

  function log(
    actor: Actor,
    orgId: string,
    action: string,
    target: Target | null,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null
  ): void {
    if (actor.type === 'user') {
      const since = now() - HOUR_MS
      const recent = state.audit.filter(
        (e) => e.orgId === orgId && e.actorId === actor.id && e.at > since
      )
      if (recent.length >= CHANGES_PER_HOUR) {
        refuse('rate_limited')
      }
    }
    auditId += 1
    state.audit.push({
      id: auditId,
      orgId,
      at: now(),
      actorType: actor.type,
      actorId: actor.id,
      actorEmail: actor.email,
      action,
      targetType: target?.type ?? null,
      targetId: target?.id ?? null,
      targetLabel: target?.label ?? null,
      before,
      after,
      context: cleanContext(actor.ctx)
    })
  }

  // ---- gates

  /** The caller as an active member. Anyone else gets org_not_found, whether or not it exists. */
  function memberActor(token: string, orgId: string, ctx?: RequestContext) {
    const user = userOf(token)
    const org = state.orgs.get(orgId)
    const member = memberRow(orgId, user.id)
    if (!org || !member || member.status !== 'active') {
      refuse('org_not_found')
    }
    const actor: Actor = {
      type: 'user',
      id: user.id,
      email: user.email,
      role: member.role,
      rank: ROLE_RANK[member.role],
      isPrimary: member.isPrimaryOwner,
      ctx
    }
    return { user, org, member, actor }
  }

  /** The start of every change a person makes. */
  function beginChange(
    token: string,
    orgId: string,
    minRank: number,
    ctx?: RequestContext,
    allowInactive = false
  ) {
    const entered = memberActor(token, orgId, ctx)
    if (entered.org.kind === 'personal') {
      refuse('personal_org')
    }
    if (entered.org.status !== 'active' && !allowInactive) {
      refuse('org_suspended')
    }
    if (entered.actor.rank < minRank) {
      refuse('forbidden')
    }
    expireStale()
    return entered
  }

  /** The start of every read: these still work on a suspended organization. */
  function beginRead(token: string, orgId: string, minRank: number, teamOnly: boolean) {
    const entered = memberActor(token, orgId)
    if (teamOnly && entered.org.kind === 'personal') {
      refuse('personal_org')
    }
    if (entered.actor.rank < minRank) {
      refuse('forbidden')
    }
    return entered
  }

  // The database also checks the staff member against its staff table; there is none here.
  function staffActor(staff: StaffActor): Actor {
    return {
      type: 'staff',
      id: staff.userId,
      email: staff.email.trim().toLowerCase(),
      role: 'admin',
      rank: 2,
      isPrimary: false
    }
  }

  function staffEnter(staff: StaffActor, orgId: string, needsGrant: boolean) {
    const actor = staffActor(staff)
    const org = state.orgs.get(orgId)
    if (!org) {
      refuse('org_not_found')
    }
    if (org.kind === 'personal') {
      refuse('personal_org')
    }
    if (needsGrant && !liveGrant(orgId)) {
      refuse('support_access_required')
    }
    expireStale()
    return { org, actor }
  }

  // ---- rules shared by people and staff

  function ensurePersonal(user: FakeUser): void {
    if (memberRow(user.id, user.id)) {
      return
    }
    const created = !state.orgs.has(user.id)
    if (created) {
      state.orgs.set(user.id, {
        id: user.id,
        kind: 'personal',
        name: 'Personal',
        slug: null,
        status: 'active',
        planKey: 'individual',
        seatLimit: 1,
        billingEmail: null,
        notes: null,
        createdAt: now()
      })
    }
    state.members.push({
      orgId: user.id,
      userId: user.id,
      role: 'owner',
      isPrimaryOwner: true,
      status: 'active',
      provisionedBy: 'system',
      joinedAt: now()
    })
    if (created) {
      const actor: Actor = {
        type: 'user',
        id: user.id,
        email: user.email,
        role: 'owner',
        rank: 3,
        isPrimary: true
      }
      log(actor, user.id, 'org.created', { type: 'org', id: user.id, label: 'Personal' }, null, {
        kind: 'personal',
        planKey: 'individual'
      })
    }
  }

  const validLink = (tokenHash: unknown, expiresAt: unknown): boolean =>
    typeof tokenHash === 'string' &&
    TOKEN_HASH.test(tokenHash) &&
    typeof expiresAt === 'number' &&
    Number.isFinite(expiresAt) &&
    expiresAt > now() &&
    expiresAt <= now() + INVITE_MAX_TTL_MS

  function inviteCore(
    actor: Actor,
    org: FakeOrg,
    invite: {
      email: string
      role: OrgRole
      tokenHash: string
      expiresAt: number
      makePrimaryOwner?: boolean
    }
  ): FakeInvite {
    const email = cleanEmail(invite.email)
    if (email === null || !isRole(invite.role) || !validLink(invite.tokenHash, invite.expiresAt)) {
      refuse('invalid_request')
    }
    if (ROLE_RANK[invite.role] > actor.rank) {
      refuse('role_not_allowed')
    }
    const holds = state.members.some(
      (m) => m.orgId === org.id && m.status !== 'removed' && emailOf(m.userId) === email
    )
    if (holds) {
      refuse('already_member')
    }
    if (pendingInvites(org.id).some((i) => i.email === email)) {
      refuse('already_invited')
    }
    const since = now() - DAY_MS
    const sentToday = state.invites.filter(
      (i) => i.orgId === org.id && i.email === email && i.createdAt > since
    ).length
    if (actor.type === 'user' && sentToday >= INVITES_PER_ADDRESS_PER_DAY) {
      refuse('rate_limited')
    }
    const orgToday = state.invites.filter((i) => i.orgId === org.id && i.createdAt > since).length
    if (actor.type === 'user' && orgToday >= Math.max(50, 5 * org.seatLimit)) {
      refuse('rate_limited')
    }
    if (invite.role !== 'guest') {
      needSeat(org)
    } else {
      needGuestPlace(org)
    }
    if (state.invites.some((i) => i.tokenHash === invite.tokenHash)) {
      refuse('invalid_request')
    }
    const row: FakeInvite = {
      id: randomUUID(),
      orgId: org.id,
      email,
      role: invite.role,
      makePrimaryOwner: (invite.makePrimaryOwner ?? false) && invite.role === 'owner',
      tokenHash: invite.tokenHash,
      status: 'pending',
      invitedBy: actor.id,
      invitedByEmail: actor.email,
      invitedByStaff: actor.type === 'staff',
      createdAt: now(),
      expiresAt: invite.expiresAt,
      lastSentAt: now(),
      sendCount: 1,
      acceptedBy: null
    }
    state.invites.push(row)
    log(actor, org.id, 'member.invited', { type: 'invite', id: row.id, label: email }, null, {
      role: row.role
    })
    return row
  }

  /** A live pending invite of this organization; nobody touches one for a role above their own. */
  function pendingInvite(actor: Actor, org: FakeOrg, inviteId: string): FakeInvite {
    const invite = pendingInvites(org.id).find((i) => i.id === inviteId)
    if (!invite) {
      refuse('invite_not_found')
    }
    if (ROLE_RANK[invite.role] > actor.rank) {
      refuse('role_not_allowed')
    }
    return invite
  }

  function revokeCore(
    actor: Actor,
    org: FakeOrg,
    invite: FakeInvite,
    after: Record<string, unknown> | null
  ): void {
    invite.status = 'revoked'
    log(
      actor,
      org.id,
      'invite.revoked',
      { type: 'invite', id: invite.id, label: invite.email },
      { role: invite.role },
      after
    )
  }

  function setRoleCore(actor: Actor, org: FakeOrg, userId: string, role: OrgRole): FakeMember {
    if (!isRole(role)) {
      refuse('invalid_request')
    }
    const member = memberRow(org.id, userId)
    if (!member || member.status === 'removed') {
      refuse('member_not_found')
    }
    if (ROLE_RANK[member.role] > actor.rank || ROLE_RANK[role] > actor.rank) {
      refuse('role_not_allowed')
    }
    if (member.role === role) {
      return member
    }
    if (member.isPrimaryOwner) {
      refuse('primary_owner_protected')
    }
    if (isLastOwner(member)) {
      refuse('last_owner')
    }
    if (member.status === 'active' && member.role === 'guest') {
      needSeat(org)
    }
    if (member.status === 'active' && role === 'guest') {
      needGuestPlace(org)
    }
    const before = { role: member.role }
    member.role = role
    log(
      actor,
      org.id,
      'member.role_changed',
      { type: 'member', id: userId, label: emailOf(userId) },
      before,
      { role }
    )
    return member
  }

  const STATUS_ACTION: Record<MemberStatus, string> = {
    active: 'member.reactivated',
    suspended: 'member.suspended',
    removed: 'member.removed'
  }

  function setStatusCore(
    actor: Actor,
    org: FakeOrg,
    userId: string,
    status: MemberStatus
  ): FakeMember {
    if (!Object.hasOwn(STATUS_ACTION, status)) {
      refuse('invalid_request')
    }
    if (actor.type === 'user' && userId === actor.id) {
      refuse('forbidden')
    }
    const member = memberRow(org.id, userId)
    if (!member) {
      refuse('member_not_found')
    }
    if (ROLE_RANK[member.role] > actor.rank) {
      refuse('role_not_allowed')
    }
    if (member.status === status) {
      return member
    }
    if (member.status === 'removed' && status === 'suspended') {
      refuse('invalid_request')
    }
    if (member.isPrimaryOwner) {
      refuse('primary_owner_protected')
    }
    if (isLastOwner(member)) {
      refuse('last_owner')
    }
    const email = emailOf(userId)
    if (status === 'active') {
      for (const invite of pendingInvites(org.id).filter((i) => i.email === email)) {
        if (ROLE_RANK[invite.role] > actor.rank) {
          refuse('role_not_allowed')
        }
        revokeCore(actor, org, invite, { reason: 'member_reactivated' })
      }
      if (member.role !== 'guest') {
        needSeat(org)
      } else {
        needGuestPlace(org)
      }
    }
    const before = { status: member.status, role: member.role }
    member.status = status
    log(
      actor,
      org.id,
      STATUS_ACTION[status],
      { type: 'member', id: userId, label: email },
      before,
      {
        status
      }
    )
    return member
  }

  // ---- the person's store

  const store: OrgStore = transactional<OrgStore>({
    async listMine(token) {
      const user = userOf(token)
      ensurePersonal(user)
      return state.members
        .filter((m) => m.userId === user.id && m.status === 'active')
        .map((m) => summary(state.orgs.get(m.orgId)!, m.role, m.isPrimaryOwner))
        .sort(
          (a, b) =>
            Number(b.kind === 'personal') - Number(a.kind === 'personal') ||
            a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
            a.id.localeCompare(b.id)
        )
    },

    async get(token, orgId) {
      const user = userOf(token)
      if (orgId === user.id) {
        ensurePersonal(user)
      }
      const { org, actor } = memberActor(token, orgId)
      return detail(org, actor)
    },

    async getBySlug(token, slug) {
      const user = userOf(token)
      const wanted = String(slug ?? '')
        .trim()
        .toLowerCase()
      const org = [...state.orgs.values()].find((o) => o.slug !== null && o.slug === wanted)
      const member = org ? memberRow(org.id, user.id) : undefined
      return org && member?.status === 'active'
        ? detail(org, memberActor(token, org.id).actor)
        : null
    },

    async rename(token, orgId, name, ctx) {
      const { org, actor } = beginChange(token, orgId, 2, ctx)
      const cleaned = cleanName(name) ?? refuse('invalid_request')
      if (org.name !== cleaned) {
        log(
          actor,
          org.id,
          'org.renamed',
          { type: 'org', id: org.id, label: cleaned },
          { name: org.name },
          { name: cleaned }
        )
        org.name = cleaned
      }
      return detail(org, actor)
    },

    async roster(token, orgId) {
      const { org, actor } = beginRead(token, orgId, 0, true)
      return rosterOf(org.id, actor.rank, actor.id)
    },

    async createInvite(token, orgId, invite, ctx) {
      const { org, actor } = beginChange(token, orgId, 2, ctx)
      return inviteOut(inviteCore(actor, org, invite))
    },

    async resendInvite(token, orgId, inviteId, fresh, ctx) {
      const { org, actor } = beginChange(token, orgId, 2, ctx)
      if (!validLink(fresh.tokenHash, fresh.expiresAt)) {
        refuse('invalid_request')
      }
      const invite = pendingInvite(actor, org, inviteId)
      const today = utcDay(now())
      const sentToday = invite.resendDay === today ? (invite.resendDayCount ?? 0) : 0
      if (sentToday >= RESENDS_PER_INVITE_PER_DAY) {
        refuse('rate_limited')
      }
      if (state.invites.some((i) => i !== invite && i.tokenHash === fresh.tokenHash)) {
        refuse('invalid_request')
      }
      invite.tokenHash = fresh.tokenHash
      invite.expiresAt = fresh.expiresAt
      invite.lastSentAt = now()
      invite.sendCount += 1
      invite.resendDay = today
      invite.resendDayCount = sentToday + 1
      log(
        actor,
        org.id,
        'invite.resent',
        { type: 'invite', id: invite.id, label: invite.email },
        null,
        { role: invite.role, sendCount: invite.sendCount }
      )
      return inviteOut(invite)
    },

    async revokeInvite(token, orgId, inviteId, ctx) {
      const { org, actor } = beginChange(token, orgId, 2, ctx)
      revokeCore(actor, org, pendingInvite(actor, org, inviteId), null)
    },

    async acceptInvite(token, tokenHash, ctx) {
      const user = userOf(token)
      const invite = state.invites.find(
        (i) => i.tokenHash === tokenHash && i.status === 'pending' && i.expiresAt > now()
      )
      const org = invite ? state.orgs.get(invite.orgId) : undefined
      if (!invite || !org) {
        refuse('invite_not_found')
      }
      if (!user.email || invite.email !== user.email || user.emailConfirmed === false) {
        refuse('invite_email_mismatch')
      }
      if (org.status !== 'active') {
        refuse('org_suspended')
      }
      let member = memberRow(org.id, user.id)
      if (member?.status === 'suspended') {
        // An invite is not a way around a suspension.
        refuse('forbidden')
      }
      invite.status = 'accepted'
      invite.acceptedBy = user.id
      if (member?.status === 'active') {
        // Already in: the invite is used up and their role stays as it is.
        return summary(org, member.role, member.isPrimaryOwner)
      }
      const primary =
        invite.makePrimaryOwner &&
        invite.role === 'owner' &&
        !state.members.some((m) => m.orgId === org.id && m.isPrimaryOwner)
      if (member) {
        Object.assign(member, {
          role: invite.role,
          status: 'active',
          isPrimaryOwner: primary,
          provisionedBy: 'invite',
          joinedAt: now()
        })
      } else {
        member = {
          orgId: org.id,
          userId: user.id,
          role: invite.role,
          isPrimaryOwner: primary,
          status: 'active',
          provisionedBy: 'invite',
          joinedAt: now()
        }
        state.members.push(member)
      }
      const actor: Actor = {
        type: 'user',
        id: user.id,
        email: user.email,
        role: invite.role,
        rank: ROLE_RANK[invite.role],
        isPrimary: primary,
        ctx
      }
      log(
        actor,
        org.id,
        'member.joined',
        { type: 'member', id: user.id, label: user.email },
        null,
        {
          role: invite.role,
          isPrimaryOwner: primary,
          inviteId: invite.id
        }
      )
      return summary(org, invite.role, primary)
    },

    async setMemberRole(token, orgId, userId, role, ctx) {
      const { org, actor } = beginChange(token, orgId, 2, ctx)
      return memberOut(setRoleCore(actor, org, userId, role))
    },

    async setMemberStatus(token, orgId, userId, status, ctx) {
      const { org, actor } = beginChange(token, orgId, 2, ctx)
      return memberOut(setStatusCore(actor, org, userId, status))
    },

    async leave(token, orgId, ctx) {
      const { org, member, actor, user } = beginChange(token, orgId, 0, ctx)
      if (member.isPrimaryOwner) {
        refuse('primary_owner_protected')
      }
      if (isLastOwner(member)) {
        refuse('last_owner')
      }
      member.status = 'removed'
      log(
        actor,
        org.id,
        'member.left',
        { type: 'member', id: user.id, label: user.email },
        { status: 'active', role: member.role },
        { status: 'removed' }
      )
    },

    async transferPrimaryOwner(token, orgId, toUserId, ctx) {
      const { org, actor } = beginChange(token, orgId, 3, ctx)
      const current = state.members.find((m) => m.orgId === org.id && m.isPrimaryOwner)
      // Any owner may take over when the organization has lost its primary owner.
      if (current && current.userId !== actor.id) {
        refuse('forbidden')
      }
      const next = memberRow(org.id, toUserId)
      if (!next || next.status !== 'active') {
        refuse('member_not_found')
      }
      if (next.isPrimaryOwner) {
        refuse('invalid_request')
      }
      if (next.role === 'guest') {
        needSeat(org)
      }
      const before = {
        primaryOwner: current ? emailOf(current.userId) : null,
        role: next.role
      }
      if (current) {
        current.isPrimaryOwner = false
      }
      next.isPrimaryOwner = true
      next.role = 'owner'
      log(
        actor,
        org.id,
        'owner.primary_transferred',
        { type: 'member', id: toUserId, label: emailOf(toUserId) },
        before,
        { primaryOwner: emailOf(toUserId), role: 'owner' }
      )
    },

    async supportAccess(token, orgId) {
      const { org } = beginRead(token, orgId, 2, true)
      const grant = liveGrant(org.id)
      return grant ? grantOut(grant) : null
    },

    async grantSupportAccess(token, orgId, grant, ctx) {
      const { org, actor } = beginChange(token, orgId, 2, ctx)
      const reason = String(grant.reason ?? '').trim() || null
      if (
        !SUPPORT_ACCESS_HOURS.includes(grant.hours) ||
        (reason !== null &&
          (reason.length > REASON_MAX || HIDDEN_TEXT.test(reason.replace(/[\n\r\t]/g, ''))))
      ) {
        refuse('invalid_request')
      }
      const at = now()
      const today = state.grants.filter(
        (g) => g.orgId === org.id && g.expiresAt > at && g.startsAt > at - DAY_MS
      )
      if (today.length >= GRANTS_PER_DAY) {
        refuse('rate_limited')
      }
      const previous = liveGrant(org.id)
      const before = previous ? { expiresAt: iso(previous.expiresAt) } : null
      for (const live of state.grants) {
        if (live.orgId === org.id && live.revokedAt === null && live.expiresAt > at) {
          live.revokedAt = at
        }
      }
      const row: FakeGrant = {
        id: randomUUID(),
        orgId: org.id,
        grantedByEmail: actor.email,
        reason,
        startsAt: at,
        expiresAt: at + grant.hours * HOUR_MS,
        revokedAt: null
      }
      state.grants.push(row)
      log(
        actor,
        org.id,
        'support_access.granted',
        { type: 'support_grant', id: row.id, label: 'OctoTEK Support' },
        before,
        { hours: grant.hours, expiresAt: iso(row.expiresAt), reason }
      )
      return grantOut(row)
    },

    async revokeSupportAccess(token, orgId, ctx) {
      const { org, actor } = beginChange(token, orgId, 2, ctx, true)
      const current = liveGrant(org.id)
      if (!current) {
        return
      }
      const at = now()
      for (const live of state.grants) {
        if (live.orgId === org.id && live.revokedAt === null && live.expiresAt > at) {
          live.revokedAt = at
        }
      }
      log(
        actor,
        org.id,
        'support_access.revoked',
        { type: 'support_grant', id: null, label: 'OctoTEK Support' },
        { expiresAt: iso(current.expiresAt) },
        null
      )
    },

    async audit(token, orgId, page) {
      const { org } = beginRead(token, orgId, 2, false)
      return auditPage(org.id, page.limit, page.beforeId)
    }
  })

  // ---- the staff console's store

  function staffRow(org: FakeOrg): StaffOrgRow {
    const rows = state.members.filter((m) => m.orgId === org.id && m.status === 'active')
    const primary = rows.find((m) => m.isPrimaryOwner)
    const grant = liveGrant(org.id)
    const ownerInvites = pendingInvites(org.id)
      .filter((i) => i.role === 'owner')
      .map((invite, index) => ({ invite, index }))
      .sort(
        (a, b) =>
          Number(b.invite.makePrimaryOwner) - Number(a.invite.makePrimaryOwner) ||
          b.invite.createdAt - a.invite.createdAt ||
          b.index - a.index
      )
    return {
      id: org.id,
      name: org.name,
      slug: org.slug ?? '',
      status: org.status,
      planKey: org.planKey,
      planName: planOf(org).name,
      seatLimit: org.seatLimit,
      seatsUsed: seatUsage(org).used,
      members: rows.length,
      primaryOwnerEmail: primary ? emailOf(primary.userId) : null,
      pendingOwnerEmail: primary ? null : (ownerInvites[0]?.invite.email ?? null),
      supportAccessUntil: grant ? iso(grant.expiresAt) : null,
      createdAt: iso(org.createdAt)
    }
  }

  function staffDetail(org: FakeOrg): StaffOrgDetail {
    const grant = liveGrant(org.id)
    const roster = rosterOf(org.id, 2, null)
    return {
      ...staffRow(org),
      seats: seatUsage(org),
      billingEmail: org.billingEmail,
      notes: org.notes,
      limits: limitsOf(org),
      roster: grant
        ? roster
        : { members: [], invites: roster.invites.filter((invite) => invite.invitedByStaff) },
      supportGrant: grant ? grantOut(grant) : null,
      recentAudit: grant
        ? auditPage(org.id, 20)
        : state.audit
            .filter((entry) => entry.orgId === org.id && entry.actorType === 'staff')
            .sort((a, b) => b.id - a.id)
            .slice(0, 20)
            .map(auditOut)
    }
  }

  const isTeamPlan = (key: unknown) => PLANS.some((p) => p.key === key && p.kind === 'team')
  const isSeatLimit = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= SEAT_LIMIT_MAX

  /** Matched on name, address part or an owner's email, like octotek_staff_orgs. */
  function matchesSearch(org: FakeOrg, needle: string): boolean {
    if (!needle) {
      return true
    }
    const owners = activeOwners(org.id).map((m) => emailOf(m.userId))
    const invited = state.invites
      .filter((i) => i.orgId === org.id && i.role === 'owner' && i.status === 'pending')
      .map((i) => i.email)
    return [org.name, org.slug ?? '', ...owners, ...invited].some((text) =>
      text.toLowerCase().includes(needle)
    )
  }

  const staff: StaffOrgStore = transactional<StaffOrgStore>({
    async plans() {
      return PLANS.map((plan) => ({ ...plan, limits: { ...plan.limits } }))
    },

    async list(search, limit, offset) {
      const needle = String(search ?? '')
        .trim()
        .toLowerCase()
      const size = Math.min(Math.max(Math.trunc(limit ?? 50), 1), 200)
      const skip = Math.max(Math.trunc(offset ?? 0), 0)
      // Newest first; the database breaks ties by id, here the later insert wins.
      const rows = [...state.orgs.values()]
        .map((org, index) => ({ org, index }))
        .filter(({ org }) => org.kind === 'team' && matchesSearch(org, needle))
        .sort((a, b) => b.org.createdAt - a.org.createdAt || b.index - a.index)
      return {
        total: rows.length,
        orgs: rows.slice(skip, skip + size).map(({ org }) => staffRow(org))
      }
    },

    async get(orgId) {
      const org = state.orgs.get(orgId)
      return org && org.kind === 'team' ? staffDetail(org) : null
    },

    async create(by, input) {
      const actor = staffActor(by)
      const name = cleanName(input.name)
      const slug = String(input.slug ?? '')
        .trim()
        .toLowerCase()
      const billing = String(input.billingEmail ?? '').trim() || null
      const billingEmail = billing === null ? null : cleanEmail(billing)
      const notes = String(input.notes ?? '').trim() || null
      if (
        (billing !== null && billingEmail === null) ||
        name === null ||
        !SLUG.test(slug) ||
        !isSeatLimit(input.seatLimit) ||
        (notes !== null && notes.length > NOTES_MAX) ||
        !isTeamPlan(input.planKey)
      ) {
        refuse('invalid_request')
      }
      if (RESERVED_SLUGS.has(slug) || [...state.orgs.values()].some((org) => org.slug === slug)) {
        refuse('slug_taken')
      }
      const org: FakeOrg = {
        id: randomUUID(),
        kind: 'team',
        name,
        slug,
        status: 'active',
        planKey: input.planKey,
        seatLimit: input.seatLimit,
        billingEmail,
        notes,
        createdAt: now()
      }
      state.orgs.set(org.id, org)
      log(actor, org.id, 'org.created', { type: 'org', id: org.id, label: org.name }, null, {
        name: org.name,
        slug: org.slug,
        planKey: org.planKey,
        seatLimit: org.seatLimit
      })
      inviteCore({ ...actor, role: 'owner', rank: 3 }, org, {
        email: input.ownerEmail,
        role: 'owner',
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        makePrimaryOwner: true
      })
      return staffDetail(org)
    },

    async update(by, orgId, changes) {
      const { org, actor } = staffEnter(by, orgId, false)
      const target = { type: 'org', id: org.id, label: org.name }
      const logs: (() => void)[] = []
      let name = org.name
      let planKey = org.planKey
      let seatLimit = org.seatLimit
      let billingEmail = org.billingEmail
      let notes = org.notes
      let changed = false

      if (changes.name !== undefined) {
        name = cleanName(changes.name) ?? refuse('invalid_request')
        if (name !== org.name) {
          const [before, after] = [{ name: org.name }, { name }]
          logs.push(() =>
            log(actor, org.id, 'org.renamed', { ...target, label: name }, before, after)
          )
        }
      }
      if (changes.planKey !== undefined) {
        if (!isTeamPlan(changes.planKey)) {
          refuse('invalid_request')
        }
        planKey = changes.planKey
        if (planKey !== org.planKey) {
          const [before, after] = [{ planKey: org.planKey }, { planKey }]
          logs.push(() => log(actor, org.id, 'org.plan_changed', target, before, after))
        }
      }
      if (changes.seatLimit !== undefined) {
        if (!isSeatLimit(changes.seatLimit)) {
          refuse('invalid_request')
        }
        if (changes.seatLimit < seatUsage(org).used) {
          refuse('seats_below_usage')
        }
        seatLimit = changes.seatLimit
        if (seatLimit !== org.seatLimit) {
          const [before, after] = [{ seatLimit: org.seatLimit }, { seatLimit }]
          logs.push(() => log(actor, org.id, 'org.seats_changed', target, before, after))
        }
      }
      if (changes.billingEmail !== undefined) {
        billingEmail =
          changes.billingEmail === null
            ? null
            : (cleanEmail(changes.billingEmail) ?? refuse('invalid_request'))
        if (billingEmail !== org.billingEmail) {
          const [before, after] = [{ billingEmail: org.billingEmail }, { billingEmail }]
          logs.push(() => log(actor, org.id, 'org.billing_changed', target, before, after))
        }
      }
      if (changes.notes !== undefined) {
        // Notes are staff only, so a change to them stays out of the organization's log.
        notes = changes.notes === null ? null : String(changes.notes).trim() || null
        if (notes !== null && notes.length > NOTES_MAX) {
          refuse('invalid_request')
        }
        changed = notes !== org.notes
      }

      if (logs.length > 0 || changed) {
        for (const write of logs) write()
        Object.assign(org, { name, planKey, seatLimit, billingEmail, notes })
      }
      return staffDetail(org)
    },

    async setStatus(by, orgId, status) {
      const { org, actor } = staffEnter(by, orgId, false)
      if (!['active', 'suspended', 'scheduled_deletion'].includes(status)) {
        refuse('invalid_request')
      }
      if (org.status !== status) {
        const before = { status: org.status }
        org.status = status
        log(
          actor,
          org.id,
          'org.status_changed',
          { type: 'org', id: org.id, label: org.name },
          before,
          { status }
        )
      }
      return staffDetail(org)
    },

    async inviteOwner(by, orgId, invite) {
      const { org, actor } = staffEnter(by, orgId, false)
      if (activeOwners(org.id).length > 0) {
        // Once the organization has an owner, staff need its support access like for any member action.
        if (!liveGrant(org.id)) {
          refuse('support_access_required')
        }
      } else {
        actor.role = 'owner'
        actor.rank = 3
        for (const earlier of pendingInvites(org.id)) {
          if (earlier.role === 'owner' && earlier.invitedByStaff) {
            revokeCore(actor, org, earlier, null)
          }
        }
      }
      return inviteOut(inviteCore(actor, org, { ...invite, role: 'owner', makePrimaryOwner: true }))
    },

    async inviteMember(by, orgId, invite) {
      const { org, actor } = staffEnter(by, orgId, true)
      return inviteOut(inviteCore(actor, org, invite))
    },

    async setMemberRole(by, orgId, userId, role) {
      const { org, actor } = staffEnter(by, orgId, true)
      return memberOut(setRoleCore(actor, org, userId, role))
    },

    async setMemberStatus(by, orgId, userId, status) {
      const { org, actor } = staffEnter(by, orgId, true)
      return memberOut(setStatusCore(actor, org, userId, status))
    },

    async invitePreview(tokenHash): Promise<InvitePreview | null> {
      const invite = state.invites.find((i) => i.tokenHash === tokenHash)
      const org = invite ? state.orgs.get(invite.orgId) : undefined
      if (!invite || !org) {
        return null
      }
      return {
        orgName: org.name,
        orgSlug: org.slug,
        email: invite.email,
        role: invite.role,
        status: inviteOut(invite).status,
        expiresAt: iso(invite.expiresAt)
      }
    }
  })

  // ---- seeding

  function addUser(input: {
    id?: string
    email: string
    name?: string | null
    confirmed?: boolean
  }): FakeUser {
    const user: FakeUser = {
      id: input.id ?? randomUUID(),
      email: input.email.trim().toLowerCase(),
      name: input.name ?? null,
      ...(input.confirmed === false ? { emailConfirmed: false } : {})
    }
    state.users.set(user.id, user)
    return user
  }

  function tokenFor(userId: string): string {
    if (!state.users.has(userId)) {
      throw new Error(`orgs-fakes: unknown user ${userId}`)
    }
    const token = `token-${userId}`
    state.tokens.set(token, userId)
    return token
  }

  function seedMember(
    orgId: string,
    userId: string,
    role: OrgRole,
    extra: { status?: MemberStatus; primary?: boolean } = {}
  ): FakeMember {
    const member: FakeMember = {
      orgId,
      userId,
      role,
      isPrimaryOwner: extra.primary ?? false,
      status: extra.status ?? 'active',
      provisionedBy: 'system',
      joinedAt: now()
    }
    state.members.push(member)
    return member
  }

  /** A Team organization whose primary owner has already joined. Seeding skips the seat check. */
  function seedCompany(input: {
    name: string
    slug?: string
    seats?: number
    owner: string | FakeUser
    members?: { user: string | FakeUser; role: OrgRole; status?: MemberStatus }[]
    status?: OrgStatus
  }): FakeOrg {
    const idOf = (user: string | FakeUser) => (typeof user === 'string' ? user : user.id)
    const org: FakeOrg = {
      id: randomUUID(),
      kind: 'team',
      name: input.name,
      slug:
        input.slug ??
        input.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, ''),
      status: input.status ?? 'active',
      planKey: 'team',
      seatLimit: input.seats ?? 5,
      billingEmail: null,
      notes: null,
      createdAt: now()
    }
    state.orgs.set(org.id, org)
    seedMember(org.id, idOf(input.owner), 'owner', { primary: true })
    for (const member of input.members ?? []) {
      seedMember(org.id, idOf(member.user), member.role, { status: member.status })
    }
    return org
  }

  /** A pending invite with a known link secret; like the real thing, only its hash is kept. */
  function seedInvite(
    orgId: string,
    input: { email: string; role: OrgRole; secret?: string; expiresAt?: number; byStaff?: boolean }
  ): { invite: FakeInvite; secret: string } {
    const secret = input.secret ?? randomToken()
    const invite: FakeInvite = {
      id: randomUUID(),
      orgId,
      email: input.email.trim().toLowerCase(),
      role: input.role,
      makePrimaryOwner: false,
      tokenHash: sha256Hex(secret),
      status: 'pending',
      invitedBy: null,
      invitedByEmail: input.byStaff ? STAFF.email : null,
      invitedByStaff: input.byStaff ?? false,
      createdAt: now(),
      expiresAt: input.expiresAt ?? now() + INVITE_TTL_MS,
      lastSentAt: now(),
      sendCount: 1,
      acceptedBy: null
    }
    state.invites.push(invite)
    return { invite, secret }
  }

  /** Stands in for Supabase Auth's getUser, so the real handler accepts tokenFor() tokens. */
  async function getUser(accessToken: string): Promise<SupabaseUser> {
    const user = state.users.get(state.tokens.get(accessToken) ?? '')
    if (!user) {
      throw new UpstreamError(401, 'bad_jwt')
    }
    return {
      id: user.id,
      email: user.email,
      user_metadata: user.name ? { full_name: user.name } : {}
    }
  }

  return {
    store,
    staff,
    state,
    now,
    /** Moves the built-in clock; no effect when a `now` was injected. */
    advance(ms: number) {
      clock += ms
    },
    setNow(at: number) {
      clock = at
    },
    addUser,
    tokenFor,
    getUser,
    seedCompany,
    seedMember,
    seedInvite,
    seatUsage: (orgId: string) => seatUsage(state.orgs.get(orgId)!)
  }
}

export type OrgFakes = ReturnType<typeof createOrgFakes>
