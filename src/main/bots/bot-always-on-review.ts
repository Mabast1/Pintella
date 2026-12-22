// An Always on review's inputs, read from the runtime: the bound project's folders here, what
// changed in them, and the bot's expert brief.
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { projectChanges } from './bot-always-on-changes'
import { alwaysOnPrompt } from './bot-always-on-prompt'
import { BotAlwaysOnTriggers } from './bot-always-on-triggers'
import type { BotLookAroundRunnerDeps } from './bot-look-around-runner-deps'
import { botProjectLocalFolders } from './bot-project-session-context'

export function alwaysOnReviewDeps(
  runtime: OrcaRuntimeService
): Pick<BotLookAroundRunnerDeps, 'review' | 'changeDue'> {
  const folders = (bot: Parameters<typeof botProjectLocalFolders>[0]) =>
    botProjectLocalFolders(bot, runtime.requireStore())
  const triggers = new BotAlwaysOnTriggers(async (bot) => {
    const local = folders(bot)
    return local.length === 0 ? null : (await projectChanges(local)).fingerprint
  })
  return {
    review: async (bot, { history, scheduled }) => {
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
          brief: record?.brief ?? '',
          history
        }),
        fingerprint: changes.fingerprint
      }
    },
    changeDue: (bot, state, now) => triggers.due(bot, state, now)
  }
}
