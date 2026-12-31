// The provider account one chat runs on in place of its computer's active one. A pick travels as a
// chat option, `claude:<account id>`; the host keeps it on the chat, never with the provider's options.
import {
  ORDERED_ACCOUNT_PROVIDERS,
  type OrderedAccountProvider
} from '../../../agent-accounts/provider-account-order'
import { isRecord } from '../../../validation/record'

export const AGENT_CHAT_ACCOUNT_OPTION_ID = 'providerAccount'

/** A chat's own account per provider; null is the CLI's own login, absent follows the computer. */
export type AgentChatAccounts = Partial<Record<OrderedAccountProvider, string | null>>

export type AgentChatAccountPick = {
  provider: OrderedAccountProvider
  /** Null is the CLI's own login; undefined follows the computer. */
  accountId: string | null | undefined
}

/** What a chat's account row shows. A colleague's chat follows the colleague's own account. */
export type AgentChatAccountState = {
  /** The agent the chat runs on, which names the account in use among `accounts`. */
  agent: string
  accounts: AgentChatAccounts
  botId: string | null
  /** False where a chat can only follow its computer: in WSL, or on a machine reached over SSH. */
  offered: boolean
}

const FOLLOW = 'default'
const CLI_LOGIN = 'system'
const MAX_ACCOUNT_ID_LENGTH = 200

const isAccountId = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  value.length <= MAX_ACCOUNT_ID_LENGTH &&
  !value.includes('\0')

export function encodeAgentChatAccount({ provider, accountId }: AgentChatAccountPick): string {
  return `${provider}:${accountId === undefined ? FOLLOW : (accountId ?? CLI_LOGIN)}`
}

export function decodeAgentChatAccount(value: string | undefined): AgentChatAccountPick | null {
  const split = value?.indexOf(':') ?? -1
  if (value === undefined || split < 0) {
    return null
  }
  const provider = ORDERED_ACCOUNT_PROVIDERS.find((name) => name === value.slice(0, split))
  const account = value.slice(split + 1)
  if (!provider || !isAccountId(account)) {
    return null
  }
  return {
    provider,
    accountId: account === FOLLOW ? undefined : account === CLI_LOGIN ? null : account
  }
}

/** The chat's accounts once `pick` is made; undefined when none is left. */
export function withAgentChatAccount(
  accounts: AgentChatAccounts | undefined,
  { provider, accountId }: AgentChatAccountPick
): AgentChatAccounts | undefined {
  const { [provider]: _previous, ...rest } = accounts ?? {}
  const next: AgentChatAccounts =
    accountId === undefined ? rest : { ...rest, [provider]: accountId }
  return Object.keys(next).length > 0 ? next : undefined
}

export function isAgentChatAccounts(value: unknown): value is AgentChatAccounts {
  return (
    isRecord(value) &&
    Object.entries(value).every(
      ([provider, id]) =>
        ORDERED_ACCOUNT_PROVIDERS.some((name) => name === provider) &&
        (id === null || isAccountId(id))
    )
  )
}

/** A record's account on `provider`, as the option a create carries; empty when it has none. */
export function agentChatAccountOption(
  accounts: unknown,
  provider: string
): Record<string, string> {
  const name = ORDERED_ACCOUNT_PROVIDERS.find((known) => known === provider)
  const accountId = name && isAgentChatAccounts(accounts) ? accounts[name] : undefined
  return name && accountId !== undefined
    ? { [AGENT_CHAT_ACCOUNT_OPTION_ID]: encodeAgentChatAccount({ provider: name, accountId }) }
    : {}
}

/** Whether a launch asks for an account, in either set of options. */
export function namesChatAccount(launch: {
  sessionOptions?: Readonly<Record<string, unknown>>
  chatOptions?: Readonly<Record<string, unknown>>
}): boolean {
  return [launch.sessionOptions, launch.chatOptions].some(
    (options) => options?.[AGENT_CHAT_ACCOUNT_OPTION_ID] !== undefined
  )
}

/** Launch options as the provider knows them, which never include the account. */
export function withoutAgentChatAccount(
  options: Readonly<Record<string, string>>
): Readonly<Record<string, string>> {
  if (options[AGENT_CHAT_ACCOUNT_OPTION_ID] === undefined) {
    return options
  }
  const { [AGENT_CHAT_ACCOUNT_OPTION_ID]: _account, ...rest } = options
  return rest
}
