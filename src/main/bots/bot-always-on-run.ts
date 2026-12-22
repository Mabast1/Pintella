// The Always on side of a background run: what it opens with, which scheduled slots are passed
// over, and what a finished review leaves on record. Kept out of the runner, which stays a look's.
import type { Bot } from '../../shared/bot-types'
import { alwaysOnActive } from '../../shared/bots/bot-always-on'
import { botLookAround } from '../../shared/bots/bot-look-around'
import { reviewSlotSkipped, withAlwaysOn } from './bot-always-on-state'
import type { BotLookAroundRunnerDeps } from './bot-look-around-runner-deps'
import { lookAroundPrompt } from './bot-look-around-prompt'
import { lookHistory, type BotLookState } from './bot-look-around-state'

export { effectiveLookAround } from '../../shared/bots/bot-always-on'

export type LookOpening = { text: string; fingerprint?: string }

/** A scheduled slot, unless its review was passed over because nothing had changed. */
export function reviewSlot(state: BotLookState, slot: number | null): number | null {
  return reviewSlotSkipped(state, slot) ? null : slot
}

/** The run's first message: a review's prompt with Always on on, else a plain look's. Null passes
 *  a scheduled review over (the project is as the last review saw it), and records that. */
export async function lookOpening(
  deps: Pick<BotLookAroundRunnerDeps, 'store' | 'review'>,
  bot: Bot,
  slot: number | undefined,
  now: number
): Promise<LookOpening | null> {
  const history = lookHistory(deps.store.get(bot.id), now)
  const review = alwaysOnActive(bot)
    ? await deps.review?.(bot, { history, scheduled: slot !== undefined }).catch(() => null)
    : null
  if (review === 'unchanged') {
    deps.store.update(bot.id, (state) => ({
      state: withAlwaysOn(state, { skippedSlot: slot ?? now }),
      result: null
    }))
    return null
  }
  return review ?? { text: lookAroundPrompt({ focus: botLookAround(bot).focus, history }) }
}

/** A review that finished records the project as it saw it, so the next one reads what changed. */
export function noteReviewed(
  store: BotLookAroundRunnerDeps['store'],
  botId: string,
  opening: LookOpening,
  finished: boolean
): void {
  const { fingerprint } = opening
  if (finished && fingerprint !== undefined) {
    store.update(botId, (state) => ({ state: withAlwaysOn(state, { fingerprint }), result: null }))
  }
}
