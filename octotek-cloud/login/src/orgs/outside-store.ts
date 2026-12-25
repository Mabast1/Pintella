import type { LoginConfig } from '../config'
import { isLegacyJwtKey } from '../supabase'
import { callRpc } from './supabase-store'
import type {
  OutsideAccess,
  OutsideSignIn,
  OutsideStore,
  SourceView,
  StaffOutsideRequest,
  StaffOutsideState,
  StaffOutsideStore
} from './types'

type Args = Record<string, unknown>

/** With the person's own access token: the database checks what they may see and do. */
export function createSupabaseOutsideStore(
  config: LoginConfig,
  fetchImpl: typeof fetch = fetch
): OutsideStore {
  const rpc = <T>(accessToken: string, name: string, args: Args): Promise<T> =>
    callRpc(
      fetchImpl,
      `${config.supabaseUrl}/rest/v1/rpc/octotek_kb_${name}`,
      {
        apikey: config.supabaseAnonKey,
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json'
      },
      args,
      true
    ) as Promise<T>

  return {
    get: (token, orgId) => rpc<OutsideAccess>(token, 'outside_get', { p_org: orgId }),
    ask: (token, orgId, note, ctx) =>
      rpc<OutsideAccess>(token, 'outside_ask', {
        p_org: orgId,
        p_note: note || null,
        p_context: ctx ?? null
      }),
    update: (token, orgId, change, ctx) =>
      rpc<OutsideAccess>(token, 'outside_update', {
        p_org: orgId,
        p_on: change.on,
        p_local: change.local,
        p_keep_out: change.keepOut,
        p_let_in: change.letIn,
        p_context: ctx ?? null
      }),
    disconnect: (token, orgId, connectionId, ctx) =>
      rpc<OutsideAccess>(token, 'outside_disconnect', {
        p_org: orgId,
        p_connection: connectionId,
        p_context: ctx ?? null
      }),
    unblock: (token, orgId, userId, ctx) =>
      rpc<OutsideAccess>(token, 'outside_unblock', {
        p_org: orgId,
        p_user: userId,
        p_context: ctx ?? null
      }),
    signIn: (token, signInId) =>
      rpc<OutsideSignIn>(token, 'outside_sign_in', { p_sign_in: signInId }),
    async approve(token, signInId, codeHash) {
      await rpc(token, 'outside_approve', { p_sign_in: signInId, p_code_hash: codeHash })
    },
    source: (token, orgId, itemId, at) =>
      rpc<SourceView>(token, 'section_read', {
        p_org: orgId,
        p_item: itemId,
        p_chunk_index: at,
        p_before: 1,
        p_after: 3,
        p_via: 'console'
      })
  }
}

/** With the secret key; the switch names the staff member who used it. */
export function createSupabaseStaffOutsideStore(
  config: LoginConfig,
  fetchImpl: typeof fetch = fetch
): StaffOutsideStore {
  const headers: Record<string, string> = {
    apikey: config.supabaseServiceRoleKey,
    ...(isLegacyJwtKey(config.supabaseServiceRoleKey)
      ? { authorization: `Bearer ${config.supabaseServiceRoleKey}` }
      : {}),
    'content-type': 'application/json'
  }
  const rpc = <T>(name: string, args: Args): Promise<T> =>
    callRpc(
      fetchImpl,
      `${config.supabaseUrl}/rest/v1/rpc/octotek_staff_outside_${name}`,
      headers,
      args,
      false
    ) as Promise<T>

  return {
    get: (orgId) => rpc<StaffOutsideState | null>('get', { p_org: orgId }),
    async requests() {
      return (await rpc<StaffOutsideRequest[] | null>('requests', {})) ?? []
    },
    set: (staff, orgId, on) =>
      rpc<StaffOutsideState>('set', {
        p_staff_user: staff.userId,
        p_staff_email: staff.email,
        p_org: orgId,
        p_on: on
      })
  }
}
