// The account one owner's chats run on in place of the host's active one.
import type { OrderedAccountProvider } from '#shared/agent-accounts/provider-account-order'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'

export type AccountSeatChat = Pick<AgentSessionRecord, 'provider' | 'location'> & {
  sessionId?: string
  options?: { model?: string }
}

export type AccountSeat = {
  /** The colleague; its chats on one provider move together, and never with anyone else's. */
  botId: string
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
