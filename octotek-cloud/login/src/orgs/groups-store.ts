import type { LoginConfig } from '../config'
import { callRpc } from './supabase-store'
import type { GroupStore, OrgGroup, RequestContext } from './types'

type Args = Record<string, unknown>

/** Groups, with the person's own access token: the database checks that they may manage them. */
export function createSupabaseGroupStore(
  config: LoginConfig,
  fetchImpl: typeof fetch = fetch
): GroupStore {
  const rpc = <T>(accessToken: string, name: string, args: Args): Promise<T> =>
    callRpc(
      fetchImpl,
      `${config.supabaseUrl}/rest/v1/rpc/octotek_org_group_${name}`,
      {
        apikey: config.supabaseAnonKey,
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json'
      },
      args,
      true
    ) as Promise<T>
  const context = (ctx?: RequestContext): RequestContext | null => ctx ?? null

  return {
    async list(accessToken, orgId) {
      return (await rpc<OrgGroup[] | null>(accessToken, 'list', { p_org: orgId })) ?? []
    },
    create: (accessToken, orgId, group, ctx) =>
      rpc<OrgGroup>(accessToken, 'create', {
        p_org: orgId,
        p_name: group.name,
        p_description: group.description ?? null,
        p_context: context(ctx)
      }),
    update: (accessToken, orgId, groupId, changes, ctx) =>
      rpc<OrgGroup>(accessToken, 'update', {
        p_org: orgId,
        p_group: groupId,
        p_name: changes.name ?? null,
        p_description: changes.description ?? null,
        p_context: context(ctx)
      }),
    remove: (accessToken, orgId, groupId, ctx) =>
      rpc(accessToken, 'delete', { p_org: orgId, p_group: groupId, p_context: context(ctx) }),
    async addMembers(accessToken, orgId, groupId, userIds, ctx) {
      const { added, ...group } = await rpc<OrgGroup & { added: number }>(
        accessToken,
        'members_add',
        { p_org: orgId, p_group: groupId, p_users: userIds, p_context: context(ctx) }
      )
      return { group, added }
    },
    async removeMembers(accessToken, orgId, groupId, userIds, ctx) {
      const { removed, ...group } = await rpc<OrgGroup & { removed: number }>(
        accessToken,
        'members_remove',
        { p_org: orgId, p_group: groupId, p_users: userIds, p_context: context(ctx) }
      )
      return { group, removed }
    }
  }
}
