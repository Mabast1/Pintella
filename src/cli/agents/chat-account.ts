import {
  encodeAgentChatAccount,
  type AgentChatAccountPick,
  type AgentChatAccountState,
  AGENT_CHAT_ACCOUNT_OPTION_ID
} from '#shared/agent-session/options/accounts/agent-chat-account'
import { AGENT_SESSION_CHAT_ACCOUNT_RUNTIME_CAPABILITY } from '#shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { isAccountProvider } from '#shared/bots/settings/bot-provider-account'
import { readAccountPick } from '../accounts/provider-account-flag'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import type { CliAgentLaunch } from './agent-launch-request'

export const CHAT_ACCOUNT_HOST_UPDATE_REQUIRED =
  'This Orca host cannot give a chat its own account. Update Orca on that host, or omit --account.'

/** `--account` for a chat on `agent`; undefined when it wasn't passed. */
export async function readChatAccountPick(
  ctx: HandlerContext,
  agent: string
): Promise<AgentChatAccountPick | undefined> {
  const pick = await readAccountPick(ctx, agent, 'chats')
  if (pick === undefined) {
    return undefined
  }
  if (pick) {
    return pick
  }
  if (!isAccountProvider(agent)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Only chats on claude or codex have an account; this one runs on ${agent}.`
    )
  }
  return { provider: agent, accountId: undefined }
}

/** The launch with `--account` on it. Naming an account asks for a chat: a terminal has none. */
export async function withChatAccountFlag(
  ctx: HandlerContext,
  launch: CliAgentLaunch,
  capabilities: readonly string[]
): Promise<CliAgentLaunch> {
  if (!ctx.flags.has('account')) {
    return launch
  }
  if (launch.surface === 'terminal') {
    throw new RuntimeClientError(
      'invalid_argument',
      '--account is only for a chat: a terminal runs on the active account of its computer. Drop --surface terminal or --account.'
    )
  }
  if (!capabilities.includes(AGENT_SESSION_CHAT_ACCOUNT_RUNTIME_CAPABILITY)) {
    throw new RuntimeClientError('incompatible_runtime', CHAT_ACCOUNT_HOST_UPDATE_REQUIRED)
  }
  const pick = await readChatAccountPick(ctx, launch.agent)
  return pick === undefined
    ? launch
    : {
        ...launch,
        surface: 'chat',
        // Not `chatOptions`: those replace the saved defaults of the model the chat opens on.
        sessionOptions: {
          ...launch.sessionOptions,
          [AGENT_CHAT_ACCOUNT_OPTION_ID]: encodeAgentChatAccount(pick)
        }
      }
}

export function formatChatAccount({ agent, accounts, botId, offered }: AgentChatAccountState) {
  if (!isAccountProvider(agent)) {
    return `account: none to choose; this chat runs on ${agent}`
  }
  if (botId !== null) {
    return "account: the bot's own; see `orca bot list` and change it with `orca bot set --account`"
  }
  const accountId = accounts[agent]
  if (!offered || accountId === undefined) {
    return `account: default (the active ${agent} account of its computer)`
  }
  return accountId === null
    ? `account: system (the ${agent} CLI's own login)`
    : `account: ${accountId}`
}
