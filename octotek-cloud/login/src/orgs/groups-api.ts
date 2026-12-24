import { OrgError, type GroupStore, type RequestContext } from './types'
import { parseGroupDescription, parseGroupName, parseUserIds } from './validate'

export const GROUPS_FLAG = 'octotek.groups'

type Call = { request: Request; token: string; ctx: RequestContext; ids: string[] }
type Methods = Partial<Record<string, (call: Call) => Promise<Response>>>
type Tools = {
  json(status: number, body: unknown): Response
  readBody(request: Request): Promise<Record<string, unknown>>
}

function invalid(): never {
  throw new OrgError('invalid_request')
}

/**
 * The group routes under /v1/orgs/:org/groups, as method tables for the organizations API.
 * `parts` is the path after the organization id; null when it is not a group route.
 */
export function groupRoutes(store: GroupStore, { json, readBody }: Tools) {
  const userIds = async (request: Request) =>
    parseUserIds((await readBody(request)).userIds) ?? invalid()

  const collection: Methods = {
    GET: async ({ token, ids }) => json(200, { groups: await store.list(token, ids[0]) }),
    POST: async ({ request, token, ids, ctx }) => {
      const body = await readBody(request)
      const name = parseGroupName(body.name) ?? invalid()
      const description =
        body.description == null ? '' : (parseGroupDescription(body.description) ?? invalid())
      return json(201, { group: await store.create(token, ids[0], { name, description }, ctx) })
    }
  }

  const one: Methods = {
    PATCH: async ({ request, token, ids, ctx }) => {
      const body = await readBody(request)
      const changes: { name?: string; description?: string } = {}
      if (body.name !== undefined) {
        changes.name = parseGroupName(body.name) ?? invalid()
      }
      if (body.description !== undefined) {
        changes.description = parseGroupDescription(body.description) ?? invalid()
      }
      if (changes.name === undefined && changes.description === undefined) {
        invalid()
      }
      return json(200, { group: await store.update(token, ids[0], ids[1], changes, ctx) })
    },
    DELETE: async ({ token, ids, ctx }) => json(200, await store.remove(token, ids[0], ids[1], ctx))
  }

  const add: Methods = {
    POST: async ({ request, token, ids, ctx }) =>
      json(200, await store.addMembers(token, ids[0], ids[1], await userIds(request), ctx))
  }

  const remove: Methods = {
    POST: async ({ request, token, ids, ctx }) =>
      json(200, await store.removeMembers(token, ids[0], ids[1], await userIds(request), ctx))
  }

  return (orgId: string, parts: string[]): { methods: Methods; ids: string[] } | null => {
    if (parts[0] !== 'groups') {
      return null
    }
    const [, groupId, members, verb] = parts
    if (parts.length === 1) {
      return { methods: collection, ids: [orgId] }
    }
    if (parts.length === 2) {
      return { methods: one, ids: [orgId, groupId] }
    }
    if (parts.length === 3 && members === 'members') {
      return { methods: add, ids: [orgId, groupId] }
    }
    if (parts.length === 4 && members === 'members' && verb === 'remove') {
      return { methods: remove, ids: [orgId, groupId] }
    }
    return null
  }
}
