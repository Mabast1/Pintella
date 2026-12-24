// Form actions of the Groups section of the organization console (/company/:slug/groups).
import type { GroupStore, OrgDetail, RequestContext } from './types'
import {
  FormError,
  GROUP_USERS_MAX,
  isUuid,
  parseGroupDescription,
  parseGroupName,
  parseUserIds
} from './validate'

type Done = { to: string; ok: string }
export type GroupAction = { back: string; run: () => Promise<Done> }

const members = (count: number) => `${count} ${count === 1 ? 'member' : 'members'}`

/** The action a posted form asks for; null when the path is not one. `parts` starts at the slug. */
export function groupAction(args: {
  groups: GroupStore
  token: string
  org: OrgDetail
  ctx: RequestContext
  form: URLSearchParams
  parts: string[]
}): GroupAction | null {
  const { groups, token, org, ctx, form, parts } = args
  const list = `/company/${org.slug}/groups`
  const [, , groupId, verb, memberVerb] = parts

  const fail = (message: string): never => {
    throw new FormError(message)
  }
  const nameAndDescription = () => {
    const name = parseGroupName(form.get('name'))
    const description = parseGroupDescription(form.get('description') ?? '')
    if (!name) throw new FormError('Enter a group name of up to 80 characters.')
    if (description === null) throw new FormError('Keep the description under 300 characters.')
    return { name, description }
  }
  const chosen = (nobody: string) => {
    const picked = form.getAll('userId')
    if (picked.length > GROUP_USERS_MAX) {
      throw new FormError(`Choose up to ${GROUP_USERS_MAX} people at a time.`)
    }
    return parseUserIds(picked) ?? fail(nobody)
  }

  if (parts.length === 2) {
    return {
      back: list,
      run: async () => {
        const group = await groups.create(token, org.id, nameAndDescription(), ctx)
        return { to: `${list}/${group.id}`, ok: `The group ${group.name} was created.` }
      }
    }
  }
  if (!isUuid(groupId)) return null
  const self = `${list}/${groupId}`
  if (parts.length === 4 && verb === 'update') {
    return {
      back: self,
      run: async () => {
        const group = await groups.update(token, org.id, groupId, nameAndDescription(), ctx)
        return { to: self, ok: `The group ${group.name} was saved.` }
      }
    }
  }
  if (parts.length === 4 && verb === 'delete') {
    return {
      back: self,
      run: async () => {
        const { grantsRemoved } = await groups.remove(token, org.id, groupId, ctx)
        const shares =
          grantsRemoved === 0
            ? 'It had no knowledge shares.'
            : grantsRemoved === 1
              ? 'Its 1 knowledge share was removed.'
              : `Its ${grantsRemoved} knowledge shares were removed.`
        return { to: list, ok: `The group was deleted. ${shares}` }
      }
    }
  }
  if (parts.length === 5 && verb === 'members' && memberVerb === 'add') {
    return {
      back: self,
      run: async () => {
        const userIds = chosen('Choose at least one person to add.')
        const { group, added } = await groups.addMembers(token, org.id, groupId, userIds, ctx)
        return {
          to: self,
          ok:
            added === 0
              ? `Those people were already in ${group.name}.`
              : `${members(added)} added to ${group.name}.`
        }
      }
    }
  }
  if (parts.length === 5 && verb === 'members' && memberVerb === 'remove') {
    return {
      back: self,
      run: async () => {
        const userIds = chosen('Choose who to remove.')
        const { group, removed } = await groups.removeMembers(token, org.id, groupId, userIds, ctx)
        return {
          to: self,
          ok:
            removed === 0
              ? `Nobody was removed from ${group.name}.`
              : `${members(removed)} removed from ${group.name}. Access they had only through this group ends now.`
        }
      }
    }
  }
  return null
}
