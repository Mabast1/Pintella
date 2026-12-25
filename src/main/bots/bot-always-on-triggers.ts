// When a change in the bound project starts a review between scheduled slots: after the project
// has been quiet for a few minutes, inside the owner's hours, and within the day's budget.
import { alwaysOnWithinHours, botAlwaysOn } from '../../shared/bots/bot-always-on'
import type { Bot } from '../../shared/bot-types'
import { reviewBudgetSpent } from './bot-always-on-state'
import type { BotLookState } from './look-around/bot-look-around-state'

/** The parts of a bot a change trigger reads. */
export type TriggerBot = Pick<Bot, 'id' | 'projectId' | 'alwaysOn'>

/** How often the project is checked for changes. */
export const CHANGE_CHECK_EVERY_MS = 5 * 60 * 1000
/** A change must sit this long with nothing new before a review starts. */
export const CHANGE_QUIET_MS = 3 * 60 * 1000
/** Reviews started by changes keep at least this far apart. */
export const CHANGE_REVIEW_GAP_MS = 30 * 60 * 1000
/** After a review that failed or hit a usage limit, the next change waits this long. */
export const CHANGE_RETRY_GAP_MS = 2 * 60 * 60 * 1000

type Watch = { checkedAt: number; fingerprint: string; changedAt: number }

export class BotAlwaysOnTriggers {
  private readonly watches = new Map<string, Watch>()

  constructor(
    /** The project's fingerprint now, or null when it has no folder on this host. */
    private readonly fingerprint: (bot: TriggerBot) => Promise<string | null>
  ) {}

  /** Whether a change-started review is due now. */
  async due(bot: TriggerBot, state: BotLookState, now: number): Promise<boolean> {
    const setting = botAlwaysOn(bot)
    const reviewed = state.alwaysOn?.fingerprint
    // The first review comes from the schedule or Review now, never from a change.
    if (!setting.on || !bot.projectId || reviewed === undefined) {
      return false
    }
    if (!alwaysOnWithinHours(setting, now)) {
      return false
    }
    // A quick check asked for a full review: it follows at once, inside the day's budget.
    if (state.alwaysOn?.pending === 'full') {
      return !reviewBudgetSpent(state, now)
    }
    const watch = this.watches.get(bot.id)
    const quietCheckDue = watch !== undefined && watch.fingerprint !== reviewed
    if (
      watch &&
      now - watch.checkedAt < (quietCheckDue ? CHANGE_QUIET_MS : CHANGE_CHECK_EVERY_MS)
    ) {
      return false
    }
    const last = state.runs.at(-1)
    const limitedUntil = last?.usageLimited?.resetsAt ?? 0
    // A review that said something instead of working waits as a failed one does.
    const troubled =
      last?.error !== undefined ||
      last?.usageLimited !== undefined ||
      state.alwaysOn?.note !== undefined
    const gap = troubled ? CHANGE_RETRY_GAP_MS : CHANGE_REVIEW_GAP_MS
    if (
      reviewBudgetSpent(state, now) ||
      now < limitedUntil ||
      (last !== undefined && now - last.startedAt < gap)
    ) {
      return false
    }
    const current = await this.fingerprint(bot).catch(() => null)
    if (current === null) {
      return false
    }
    const changedAt = watch?.fingerprint === current ? watch.changedAt : now
    this.watches.set(bot.id, { checkedAt: now, fingerprint: current, changedAt })
    return current !== reviewed && now - changedAt >= CHANGE_QUIET_MS
  }

  forget(botId: string): void {
    this.watches.delete(botId)
  }
}
