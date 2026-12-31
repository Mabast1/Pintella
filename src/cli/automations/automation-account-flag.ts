// `--account` on a project automation: its runs open as chats on that account.
import { AGENT_SESSION_CHAT_ACCOUNT_RUNTIME_CAPABILITY } from '#shared/agent-session/capabilities/agent-session-runtime-capabilities'
import {
  AGENT_CHAT_ACCOUNT_OPTION_ID,
  encodeAgentChatAccount
} from '#shared/agent-session/options/accounts/agent-chat-account'
import { hasExtraAgentArgs } from '#shared/agent-launch/startup/automation-extra-agent-args'
import { AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY } from '#shared/automations/automation-runtime-capabilities'
import type { AutomationLaunchSetupPatch } from '#shared/automations/launch/automation-launch-types'
import { readAccountPick } from '../accounts/provider-account-flag'
import type { HandlerContext } from '../dispatch/dispatch'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import { readAutomationHostCapabilities } from './automation-host-support'

/** Read on the host that keeps the automation: the accounts it can name are saved there. */
export type AutomationAccountPatch = (
  client: RuntimeClient,
  saved: { agentId: string; extraAgentArgs?: string; reuseSession?: boolean }
) => Promise<AutomationLaunchSetupPatch | undefined>

export function getAutomationAccountPatch(ctx: HandlerContext): AutomationAccountPatch {
  return async (client, saved) => {
    if (!ctx.flags.has('account')) {
      return undefined
    }
    if (hasExtraAgentArgs(saved.extraAgentArgs)) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--account makes each run a chat, and a chat takes no extra agent arguments. Clear them first with --extra-agent-args=.'
      )
    }
    const capabilities = await readAutomationHostCapabilities(client)
    if (
      !capabilities.includes(AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY) ||
      !capabilities.includes(AGENT_SESSION_CHAT_ACCOUNT_RUNTIME_CAPABILITY)
    ) {
      throw new RuntimeClientError(
        'incompatible_runtime',
        'This Orca host cannot give an automation its own account. Update Orca on that host, or omit --account.'
      )
    }
    const pick = await readAccountPick({ ...ctx, client }, saved.agentId, 'automations')
    if (!pick) {
      return { choices: { options: { [AGENT_CHAT_ACCOUNT_OPTION_ID]: null } } }
    }
    if (saved.reuseSession) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--account needs a fresh session for each run. Add --fresh-session, or leave out --reuse-session.'
      )
    }
    return {
      surface: 'chat',
      choices: { options: { [AGENT_CHAT_ACCOUNT_OPTION_ID]: encodeAgentChatAccount(pick) } }
    }
  }
}
