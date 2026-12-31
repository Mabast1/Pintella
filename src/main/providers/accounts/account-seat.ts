// The account one owner's chats run on in place of the host's active one.
import type { OrderedAccountProvider } from '#shared/agent-accounts/provider-account-order'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import type { AgentChatAccounts } from '#shared/agent-session/options/accounts/agent-chat-account'

export type AccountSeatChat = Pick<AgentSessionRecord, 'provider' | 'location'> & {
  sessionId?: string
  options?: { model?: string }
  /** The accounts chosen for this chat alone; a colleague's chat follows the colleague's instead. */
  chatAccounts?: AgentChatAccounts
}

export type AccountSeat = {
  /** The colleague, or the one chat with its own choice. An owner's chats on one provider move
   *  together, and never with anyone else's. */
  owner: `bot:${string}` | `chat:${string}`
  provider: OrderedAccountProvider
  /** The account a start uses now: the chosen one, or the one standing in at its limit. Null is
   *  System default. */
  accountId: string | null
  /** The account its owner chose, here under this host's id for it. */
  chosenId: string | null
  /** The chosen account can't start a chat here; nothing stands in for it. */
  unavailable?: true
}

export type AccountSeatReader = (chat: AccountSeatChat) => AccountSeat | undefined
