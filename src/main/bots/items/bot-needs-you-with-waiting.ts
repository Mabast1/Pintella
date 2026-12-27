import type { Bot } from '../../../shared/bot-types'
import type { BotNeedsYouCounts } from '../../../shared/bots/core/bot-change-scope'
import {
  type BotWaitingActions,
  withWaitingActions
} from '../../../shared/bots/bot-waiting-actions'
import {
  readBotNeedsYouCounts,
  type BotItemsRemote,
  type BotNeedsYouCountOptions
} from './bot-items-ops'

export type ReadWaitingActions = () => BotWaitingActions

/** Needs you items plus standing instructions' waiting actions, which only the owner sees. */
export async function readNeedsYouWithWaiting(
  store: BotItemsRemote | null,
  bots: readonly Bot[],
  now: number,
  options: BotNeedsYouCountOptions,
  waitingActions: ReadWaitingActions | undefined
): Promise<BotNeedsYouCounts | null> {
  const waiting = options.teammate ? undefined : waitingActions?.()
  return withWaitingActions(await readBotNeedsYouCounts(store, bots, now, options), waiting ?? {})
}
