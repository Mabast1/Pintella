import {
  isAgentChatPermissionMode,
  type AgentChatPermissionMode
} from '#shared/agent-launch/permissions/agent-chat-permission-mode'
import type { AgentPickerDraft } from '#shared/agent-launch/picker/agent-launch-picker'
import type { BotAgent } from '#shared/bot-types'
import { botLaunchFromChoices, type BotLaunch } from '#shared/bots/chats/bot-launch'
import type { BotProviderAccount } from '#shared/bots/settings/bot-provider-account'

export type BotAgentSetup = {
  agent: BotAgent
  launch?: BotLaunch
  permissionMode?: AgentChatPermissionMode
  /** The provider account it runs on; absent, its computer's active one. */
  providerAccount?: BotProviderAccount
}

/** What a pick in the bot's picker keeps: the choices made, and nothing for what follows the defaults. */
export function botAgentSetupFromDraft(
  agent: BotAgent,
  draft: AgentPickerDraft,
  current: BotAgentSetup
): BotAgentSetup {
  const launch = botLaunchFromChoices(draft.choices)
  const { permissionMode } = draft.choices
  return {
    agent,
    ...(launch ? { launch } : {}),
    ...(isAgentChatPermissionMode(permissionMode) ? { permissionMode } : {}),
    // An account belongs to its agent, so another one starts without it.
    ...(agent === current.agent && current.providerAccount
      ? { providerAccount: current.providerAccount }
      : {})
  }
}

/** `value` back on its agent's chat defaults, or none when it already is. A permission the picker
 *  doesn't offer stays. */
export function botAgentSetupOnDefaults(
  value: BotAgentSetup,
  withPermission: boolean
): BotAgentSetup | undefined {
  if (!value.launch && !(withPermission && value.permissionMode)) {
    return undefined
  }
  return {
    agent: value.agent,
    ...(!withPermission && value.permissionMode ? { permissionMode: value.permissionMode } : {})
  }
}
