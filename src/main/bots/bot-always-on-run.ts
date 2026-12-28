// The Always on side of a background run: what it opens with, which scheduled slots are passed
// over, and what a finished review leaves on record. Kept out of the runner, which stays a look's.
import type { Bot } from '../../shared/bot-types'
import {
  alwaysOnActive,
  alwaysOnWithinHours,
  botAlwaysOn,
  effectiveLookAround
} from '../../shared/bots/bot-always-on'
import { botLookAround } from '../../shared/bots/look-around/bot-look-around'
import { reviewBudgetSpent, reviewSlotSkipped, withAlwaysOn } from './bot-always-on-state'
import type { BotLookAroundRunnerDeps } from './look-around/bot-look-around-runner-deps'
import { lookAroundPrompt } from './look-around/bot-look-around-prompt'
import { LOOK_AROUND_SUGGEST_TOOL } from './bot-look-around-policy'
import { botOrcaCliCommand } from './turns/bot-orca-cli-command'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { lookAroundDueAt, lookAroundNextAt } from './look-around/bot-look-around-schedule'
import { BOT_QUIET_MARKER } from '../../shared/bot-quiet-result'
import { reviewHistory } from './bot-insight-rating'
import type { BotTurnEnd } from './runs/bot-run-turn-watch'
import type { BotLookState } from './look-around/bot-look-around-state'

export { effectiveLookAround }

/** The slot a bot's next background run is owed now, as the scheduler's tick takes it. */
export function dueReviewSlot(
  bot: Bot,
  state: BotLookState,
  now: number,
  account: string | undefined
): number | null {
  return reviewSlot(bot, state, dueSlot(bot, state, now, account), now)
}

/** The bot as the look schedule reads it: on its Always on days and hours while that is on. */
export function scheduledBot(bot: Bot): Pick<Bot, 'id' | 'lookAround'> {
  return { id: bot.id, lookAround: effectiveLookAround(bot) }
}

/** The scheduled slot due now, before Always on's own rules pass over any. */
export function dueSlot(
  bot: Bot,
  state: BotLookState,
  now: number,
  account: string | undefined
): number | null {
  return lookAroundDueAt(scheduledBot(bot), state, now, true, account)
}

/** Up next's times: when the next run starts, and whether one is owed now (a slot waiting out a
 *  retry counts as due). */
export function upNextTimes(
  bot: Bot,
  state: BotLookState,
  now: number,
  account: string | undefined
): { nextAt: number | undefined; dueNow: boolean } {
  const scheduled = scheduledBot(bot)
  const slot = bot.paused ? null : lookAroundDueAt(scheduled, state, now, false, account)
  return {
    nextAt: lookAroundNextAt(scheduled, state, now, account),
    dueNow: reviewSlot(bot, state, slot, now) !== null
  }
}

/** `as`: the bot as this run launches it, where a quick check runs on a lighter model. */
export type LookOpening = { text: string; fingerprint?: string; as?: Bot }

/** A scheduled slot as the runner may take it. With Always on off it is the look's own, untouched.
 *  With it on, a slot is dropped when its review was passed over as unchanged, when a late
 *  catch-up would start outside the owner's hours, or when the day's budget is spent. */
export function reviewSlot(
  bot: Pick<Bot, 'agent' | 'alwaysOn'>,
  state: BotLookState,
  slot: number | null,
  now: number
): number | null {
  if (slot === null || !alwaysOnActive(bot)) {
    return slot
  }
  const held =
    reviewSlotSkipped(state, slot) ||
    !alwaysOnWithinHours(botAlwaysOn(bot), now) ||
    reviewBudgetSpent(state, now)
  return held ? null : slot
}

/** The run's first message: a review's prompt with Always on on, else a plain look's. Null passes
 *  a scheduled review over (the project is as the last review saw it), and records that. */
export async function lookOpening(
  deps: Pick<BotLookAroundRunnerDeps, 'store' | 'review'>,
  bot: Bot,
  sessionId: string,
  slot: number | undefined,
  now: number
): Promise<LookOpening | null> {
  const history = reviewHistory(deps.store.get(bot.id), now)
  const pending = deps.store.get(bot.id).alwaysOn?.pending
  const by = pending === 'full' ? 'full' : slot !== undefined ? 'schedule' : (pending ?? 'manual')
  const review = alwaysOnActive(bot)
    ? await deps.review?.(bot, { history, by }).catch(() => null)
    : null
  // Always on alone keeps this bot running: with nothing to review here (no project folder on this
  // host), it starts nothing, never a plain look its owner did not turn on.
  const idle = alwaysOnActive(bot) && !review && !botLookAround(bot).on
  if (review === 'unchanged' || idle) {
    deps.store.update(bot.id, (state) => ({
      state: withAlwaysOn(state, { skippedSlot: slot ?? now }),
      result: null
    }))
    return null
  }
  if (review) {
    deps.store.update(bot.id, (state) => ({
      state: withAlwaysOn(state, { reviewSession: sessionId, pending: undefined }),
      result: null
    }))
    const { launch, ...opening } = review
    return launch ? { ...opening, as: { ...bot, launch } } : opening
  }
  const cliCommand = botOrcaCliCommand(bot.agent, { executionHostId: LOCAL_EXECUTION_HOST_ID })
  const tool = bot.agent === 'claude' ? { suggestTool: LOOK_AROUND_SUGGEST_TOOL } : {}
  const focus = botLookAround(bot).focus
  return { text: lookAroundPrompt({ agent: bot.agent, focus, history, cliCommand, ...tool }) }
}

/** A review that finished records the project as it saw it, so the next one reads what changed. */
export function noteReviewed(
  store: BotLookAroundRunnerDeps['store'],
  botId: string,
  opening: LookOpening,
  finished: boolean,
  ended?: BotTurnEnd | 'timed_out'
): void {
  const { fingerprint } = opening
  if (finished && fingerprint !== undefined) {
    const note = reviewSaid(ended)
    store.update(botId, (state) => {
      const session = state.alwaysOn?.reviewSession
      const listed = state.suggestions.some((entry) => entry.runSessionId === session)
      // A review that could not work (no brief yet, or words instead of insights) is not a review:
      // the project stays unreviewed, so the next one looks at all of it again.
      const blocked = !state.alwaysOn?.brief || (note !== undefined && !listed)
      // A quick check that asked for a full review hands the change on unreviewed.
      const handedOn = state.alwaysOn?.pending === 'full'
      return {
        state: withAlwaysOn(state, blocked || handedOn ? { note } : { fingerprint, note }),
        result: null
      }
    })
  }
}

const MAX_NOTE_CHARS = 400

/** Shown as plain text: no Markdown marks, and cut at a sentence where one ends in reach. */
function plain(message: string): string {
  const text = message
    .replace(/[*`#]/g, '')
    // A list item reads on as a sentence once the lines are joined.
    .replace(/\n\s*[-•]\s+/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= MAX_NOTE_CHARS) {
    return text
  }
  const cut = text.slice(0, MAX_NOTE_CHARS)
  const end = cut.lastIndexOf('. ')
  return end > MAX_NOTE_CHARS / 2 ? cut.slice(0, end + 1) : `${cut}…`
}

/** A review that wrote to its owner instead of the quiet marker: a blocked review must not read
 *  as a clean one, so its words show with the insights. */
export function reviewSaid(ended: BotTurnEnd | 'timed_out' | undefined): string | undefined {
  const message = ended && ended !== 'timed_out' && 'message' in ended ? ended.message.trim() : ''
  return message && !message.includes(BOT_QUIET_MARKER) ? plain(message) : undefined
}
