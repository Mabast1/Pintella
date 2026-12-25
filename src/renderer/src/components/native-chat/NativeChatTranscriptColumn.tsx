import type { ComponentProps, ReactNode, Ref } from 'react'
import { cn } from '@/lib/class-names'
import { NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS } from './appearance/native-chat-appearance-style'

/** Every transcript draws its rows here: composer-wide, and the region Find in chat searches. */
import { NativeChatReactionsScope } from './messages/reactions/NativeChatReactionsScope'
import { NativeChatBotFindUnfoldedContext } from './viewport/find/native-chat-find-query'

const NO_REACTIONS = { turns: null, botChat: false, working: false }

export function NativeChatTranscriptColumn({
  ref,
  className,
  botFindUnfolded,
  reactions,
  children
}: {
  ref?: Ref<HTMLDivElement>
  className?: string
  botFindUnfolded?: boolean
  /** OctoTEK: what the rows need to show a colleague's emoji; absent = none. */
  reactions?: Omit<ComponentProps<typeof NativeChatReactionsScope>, 'children'>
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      ref={ref}
      data-native-chat-transcript-column
      data-native-chat-bot-find-unfolded={botFindUnfolded}
      // Shares the composer's maximum width; rail clearance and the 5px inner inset narrow constrained panes.
      className={cn(NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS, className)}
    >
      <NativeChatBotFindUnfoldedContext value={botFindUnfolded}>
        <NativeChatReactionsScope {...(reactions ?? NO_REACTIONS)}>
          {children}
        </NativeChatReactionsScope>
      </NativeChatBotFindUnfoldedContext>
    </div>
  )
}
