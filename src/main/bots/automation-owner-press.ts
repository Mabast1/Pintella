// What a colleague sets going to run again and again starts only once its owner switches it on.
import { lookAroundSupported } from '../../shared/bots/look-around/bot-look-around'
import type { AutomationOnce } from '../../shared/automation-once'
import type { BotController } from './core/bot-controller'
import { botOfSession } from './chats/bot-session-tabs'

const STANDING_FIRST = [
  'Nothing was saved yet: this would keep running on its own.',
  'If it checks or watches something to tell your owner about it, or does something in an app each time, it is a standing instruction, whatever the schedule. Your owner confirms that on a card: read the `instructions` guide, then use `bot instruction propose`.',
  'Only for a report written every time whatever it finds, or open-ended work that needs your usual tools, files or a project, run this again with --routine.',
  "Never get around this with --once waits or another app's scheduler."
].join('\n')

const AWAITS_OWNER =
  "Saved, but switched off until your owner turns it on: on its card in this chat, or on your page in the app. Tell them that in one line, and don't say it is running or scheduled."

const OWNER_TURNS_ON =
  'Only your owner can turn an automation on: on its card in the chat, or on your page in the app. Ask them to.'

/** Whether a colleague that can have standing instructions is the one asking. */
export function askedByColleague(
  bots: Pick<BotController, 'list'>,
  callerSessionId: string | undefined
): boolean {
  const bot = callerSessionId ? botOfSession(bots, callerSessionId) : null
  return bot !== null && lookAroundSupported(bot.agent)
}

/** A colleague's create: refused, held off for its owner, or (a single run) as it was. */
export function colleagueAutomationCreate(asked: {
  once?: AutomationOnce
  routine?: true
}): { refusal: string } | { held: { enabled: false }; awaitsOwner: string } | null {
  if (asked.once) {
    return null
  }
  return asked.routine
    ? { held: { enabled: false }, awaitsOwner: AWAITS_OWNER }
    : { refusal: STANDING_FIRST }
}

/** Why a colleague's edit may not go through: it would start what its owner has not. */
export function colleagueAutomationEditRefusal(
  current: { enabled: boolean; once?: AutomationOnce },
  updates: { enabled?: boolean }
): string | null {
  return updates.enabled === true && !current.enabled && !current.once ? OWNER_TURNS_ON : null
}
