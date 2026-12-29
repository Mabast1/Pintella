// An Always on review's inputs, read from the runtime: the bound project's folders here, what
// changed in them, and the bot's expert brief.
import type { Bot } from '../../shared/bot-types'
import { alwaysOnActive } from '../../shared/bots/bot-always-on'
import { quickCheck, quickCheckLaunch } from '../../shared/bots/bot-always-on-tier'
import { withAlwaysOn } from './bot-always-on-state'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { projectChanges } from './bot-always-on-changes'
import { alwaysOnPrompt } from './bot-always-on-prompt'
import { BotAlwaysOnTriggers } from './bot-always-on-triggers'
import type { BotLookAroundRunnerDeps } from './look-around/bot-look-around-runner-deps'
import { systemBackgroundRunPower } from './automations/bot-background-run-power'
import { botHomeFolder } from './workspaces/bot-home'
import { botProjectLocalFolders } from './workspaces/bot-project-session-context'
import { allowReviewReads } from './bot-review-reads'

type Folders = (bot: Pick<Bot, 'projectId'>) => { name: string; path: string }[]

function projectFolders(runtime: OrcaRuntimeService): Folders {
  return (bot) => botProjectLocalFolders(bot, runtime.parts.host.requireStore())
}

export function alwaysOnReview(runtime: OrcaRuntimeService): BotLookAroundRunnerDeps['review'] {
  const folders = projectFolders(runtime)
  return async (bot, { history, by }) => {
    const local = folders(bot)
    if (local.length === 0) {
      return null
    }
    const state = runtime.parts.bots.lookAround.get(bot.id)
    const record = state.alwaysOn
    const lastAt = state.runs.findLast((run) => run.endedAt !== undefined && !run.error)?.startedAt
    const changes = await projectChanges(local, record?.fingerprint, lastAt)
    // Only a scheduled slot is passed over; Review now always reviews.
    if (by === 'schedule' && record?.fingerprint === changes.fingerprint) {
      return 'unchanged'
    }
    allowReviewReads(
      botHomeFolder(bot),
      local.map((folder) => folder.path),
      Date.now()
    )
    // The brief lasts, so a review that has to write one is a full review on the bot's own model.
    const first = record?.fingerprint === undefined || !record.brief
    const launch = quickCheck(by, first, changes.size) ? quickCheckLaunch(bot) : undefined
    return {
      ...(launch ? { launch } : {}),
      text: alwaysOnPrompt({
        quick: launch !== undefined,
        agent: bot.agent,
        folders: local,
        changes: changes.summary,
        files: changes.files,
        brief: record?.brief ?? '',
        briefByOwner: record?.briefByOwner === true,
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
  lookNow: (botId: string) => { started: true } | { refused: string }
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
      for (const bot of runtime.parts.bots.records.enabled()
        ? runtime.parts.bots.records.list()
        : []) {
        if (!alwaysOnActive(bot) || bot.paused) {
          triggers.forget(bot.id)
          continue
        }
        // Like a scheduled look: never in a dark wake, where the host sleeps again in seconds.
        if (
          (await triggers.due(bot, runtime.parts.bots.lookAround.get(bot.id), now)) &&
          power.settled() &&
          (await power.checkFullWake())
        ) {
          // Told apart from the owner's Review now, which is always a full review.
          const pend = (from: 'change' | undefined, to: 'change' | undefined): void => {
            runtime.parts.bots.lookAround.update(bot.id, (state) => ({
              state:
                state.alwaysOn?.pending === from ? withAlwaysOn(state, { pending: to }) : state,
              result: null
            }))
          }
          pend(undefined, 'change')
          if ('refused' in lookNow(bot.id)) {
            pend('change', undefined)
          }
        }
      }
    }
    changeTicks.set(runtime, tick)
  }
  return tick()
}
