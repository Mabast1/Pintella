// The provider account one chat runs on in place of its computer's active one. Only the owner's own
// clients and agents reach it: a teammate never picks whose account pays for a chat.

import { isAgentChatAccounts } from '#shared/agent-session/options/accounts/agent-chat-account'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import { isNativeLocalLocation } from '#shared/execution-host/execution-host'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import {
  ChatAccountParams,
  SetChatAccountParams
} from '#shared/rpc-contract/structured-agent-session/structured-agent-session-account-params'
import { requireSavedProviderAccount } from '../../../../../bots/settings/bot-provider-account-choice'
import {
  lineageLiveSession,
  readAgentSessionRecordStore
} from '../../../../orchestration/addressing/session-lineage/structured-session-lineage'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../../../core'
import { requireInstalledStructuredHost } from '../creation/structured-agent-session-gate'

async function chatRecord(ctx: RpcContext, named: string) {
  await requireInstalledStructuredHost(ctx, named)
  // `orca agent list` prints a chat's /clear root; the choice belongs to the session running it now.
  const store = readAgentSessionRecordStore()
  const sessionId = (store && lineageLiveSession(store, named)?.sessionId) ?? named
  const host = await requireInstalledStructuredHost(ctx, sessionId)
  const record = host.deps.store.getRecord(sessionId)
  if (!record) {
    throw new Error('agent_session_identity_required')
  }
  return { store: host.deps.store, record }
}

const accountState = (ctx: RpcContext, record: AgentSessionRecord) => ({
  agent: record.provider,
  accounts: isAgentChatAccounts(record.chatAccounts) ? record.chatAccounts : {},
  botId: ctx.runtime.parts.chatHost.accountSeats.botOf(record)?.id ?? null,
  offered: isNativeLocalLocation(record.location)
})

export const STRUCTURED_AGENT_SESSION_ACCOUNT_METHODS = [
  defineMethod({
    name: 'agentSession.account',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ChatAccountParams,
    handler: async (params, ctx): Promise<RpcResultByMethod['agentSession.account']> =>
      accountState(ctx, (await chatRecord(ctx, params.sessionId)).record)
  }),
  defineMethod({
    name: 'agentSession.setAccount',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: SetChatAccountParams,
    handler: async (
      { sessionId, provider, accountId },
      ctx
    ): Promise<RpcResultByMethod['agentSession.setAccount']> => {
      const { store, record } = await chatRecord(ctx, sessionId)
      const { botId, offered } = accountState(ctx, record)
      if (botId !== null) {
        throw new InvalidArgumentError(
          "This chat belongs to a bot, so it runs on the bot's account. Change it with `orca bot set --account`."
        )
      }
      if (!offered) {
        throw new InvalidArgumentError(
          'Only a chat that runs directly on this computer can have its own account.'
        )
      }
      if (accountId !== undefined) {
        const settings = ctx.runtime.parts.host.requireStore().getSettings()
        requireSavedProviderAccount({ provider, accountId }, settings, 'chat')
      }
      const updated = await store.updateRecord(record.sessionId, {
        kind: 'pick-account',
        pick: { provider, accountId },
        now: Date.now()
      })
      return accountState(ctx, updated ?? record)
    }
  })
]
