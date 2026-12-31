// The account row for an agent about to open: only chats take an account, so only they are asked.
import { useBotAgentAccounts } from '@/components/bots/chats/use-bot-agent-accounts'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostHas } from '@/lib/bot-host-status'
import { AGENT_SESSION_CHAT_ACCOUNT_RUNTIME_CAPABILITY } from '#shared/agent-session/capabilities/agent-session-runtime-capabilities'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '#shared/agent-launch/picker/agent-launch-picker'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId
} from '#shared/execution-host/execution-host'
import type { AgentPickerAccounts } from './AgentPickerAccounts'

/** `onDraft` takes the draft with the account picked; without it the picker offers none. */
export function useNewChatAccounts(
  entry: AgentPickerEntry,
  draft: AgentPickerDraft,
  onDraft: ((next: AgentPickerDraft) => void) | undefined
): AgentPickerAccounts | undefined {
  const t = useTranslate()
  const host = parseRoutableExecutionHostId(
    entry.rows.find((row) => row.executionHostId)?.executionHostId ??
      entry.draftTarget?.executionHostId ??
      LOCAL_EXECUTION_HOST_ID
  )
  // A machine reached over SSH signs its agents in itself, so none of these accounts are there.
  const hostId = host && host.kind !== 'ssh' ? host.id : null
  const supported = useBotHostHas(
    hostId ?? LOCAL_EXECUTION_HOST_ID,
    AGENT_SESSION_CHAT_ACCOUNT_RUNTIME_CAPABILITY
  )
  const offered =
    onDraft !== undefined &&
    hostId !== null &&
    supported &&
    entry.surfaces.includes('chat') &&
    !entry.textGeneration &&
    !entry.keptSetup
  const { provider, accountId } = draft.account ?? {}
  const providerAccount = provider && accountId !== undefined ? { provider, accountId } : undefined
  const accounts = useBotAgentAccounts(
    {
      agent: entry.agent,
      hostId: hostId ?? LOCAL_EXECUTION_HOST_ID,
      providerAccount
    },
    offered
      ? (account) => {
          const { account: _previous, ...rest } = draft
          onDraft(account ? { ...rest, account } : rest)
        }
      : undefined
  )
  return (
    accounts && {
      ...accounts,
      note: t(
        'agentPicker.accountChatOnly',
        'Only this chat uses it. Terminals stay on the computer’s active account.'
      )
    }
  )
}
