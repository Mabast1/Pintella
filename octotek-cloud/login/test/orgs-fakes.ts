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

export type FakeUser = { id: string; email: string; name: string | null }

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

type Actor = { type: ActorType; id: string; email: string; rank: number; ctx?: RequestContext }

const PLANS: PlanSummary[] = [
  { key: 'individual', name: 'Individual', kind: 'individual', limits: { seats: 1 } },
  { key: 'team', name: 'Team', kind: 'team', limits: { seats: 5 } }
]

export const STAFF: StaffActor = {
  userId: '99999999-9999-4999-8999-999999999999',
  email: 'staff@octotek.test'
}

function refuse(code: OrgErrorCode): never {
  throw new OrgError(code)
}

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

  // ---- lookups

  function userOf(token: string): FakeUser {
    const user = state.users.get(state.tokens.get(token) ?? '')
    return user ?? refuse('not_signed_in')
  }

  const memberRow = (orgId: string, userId: string) =>
    state.members.find((m) => m.orgId === orgId && m.userId === userId)

  const planOf = (org: FakeOrg) => PLANS.find((plan) => plan.key === org.planKey) ?? PLANS[1]

  function liveGrant(orgId: string): FakeGrant | null {
    const at = now()
    return (
      state.grants.find((g) => g.orgId === orgId && g.revokedAt === null && g.expiresAt > at) ??
      null
    )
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

  const activeOwners = (orgId: string) =>
    state.members.filter((m) => m.orgId === orgId && m.status === 'active' && m.role === 'owner')

  function isLastOwner(member: FakeMember): boolean {
    return (
      member.role === 'owner' &&
      member.status === 'active' &&
      activeOwners(member.orgId).length === 1
    )
  }

  // ---- shapes

  function summary(org: FakeOrg, member: FakeMember): OrgSummary {
    const grant = liveGrant(org.id)
    return {
      id: org.id,
      kind: org.kind,
      name: org.name,
      slug: org.slug,
      status: org.status,
      planKey: org.planKey,
      planName: planOf(org).name,
      role: member.role,
      isPrimaryOwner: member.isPrimaryOwner,
      supportAccessUntil: grant ? iso(grant.expiresAt) : null
    }
  }

  const limitsOf = (org: FakeOrg) => ({ ...planOf(org).limits, seats: org.seatLimit })

  function detail(org: FakeOrg, member: FakeMember): OrgDetail {
    return {
      ...summary(org, member),
      createdAt: iso(org.createdAt),
      seats: ROLE_RANK[member.role] >= ROLE_RANK.admin ? seatUsage(org) : null,
      limits: limitsOf(org)
    }
  }

  function memberOut(member: FakeMember): OrgMember {
    const user = state.users.get(member.userId)
    return {
      userId: member.userId,
      email: user?.email ?? '',
      name: user?.name ?? null,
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
      status: invite.status,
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

  function rosterOf(orgId: string, withInvites: boolean): OrgRoster {
    return {
      members: state.members
        .filter((m) => m.orgId === orgId && m.status !== 'removed')
        .map(memberOut)
        .sort((a, b) => a.email.localeCompare(b.email)),
      invites: withInvites ? pendingInvites(orgId).map(inviteOut) : []
    }
  }

  function auditPage(orgId: string, limit: number, beforeId?: number): OrgAuditEntry[] {
    return state.audit
      .filter((e) => e.orgId === orgId && (beforeId === undefined || e.id < beforeId))
      .sort((a, b) => b.id - a.id)
      .slice(0, limit)
      .map(auditOut)
  }

  function log(
    actor: Actor,
    orgId: string,
    action: string,
    target: { type: string; id: string; label: string } | null,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null
  ): void {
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
      context: actor.ctx ?? null
    })
  }

  // ---- gates

  type Gate = { write?: boolean; manage?: boolean; team?: boolean }

  /** A non-member, or an unknown id, is always org_not_found: existence is never revealed. */
  function enter(token: string, orgId: string, gate: Gate, ctx?: RequestContext) {
    const user = userOf(token)
    const org = state.orgs.get(orgId)
    const member = memberRow(orgId, user.id)
    if (!org || !member || member.status !== 'active') {
      refuse('org_not_found')
    }
    if ((gate.write || gate.team) && org.kind === 'personal') {
      refuse('personal_org')
    }
    if (gate.write && org.status !== 'active') {
      refuse('org_suspended')
    }
    if (gate.manage && ROLE_RANK[member.role] < ROLE_RANK.admin) {
      refuse('forbidden')
    }
    const actor: Actor = {
      type: 'user',
      id: user.id,
      email: user.email,
      rank: ROLE_RANK[member.role],
      ctx
    }
    return { user, org, member, actor }
  }

  function staffEnter(staff: StaffActor, orgId: string, needsGrant: boolean) {
    const org = state.orgs.get(orgId)
    if (!org || org.kind !== 'team') {
      refuse('org_not_found')
    }
    if (needsGrant && !liveGrant(orgId)) {
      refuse('support_access_required')
    }
    const actor: Actor = { type: 'staff', id: staff.userId, email: staff.email, rank: 3 }
    return { org, actor }
  }

  // ---- rules shared by people and staff

  function ensurePersonal(user: FakeUser): void {
    if (state.orgs.has(user.id)) {
      return
    }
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
    state.members.push({
      orgId: user.id,
      userId: user.id,
      role: 'owner',
      isPrimaryOwner: true,
      status: 'active',
      provisionedBy: 'system',
      joinedAt: now()
    })
  }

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
    const email = invite.email.trim().toLowerCase()
    if (ROLE_RANK[invite.role] > actor.rank) {
      refuse('role_not_allowed')
    }
    const holds = state.members.some(
      (m) =>
        m.orgId === org.id && m.status !== 'removed' && state.users.get(m.userId)?.email === email
    )
    if (holds) {
      refuse('already_member')
    }
    if (pendingInvites(org.id).some((i) => i.email === email)) {
      refuse('already_invited')
    }
    if (invite.role !== 'guest') {
      needSeat(org)
    }
    const row: FakeInvite = {
      id: randomUUID(),
      orgId: org.id,
      email,
      role: invite.role,
      makePrimaryOwner: invite.makePrimaryOwner ?? false,
      tokenHash: invite.tokenHash,
      status: 'pending',
      invitedBy: actor.type === 'user' ? actor.id : null,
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

  function target(org: FakeOrg, userId: string): FakeMember {
    const member = memberRow(org.id, userId)
    return member && member.status !== 'removed' ? member : refuse('member_not_found')
  }

  const label = (member: FakeMember) => state.users.get(member.userId)?.email ?? member.userId

  function setRoleCore(actor: Actor, org: FakeOrg, userId: string, role: OrgRole): FakeMember {
    const member = target(org, userId)
    if (ROLE_RANK[member.role] > actor.rank || ROLE_RANK[role] > actor.rank) {
      refuse('role_not_allowed')
    }
    if (member.role === role) {
      return member
    }
    if (role !== 'owner' && isLastOwner(member)) {
      refuse('last_owner')
    }
    if (role !== 'owner' && member.isPrimaryOwner) {
      refuse('primary_owner_protected')
    }
    if (member.status === 'active' && member.role === 'guest') {
      needSeat(org)
    }
    const before = { role: member.role }
    member.role = role
    log(
      actor,
      org.id,
      'member.role_changed',
      { type: 'member', id: userId, label: label(member) },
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
    const member = target(org, userId)
    if (ROLE_RANK[member.role] > actor.rank) {
      refuse('role_not_allowed')
    }
    if (member.status === status) {
      return member
    }
    if (status === 'active') {
      if (member.role !== 'guest') {
        needSeat(org)
      }
    } else {
      if (isLastOwner(member)) {
        refuse('last_owner')
      }
      if (member.isPrimaryOwner) {
        refuse('primary_owner_protected')
      }
    }
    const before = { status: member.status }
    member.status = status
    log(
      actor,
      org.id,
      STATUS_ACTION[status],
      { type: 'member', id: userId, label: label(member) },
      before,
      { status }
    )
    return member
  }

  // ---- the person's store

  const store: OrgStore = {
    async listMine(token) {
      const user = userOf(token)
      ensurePersonal(user)
      return state.members
        .filter((m) => m.userId === user.id && m.status === 'active')
        .map((m) => summary(state.orgs.get(m.orgId)!, m))
        .sort(
          (a, b) =>
            Number(b.kind === 'personal') - Number(a.kind === 'personal') ||
            a.name.localeCompare(b.name)
        )
    },

    async get(token, orgId) {
      const { org, member } = enter(token, orgId, {})
      return detail(org, member)
    },

    async getBySlug(token, slug) {
      const user = userOf(token)
      const org = [...state.orgs.values()].find((o) => o.slug === slug)
      const member = org ? memberRow(org.id, user.id) : undefined
      return org && member?.status === 'active' ? detail(org, member) : null
    },

    async rename(token, orgId, name, ctx) {
      const { org, member, actor } = enter(token, orgId, { write: true, manage: true }, ctx)
      const before = { name: org.name }
      org.name = name
      log(actor, org.id, 'org.renamed', { type: 'org', id: org.id, label: name }, before, { name })
      return detail(org, member)
    },

    async roster(token, orgId) {
      const { org, member, user } = enter(token, orgId, {})
      const all = rosterOf(org.id, ROLE_RANK[member.role] >= ROLE_RANK.admin)
      return member.role === 'guest'
        ? { members: all.members.filter((m) => m.userId === user.id), invites: [] }
        : all
    },

    async createInvite(token, orgId, invite, ctx) {
      const { org, actor } = enter(token, orgId, { write: true, manage: true }, ctx)
      return inviteOut(inviteCore(actor, org, invite))
    },

    async resendInvite(token, orgId, inviteId, fresh, ctx) {
      const { org, actor } = enter(token, orgId, { write: true, manage: true }, ctx)
      const invite = pendingInvites(org.id).find((i) => i.id === inviteId)
      if (!invite) {
        refuse('invite_not_found')
      }
      if (ROLE_RANK[invite.role] > actor.rank) {
        refuse('role_not_allowed')
      }
      invite.tokenHash = fresh.tokenHash
      invite.expiresAt = fresh.expiresAt
      invite.lastSentAt = now()
      invite.sendCount += 1
      log(
        actor,
        org.id,
        'invite.resent',
        { type: 'invite', id: invite.id, label: invite.email },
        null,
        null
      )
      return inviteOut(invite)
    },

    async revokeInvite(token, orgId, inviteId, ctx) {
      const { org, actor } = enter(token, orgId, { write: true, manage: true }, ctx)
      const invite = pendingInvites(org.id).find((i) => i.id === inviteId)
      if (!invite) {
        refuse('invite_not_found')
      }
      if (ROLE_RANK[invite.role] > actor.rank) {
        refuse('role_not_allowed')
      }
      invite.status = 'revoked'
      log(
        actor,
        org.id,
        'invite.revoked',
        { type: 'invite', id: invite.id, label: invite.email },
        null,
        null
      )
    },

    async acceptInvite(token, tokenHash, ctx) {
      const user = userOf(token)
      expireStale()
      const invite = state.invites.find((i) => i.tokenHash === tokenHash && i.status === 'pending')
      const org = invite ? state.orgs.get(invite.orgId) : undefined
      if (!invite || !org) {
        refuse('invite_not_found')
      }
      if (invite.email !== user.email) {
        refuse('invite_email_mismatch')
      }
      if (org.status !== 'active') {
        refuse('org_suspended')
      }
      let member = memberRow(org.id, user.id)
      if (member && member.status !== 'removed') {
        refuse('already_member')
      }
      const primary =
        invite.makePrimaryOwner &&
        !state.members.some((m) => m.orgId === org.id && m.isPrimaryOwner)
      if (member) {
        Object.assign(member, { role: invite.role, status: 'active', isPrimaryOwner: primary })
      } else {
        member = {
          orgId: org.id,
          userId: user.id,
          role: invite.role,
          isPrimaryOwner: primary,
          status: 'active',
          provisionedBy: invite.invitedByStaff ? 'staff' : 'invite',
          joinedAt: now()
        }
        state.members.push(member)
      }
      invite.status = 'accepted'
      invite.acceptedBy = user.id
      log(
        { type: 'user', id: user.id, email: user.email, rank: ROLE_RANK[invite.role], ctx },
        org.id,
        'member.joined',
        { type: 'member', id: user.id, label: user.email },
        null,
        { role: invite.role }
      )
      return summary(org, member)
    },

    async setMemberRole(token, orgId, userId, role, ctx) {
      const { org, actor } = enter(token, orgId, { write: true, manage: true }, ctx)
      return memberOut(setRoleCore(actor, org, userId, role))
    },

    async setMemberStatus(token, orgId, userId, status, ctx) {
      const { org, actor } = enter(token, orgId, { write: true, manage: true }, ctx)
      return memberOut(setStatusCore(actor, org, userId, status))
    },

    async leave(token, orgId, ctx) {
      const { org, member, actor, user } = enter(token, orgId, { write: true }, ctx)
      if (isLastOwner(member)) {
        refuse('last_owner')
      }
      if (member.isPrimaryOwner) {
        refuse('primary_owner_protected')
      }
      member.status = 'removed'
      log(
        actor,
        org.id,
        'member.left',
        { type: 'member', id: user.id, label: user.email },
        { status: 'active' },
        { status: 'removed' }
      )
    },

    async transferPrimaryOwner(token, orgId, toUserId, ctx) {
      const { org, member, actor } = enter(token, orgId, { write: true }, ctx)
      if (!member.isPrimaryOwner) {
        refuse('forbidden')
      }
      const next = memberRow(org.id, toUserId)
      if (!next || next.status !== 'active') {
        refuse('member_not_found')
      }
      if (next === member) {
        return
      }
      if (next.role === 'guest') {
        needSeat(org)
      }
      member.isPrimaryOwner = false
      next.isPrimaryOwner = true
      next.role = 'owner'
      log(
        actor,
        org.id,
        'org.primary_owner_transferred',
        { type: 'member', id: toUserId, label: label(next) },
        { primaryOwner: actor.email },
        { primaryOwner: label(next) }
      )
    },

    async supportAccess(token, orgId) {
      const { org } = enter(token, orgId, { team: true, manage: true })
      const grant = liveGrant(org.id)
      return grant ? grantOut(grant) : null
    },

    async grantSupportAccess(token, orgId, grant, ctx) {
      const { org, actor } = enter(token, orgId, { write: true, manage: true }, ctx)
      if (!SUPPORT_ACCESS_HOURS.includes(grant.hours) || grant.reason.length > 500) {
        refuse('invalid_request')
      }
      const current = liveGrant(org.id)
      if (current) {
        current.revokedAt = now()
      }
      const row: FakeGrant = {
        id: randomUUID(),
        orgId: org.id,
        grantedByEmail: actor.email,
        reason: grant.reason || null,
        startsAt: now(),
        expiresAt: now() + grant.hours * 3_600_000,
        revokedAt: null
      }
      state.grants.push(row)
      log(
        actor,
        org.id,
        'support_access.granted',
        { type: 'org', id: org.id, label: org.name },
        null,
        { hours: grant.hours, expiresAt: iso(row.expiresAt) }
      )
      return grantOut(row)
    },

    async revokeSupportAccess(token, orgId, ctx) {
      const { org, actor } = enter(token, orgId, { write: true, manage: true }, ctx)
      const current = liveGrant(org.id)
      if (!current) {
        return
      }
      current.revokedAt = now()
      log(
        actor,
        org.id,
        'support_access.revoked',
        { type: 'org', id: org.id, label: org.name },
        null,
        null
      )
    },

    async audit(token, orgId, page) {
      const { org } = enter(token, orgId, { manage: true })
      return auditPage(org.id, page.limit, page.beforeId)
    }
  }

  // ---- the staff console's store

  function staffRow(org: FakeOrg): StaffOrgRow {
    const rows = state.members.filter((m) => m.orgId === org.id && m.status === 'active')
    const primary = rows.find((m) => m.isPrimaryOwner)
    const grant = liveGrant(org.id)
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
      primaryOwnerEmail: primary ? label(primary) : null,
      pendingOwnerEmail: primary
        ? null
        : (pendingInvites(org.id).find((i) => i.makePrimaryOwner)?.email ?? null),
      supportAccessUntil: grant ? iso(grant.expiresAt) : null,
      createdAt: iso(org.createdAt)
    }
  }

  function staffDetail(org: FakeOrg): StaffOrgDetail {
    const grant = liveGrant(org.id)
    return {
      ...staffRow(org),
      seats: seatUsage(org),
      billingEmail: org.billingEmail,
      notes: org.notes,
      limits: limitsOf(org),
      roster: rosterOf(org.id, true),
      supportGrant: grant ? grantOut(grant) : null,
      recentAudit: auditPage(org.id, 20)
    }
  }

  const staff: StaffOrgStore = {
    async plans() {
      return PLANS.map((plan) => ({ ...plan, limits: { ...plan.limits } }))
    },

    async list(search, limit, offset) {
      const needle = search.trim().toLowerCase()
      const rows = [...state.orgs.values()]
        .filter((org) => org.kind === 'team')
        .map(staffRow)
        .filter(
          (row) =>
            !needle ||
            [row.name, row.slug, row.primaryOwnerEmail ?? '', row.pendingOwnerEmail ?? ''].some(
              (text) => text.toLowerCase().includes(needle)
            )
        )
        .sort((a, b) => a.name.localeCompare(b.name))
      return { total: rows.length, orgs: rows.slice(offset, offset + limit) }
    },

    async get(orgId) {
      const org = state.orgs.get(orgId)
      return org && org.kind === 'team' ? staffDetail(org) : null
    },

    async create(by, input) {
      if ([...state.orgs.values()].some((org) => org.slug === input.slug)) {
        refuse('slug_taken')
      }
      const plan = PLANS.find((p) => p.key === input.planKey)
      if (
        !plan ||
        plan.kind !== 'team' ||
        !Number.isInteger(input.seatLimit) ||
        input.seatLimit < 1
      ) {
        refuse('invalid_request')
      }
      const org: FakeOrg = {
        id: randomUUID(),
        kind: 'team',
        name: input.name,
        slug: input.slug,
        status: 'active',
        planKey: input.planKey,
        seatLimit: input.seatLimit,
        billingEmail: input.billingEmail ?? null,
        notes: input.notes ?? null,
        createdAt: now()
      }
      state.orgs.set(org.id, org)
      const { actor } = staffEnter(by, org.id, false)
      log(actor, org.id, 'org.created', { type: 'org', id: org.id, label: org.name }, null, {
        seatLimit: org.seatLimit,
        planKey: org.planKey
      })
      inviteCore(actor, org, {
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
      if (changes.seatLimit !== undefined) {
        if (!Number.isInteger(changes.seatLimit) || changes.seatLimit < 1) {
          refuse('invalid_request')
        }
        if (changes.seatLimit < seatUsage(org).used) {
          refuse('seats_below_usage')
        }
      }
      if (changes.planKey !== undefined && !PLANS.some((p) => p.key === changes.planKey)) {
        refuse('invalid_request')
      }
      const before = { name: org.name, planKey: org.planKey, seatLimit: org.seatLimit }
      if (changes.name !== undefined) org.name = changes.name
      if (changes.planKey !== undefined) org.planKey = changes.planKey
      if (changes.seatLimit !== undefined) org.seatLimit = changes.seatLimit
      if (changes.billingEmail !== undefined) org.billingEmail = changes.billingEmail
      if (changes.notes !== undefined) org.notes = changes.notes
      // Notes and the billing contact are staff only, so they stay out of the company's log.
      log(actor, org.id, 'org.updated', { type: 'org', id: org.id, label: org.name }, before, {
        name: org.name,
        planKey: org.planKey,
        seatLimit: org.seatLimit
      })
      return staffDetail(org)
    },

    async setStatus(by, orgId, status) {
      const { org, actor } = staffEnter(by, orgId, false)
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
      return staffDetail(org)
    },

    async inviteOwner(by, orgId, invite) {
      const { org, actor } = staffEnter(by, orgId, false)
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
      expireStale()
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
        status: invite.status,
        expiresAt: iso(invite.expiresAt)
      }
    }
  }

  // ---- seeding

  function addUser(input: { id?: string; email: string; name?: string | null }): FakeUser {
    const user = {
      id: input.id ?? randomUUID(),
      email: input.email.trim().toLowerCase(),
      name: input.name ?? null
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
