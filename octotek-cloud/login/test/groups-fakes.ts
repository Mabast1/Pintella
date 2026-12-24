import { randomUUID } from 'node:crypto'
import {
  OrgError,
  ROLE_RANK,
  type GroupStore,
  type OrgErrorCode,
  type OrgGroup
} from '../src/orgs/types'
import type { OrgFakes } from './orgs-fakes'

type Row = {
  id: string
  orgId: string
  name: string
  description: string
  userIds: string[]
  /** Knowledge shares that name the group; deleting the group removes them. */
  grants: number
  createdAt: number
  updatedAt: number
}

function refuse(code: OrgErrorCode): never {
  throw new OrgError(code)
}

/** Stands in for the octotek_org_group_* functions, on top of the people and members of the org fakes. */
export function createGroupFakes(fakes: OrgFakes) {
  const rows: Row[] = []
  const { state, now } = fakes
  const iso = (at: number) => new Date(at).toISOString()
  const active = (orgId: string, userId: string) =>
    state.members.find((m) => m.orgId === orgId && m.userId === userId && m.status === 'active')

  function actor(token: string, orgId: string, change: boolean) {
    const user = state.users.get(state.tokens.get(token) ?? '') ?? refuse('not_signed_in')
    const org = state.orgs.get(orgId)
    const member = active(orgId, user.id)
    if (!org || !member) refuse('org_not_found')
    if (org.kind === 'personal') refuse('personal_org')
    if (change && ROLE_RANK[member.role] < ROLE_RANK.admin) refuse('forbidden')
    if (change && org.status !== 'active') refuse('org_suspended')
    return { id: user.id, rank: ROLE_RANK[member.role] }
  }

  function view(row: Row, self: string, withMembers: boolean): OrgGroup {
    const members = row.userIds.filter((id) => active(row.orgId, id))
    return {
      id: row.id,
      orgId: row.orgId,
      name: row.name,
      description: row.description,
      memberCount: members.length,
      mine: row.userIds.includes(self),
      members: withMembers
        ? members
            .map((id) => {
              const user = state.users.get(id)
              return {
                userId: id,
                email: user?.email ?? '',
                name: user?.name ?? null,
                role: active(row.orgId, id)!.role
              }
            })
            .sort((a, b) => a.email.localeCompare(b.email))
        : null,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt)
    }
  }

  const find = (orgId: string, groupId: string) =>
    rows.find((row) => row.orgId === orgId && row.id === groupId) ?? refuse('group_not_found')
  const taken = (orgId: string, name: string, except?: string) =>
    rows.some(
      (row) =>
        row.orgId === orgId && row.id !== except && row.name.toLowerCase() === name.toLowerCase()
    )

  const store: GroupStore = {
    async list(token, orgId) {
      const a = actor(token, orgId, false)
      return rows
        .filter((row) => row.orgId === orgId && (a.rank >= 1 || row.userIds.includes(a.id)))
        .sort((x, y) => x.name.toLowerCase().localeCompare(y.name.toLowerCase()))
        .map((row) => view(row, a.id, a.rank >= 2))
    },
    async create(token, orgId, group) {
      const a = actor(token, orgId, true)
      if (rows.filter((row) => row.orgId === orgId).length >= 200) refuse('limit_reached')
      if (taken(orgId, group.name)) refuse('name_taken')
      const row: Row = {
        id: randomUUID(),
        orgId,
        name: group.name,
        description: group.description ?? '',
        userIds: [],
        grants: 0,
        createdAt: now(),
        updatedAt: now()
      }
      rows.push(row)
      return view(row, a.id, true)
    },
    async update(token, orgId, groupId, changes) {
      const a = actor(token, orgId, true)
      const row = find(orgId, groupId)
      const name = changes.name ?? row.name
      if (taken(orgId, name, row.id)) refuse('name_taken')
      Object.assign(row, { name, description: changes.description ?? row.description })
      row.updatedAt = now()
      return view(row, a.id, true)
    },
    async remove(token, orgId, groupId) {
      actor(token, orgId, true)
      const row = find(orgId, groupId)
      rows.splice(rows.indexOf(row), 1)
      return { deleted: true, grantsRemoved: row.grants }
    },
    async addMembers(token, orgId, groupId, userIds) {
      const a = actor(token, orgId, true)
      const row = find(orgId, groupId)
      if (!userIds.every((id) => active(orgId, id))) refuse('member_not_found')
      const fresh = userIds.filter((id) => !row.userIds.includes(id))
      if (row.userIds.length + fresh.length > 1000) refuse('limit_reached')
      row.userIds.push(...fresh)
      return { group: view(row, a.id, true), added: fresh.length }
    },
    async removeMembers(token, orgId, groupId, userIds) {
      const a = actor(token, orgId, true)
      const row = find(orgId, groupId)
      const before = row.userIds.length
      row.userIds = row.userIds.filter((id) => !userIds.includes(id))
      return { group: view(row, a.id, true), removed: before - row.userIds.length }
    }
  }

  return { store, rows }
}
