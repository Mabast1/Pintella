import type { Bot } from '../../../shared/bot-types'
import type { ReviewStartedBy } from '../../../shared/bots/bot-always-on-tier'
import type { BotLaunch } from '../../../shared/bots/chats/bot-launch'
import type { BotAutomationSessions } from '../../automations/bot-automation-launch'
import type { BackgroundRunPower, BackgroundRunStop } from '../automations/bot-background-run'
import type { LookUsageLimit } from '../automations/bot-background-run-history'
import type { BotLookAroundStore } from './bot-look-around-store'
import type { BotTurnWatch } from '../runs/bot-run-turn-watch'
import type { ReviewHistory } from '../bot-insight-rating'
import type { UnsettledBotSessions } from '../chats/bot-unsettled-sessions'

export type BotLookAroundRunnerDeps = {
  bots: () => readonly Bot[]
  store: Pick<BotLookAroundStore, 'get' | 'update'>
  /** Whether the bot has had a conversation; its looks start one interval after it first has. */
  hadConversation: (bot: Bot) => Promise<boolean>
  sessions: Pick<BotAutomationSessions, 'startConversation' | 'sendToChat' | 'release'>
  watchTurns: () => Promise<BotTurnWatch>
  /** Asks the session's host to stop its turn. */
  stopTurn: BackgroundRunStop
  /** Whether the session's host still runs its turn or holds a question in it. */
  turnRunning: (sessionId: string) => boolean
  /** The usage limit that ended the session's last turn, or null when none did. */
  usageLimitOf: (sessionId: string) => Promise<LookUsageLimit | null>
  /** The bot agent's selected saved account, which lifts a limit another account hit. */
  selectedAccount?: (agent: string) => string | undefined
  /** Whether a usage-limited look finishes in its own chat (see `limitedLookContinuesInItsChat`),
   *  so its slot starts no other. */
  usageLimitContinues: (sessionId: string) => Promise<boolean>
  /** Closes the usage-limited looks a later look superseded (see `supersededLimitedLooks`). */
  closeSupersededLooks: (sessionIds: readonly string[]) => Promise<void>
  /** Turns the bot's Look around off, after too many failed looks in a row. */
  turnOff: (bot: Bot) => Promise<void>
  /** With Always on on: the review's prompt and the project as it reads now; 'unchanged' passes a
   *  scheduled slot over; null (no project folder here) leaves a plain look. */
  review?: (
    bot: Bot,
    input: { history: ReviewHistory; by: ReviewStartedBy }
  ) => Promise<{ text: string; fingerprint: string; launch?: BotLaunch } | 'unchanged' | null>
  power: BackgroundRunPower
  now: () => number
  unsettled?: UnsettledBotSessions
}
