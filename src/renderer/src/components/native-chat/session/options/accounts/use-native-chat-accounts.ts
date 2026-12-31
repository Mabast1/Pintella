// The account row over a chat's models: the account this chat runs on, or its colleague's.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { AgentPickerAccounts } from '@/components/agent/AgentPickerAccounts'
import { useBotAgentAccounts } from '@/components/bots/chats/use-bot-agent-accounts'
import { updateBotReporting } from '@/components/bots/settings-view/bot-update-reporting'
import { useTranslate } from '@/i18n/use-translate'
import { agentSessionWriteFailureText } from '@/lib/agent-session/failure-text/agent-session-write-notice-text'
import { useHostBots } from '@/lib/bot-catalog'
import { useBotHostHas } from '@/lib/bot-host-status'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { AGENT_SESSION_CHAT_ACCOUNT_RUNTIME_CAPABILITY } from '#shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { agentSessionThrownFailure } from '#shared/agent-session/failures/agent-session-write-failure'
import type { AgentChatAccountState } from '#shared/agent-session/options/accounts/agent-chat-account'
import {
  isAccountProvider,
  type BotProviderAccountPick
} from '#shared/bots/settings/bot-provider-account'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'

const LOCAL_TARGET: RuntimeClientTarget = { kind: 'local' }

function useChatAccountState(
  target: RuntimeClientTarget,
  sessionId: string | undefined,
  enabled: boolean
) {
  const [state, setState] = useState<AgentChatAccountState | null>(null)
  // A read sent before a pick must not put the old account back.
  const latest = useRef(0)
  const load = useCallback(() => {
    if (!enabled || sessionId === undefined) {
      return
    }
    const read = ++latest.current
    callStructuredAgentSession(target, 'agentSession.account', { sessionId }).then(
      (next) => {
        if (latest.current === read) {
          setState(next)
        }
      },
      // The row stays away: a chat the host can't name yet has no account to show.
      (error: unknown) => console.warn('Failed to read the chat account:', error)
    )
  }, [target, sessionId, enabled])
  useEffect(() => {
    load()
    return () => {
      latest.current += 1
    }
  }, [load])
  const save = async (
    pick: BotProviderAccountPick | Pick<BotProviderAccountPick, 'provider'>
  ): Promise<void> => {
    if (sessionId === undefined) {
      return
    }
    const write = ++latest.current
    try {
      const next = await callStructuredAgentSession(target, 'agentSession.setAccount', {
        sessionId,
        ...pick
      })
      if (latest.current === write) {
        setState(next)
      }
    } catch (error) {
      const code = error instanceof RuntimeRpcCallError ? error.code : undefined
      toast.error(agentSessionWriteFailureText(agentSessionThrownFailure(error, code), 'option'))
      // An earlier pick may have been saved while this one was on its way.
      if (latest.current === write) {
        load()
      }
    }
  }
  return { state, save }
}

/** Undefined where the chat has no account to choose; the picker then looks as it does without one. */
export function useNativeChatAccounts(
  chat: { sessionId?: string; target?: RuntimeClientTarget },
  agent: string
): AgentPickerAccounts | undefined {
  const t = useTranslate()
  const { sessionId, target = LOCAL_TARGET } = chat
  const hostId = getRuntimeTargetHostId(target)
  const supported = useBotHostHas(hostId, AGENT_SESSION_CHAT_ACCOUNT_RUNTIME_CAPABILITY)
  const provider = isAccountProvider(agent) ? agent : null
  const { state, save } = useChatAccountState(target, sessionId, supported && provider !== null)
  const botId = state?.botId ?? null
  const bot = useHostBots(hostId, botId !== null).find((entry) => entry.id === botId)
  const accountId = provider ? state?.accounts[provider] : undefined
  const own = useMemo(
    () => (provider && accountId !== undefined ? { provider, accountId } : undefined),
    [provider, accountId]
  )
  const pickForBot =
    bot && !bot.shareViewer && bot.agent === agent
      ? (account: BotProviderAccountPick | null) =>
          void updateBotReporting(bot, { providerAccount: account })
      : undefined
  const pickForChat = provider
    ? (account: BotProviderAccountPick | null) => void save(account ?? { provider })
    : undefined
  const onPick = !state?.offered ? undefined : botId === null ? pickForChat : pickForBot
  const accounts = useBotAgentAccounts(
    { agent, hostId, providerAccount: botId === null ? own : bot?.providerAccount },
    onPick
  )
  return (
    accounts && {
      ...accounts,
      note: bot
        ? t('agentPicker.accountBot', 'All of {{name}}’s chats use it.', { name: bot.name })
        : t('agentPicker.accountThisChat', 'Only this chat uses it, from your next message.')
    }
  )
}
