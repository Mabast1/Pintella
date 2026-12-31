import { z } from 'zod'
import { ORDERED_ACCOUNT_PROVIDERS } from '../../agent-accounts/provider-account-order'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { SessionId } from './structured-agent-session-identifiers'

export const ChatAccountParams = lazyZodSchema(() => z.strictObject({ sessionId: SessionId }))

export const SetChatAccountParams = lazyZodSchema(() =>
  z.strictObject({
    sessionId: SessionId,
    provider: z.enum(ORDERED_ACCOUNT_PROVIDERS),
    /** Null is the CLI's own login; absent follows the computer's active account. */
    accountId: z.string().min(1).max(200).nullable().optional()
  })
)
