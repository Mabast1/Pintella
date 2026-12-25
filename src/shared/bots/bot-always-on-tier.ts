// How heavy an Always on review is: a small change gets a quick check on a lighter model, and a
// full review on the bot's own model runs when a change is large, looks important, or is asked for.
import type { Bot } from '../bot-types'
import { BotLaunchSchema, optionsModelOffers, type BotLaunch } from './chats/bot-launch'

/** A change at most this large gets a quick check. */
export const QUICK_CHECK_LIMITS = { files: 5, lines: 150 } as const

/** What started a review: a scheduled hour, a change in the project, the owner's Review now, or a
 *  quick check that asked for a full review. */
export type ReviewStartedBy = 'schedule' | 'change' | 'manual' | 'full'

export type ChangeSize = { files: number; lines: number }

/** Whether this review is a quick check; the first review and any asked-for one are always full. */
export function quickCheck(by: ReviewStartedBy, first: boolean, size: ChangeSize): boolean {
  return (
    !first &&
    (by === 'schedule' || by === 'change') &&
    size.files <= QUICK_CHECK_LIMITS.files &&
    size.lines <= QUICK_CHECK_LIMITS.lines
  )
}

/** The launch a quick check runs on, or undefined to stay on the bot's own. Claude Code has a
 *  lighter model; Codex keeps its model and thinks less. */
export function quickCheckLaunch(bot: Pick<Bot, 'agent' | 'launch'>): BotLaunch | undefined {
  const options = bot.launch?.options ?? {}
  const launch =
    bot.agent === 'claude'
      ? { model: 'haiku', options: optionsModelOffers('claude', 'haiku', options) }
      : bot.agent === 'codex'
        ? {
            ...(bot.launch?.model ? { model: bot.launch.model } : {}),
            options: { ...options, effort: 'low' }
          }
        : null
  const parsed = launch ? BotLaunchSchema.safeParse(launch) : null
  // A launch a send would refuse must never reach an unattended run.
  return parsed?.success ? parsed.data : undefined
}
