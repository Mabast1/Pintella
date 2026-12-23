// Standing instructions' actions that wait for their owner, by bot, as a host counts them.
import type { BotNeedsYouCounts } from './bot-change-scope'

/** How many wait, and when the newest was asked (the host's clock). */
export type BotWaitingActions = Readonly<Record<string, { count: number; at: number }>>

/** Read loosely: a paired host of another version may send anything. */
export function readBotWaitingActions(value: unknown): BotWaitingActions | undefined {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([botId, waiting]: [string, unknown]) =>
      waiting &&
      typeof waiting === 'object' &&
      'count' in waiting &&
      typeof waiting.count === 'number' &&
      'at' in waiting &&
      typeof waiting.at === 'number'
        ? [[botId, { count: waiting.count, at: waiting.at }] as const]
        : []
    )
  )
}

/** The counts with those actions in them, so every badge, on older apps and phones too, shows them. */
export function withWaitingActions(
  needsYou: BotNeedsYouCounts,
  waitingActions: BotWaitingActions
): BotNeedsYouCounts {
  const waiting = Object.entries(waitingActions)
  return waiting.length === 0
    ? needsYou
    : {
        ...needsYou,
        counts: {
          ...needsYou.counts,
          ...Object.fromEntries(
            waiting.map(([botId, { count }]) => [botId, (needsYou.counts[botId] ?? 0) + count])
          )
        },
        waitingActions
      }
}
