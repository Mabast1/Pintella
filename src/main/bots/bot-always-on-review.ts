// An Always on review's inputs, read from the runtime: the bound project's folders here, what
// changed in them, and the bot's expert brief.
import type { Bot } from '../../shared/bot-types'
import { alwaysOnActive } from '../../shared/bots/bot-always-on'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { projectChanges } from './bot-always-on-changes'
import { alwaysOnPrompt } from './bot-always-on-prompt'
import { BotAlwaysOnTriggers } from './bot-always-on-triggers'
import type { BotLookAroundRunnerDeps } from './bot-look-around-runner-deps'
import { systemBackgroundRunPower } from './bot-background-run-power'
import { botProjectLocalFolders } from './bot-project-session-context'

type Folders = (bot: Pick<Bot, 'projectId'>) => { name: string; path: string }[]

function projectFolders(runtime: OrcaRuntimeService): Folders {
  return (bot) => botProjectLocalFolders(bot, runtime.requireStore())
}

export function alwaysOnReview(runtime: OrcaRuntimeService): BotLookAroundRunnerDeps['review'] {
  const folders = projectFolders(runtime)
  return async (bot, { history, scheduled }) => {
    const local = folders(bot)
    if (local.length === 0) {
      return null
    }
    const record = runtime.lookAround.get(bot.id).alwaysOn
    const changes = await projectChanges(local, record?.fingerprint)
    // Only a scheduled slot is passed over; Review now always reviews.
    if (scheduled && record?.fingerprint === changes.fingerprint) {
      return 'unchanged'
    }
    return {
      text: alwaysOnPrompt({
        folders: local,
        changes: changes.summary,
        files: changes.files,
        brief: record?.brief ?? '',
        history
      }),
      fingerprint: changes.fingerprint
    }
  }
}

const changeTicks = new WeakMap<object, () => Promise<void>>()

/** On the scheduler's tick: starts a review for each bot whose project changed and went quiet. */
export function alwaysOnChangeTick(
  runtime: OrcaRuntimeService,
  lookNow: (botId: string) => unknown
): Promise<void> {
  let tick = changeTicks.get(runtime)
  if (!tick) {
    const folders = projectFolders(runtime)
    const triggers = new BotAlwaysOnTriggers(async (bot) => {
      const local = folders(bot)
      return local.length === 0 ? null : (await projectChanges(local)).fingerprint
    })
    const power = systemBackgroundRunPower()
    tick = async () => {
      const now = Date.now()
      for (const bot of runtime.bots.enabled() ? runtime.bots.list() : []) {
        if (!alwaysOnActive(bot) || bot.paused) {
          triggers.forget(bot.id)
          continue
        }
        // Like a scheduled look: never in a dark wake, where the host sleeps again in seconds.
        if (
          (await triggers.due(bot, runtime.lookAround.get(bot.id), now)) &&
          power.settled() &&
          (await power.checkFullWake())
        ) {
          lookNow(bot.id)
        }
      }
    }
    changeTicks.set(runtime, tick)
  }
  return tick()
}
