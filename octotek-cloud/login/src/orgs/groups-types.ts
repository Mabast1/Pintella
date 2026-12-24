// Groups of an organization: the contract with migration 0008. Re-exported by ./types.
import type { OrgRole, RequestContext } from './types'

export type GroupMember = { userId: string; email: string; name: string | null; role: OrgRole }

/** A named set of people in one organization. Knowledge folders and files can be shared with it. */
export type OrgGroup = {
  id: string
  orgId: string
  name: string
  description: string
  /** Someone suspended or removed from the organization leaves every group at once. */
  memberCount: number
  /** Whether the caller is in it. */
  mine: boolean
  /** Owners and admins get the people; everyone else gets null. */
  members: GroupMember[] | null
  createdAt: string
  updatedAt: string
}

/**
 * Groups, called as the signed-in person like OrgStore. Changes need an owner or admin; a
 * Personal space has no groups (personal_org).
 */
export interface GroupStore {
  /** By name. Guests get only the groups they are in. */
  list(accessToken: string, orgId: string): Promise<OrgGroup[]>
  create(
    accessToken: string,
    orgId: string,
    group: { name: string; description?: string },
    ctx?: RequestContext
  ): Promise<OrgGroup>
  /** A field left out keeps its value. */
  update(
    accessToken: string,
    orgId: string,
    groupId: string,
    changes: { name?: string; description?: string },
    ctx?: RequestContext
  ): Promise<OrgGroup>
  /** Also removes every knowledge share that names the group; `grantsRemoved` counts them. */
  remove(
    accessToken: string,
    orgId: string,
    groupId: string,
    ctx?: RequestContext
  ): Promise<{ deleted: true; grantsRemoved: number }>
  /** Active members of the organization only (member_not_found otherwise). People already in are skipped. */
  addMembers(
    accessToken: string,
    orgId: string,
    groupId: string,
    userIds: string[],
    ctx?: RequestContext
  ): Promise<{ group: OrgGroup; added: number }>
  removeMembers(
    accessToken: string,
    orgId: string,
    groupId: string,
    userIds: string[],
    ctx?: RequestContext
  ): Promise<{ group: OrgGroup; removed: number }>
}
