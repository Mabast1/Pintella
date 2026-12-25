// OctoTEK: gives the rows of one chat the emoji its colleague put on the person's messages.
import type React from 'react'
import type { NativeChatTurnRows } from '../../conversation/slots/use-native-chat-turn-membership'
import { NativeChatReactionsContext, useNativeChatReactions } from './native-chat-reactions-context'

export function NativeChatReactionsScope({
  turns,
  botChat,
  working,
  children
}: {
  turns: NativeChatTurnRows | null
  botChat: boolean
  working: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const reactions = useNativeChatReactions(turns, { botChat, working })
  return <NativeChatReactionsContext value={reactions}>{children}</NativeChatReactionsContext>
}
