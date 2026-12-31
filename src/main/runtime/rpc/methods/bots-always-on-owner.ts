// What the owner sets for Always on from the app: the expert brief in their own words, why they
// dismissed an insight, and the intent of a project that every bot on it reads. Also `orca bot
// always-on set`, for the switch itself.
import {
  BotAlwaysOnSet,
  BotOwnerBriefSet,
  BotInsightDismissReason,
  ProjectIntentGet,
  ProjectIntentSet,
  type BotAlwaysOnSetParams
} from '../../../../shared/rpc-contract/bots-look-around-params'
import { withOwnerBrief } from '../../../bots/bot-always-on-state'
import { noteDismissReason } from '../../../bots/bot-insight-rating'
import { readProjectIntent, saveProjectIntent } from '../../../bots/bot-project-intent'
import { noteInChat } from '../../../bots/chats/bot-chat-status-line'
import { runtimeLookAroundRunner } from '../../../bots/look-around/bot-look-around-runtime'
import { botAlwaysOn, type BotAlwaysOn } from '../../../../shared/bots/bot-always-on'
import { lookAroundSupported } from '../../../../shared/bots/look-around/bot-look-around'
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import { namedOrCallerBot } from './bots/access/caller-bot'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

function requireBot(context: RpcContext, botId: string): void {
  if (!context.runtime.parts.bots.records.list().some((bot) => bot.id === botId)) {
    throw new InvalidArgumentError('bot_not_found')
  }
}

type AlwaysOnPatch = Partial<Omit<BotAlwaysOn, 'since'>>

/** Why this change can't be made, or null: the same rules the switch in Settings shows. */
export function alwaysOnRefusal(
  bot: { agent: string; projectId?: string | null },
  patch: AlwaysOnPatch
): string | null {
  if (!patch.on) {
    return null
  }
  if (!lookAroundSupported(bot.agent)) {
    return 'Always on needs a Claude Code or Codex bot.'
  }
  return bot.projectId
    ? null
    : 'Always on reviews a project, and this bot has none. Its owner can assign one in its settings.'
}

/** What changed, in the words the chat line shows. */
export function alwaysOnChangeText(before: BotAlwaysOn, after: BotAlwaysOn): string {
  if (before.on !== after.on) {
    return after.on ? 'Always on insights turned on' : 'Always on insights turned off'
  }
  const same =
    before.days === after.days &&
    before.fromHour === after.fromHour &&
    before.toHour === after.toHour
  return same
    ? 'Always on insights unchanged'
    : `Always on insights updated: ${after.days === 'weekdays' ? 'weekdays' : 'every day'}, ${after.fromHour}:00 to ${after.toHour}:00`
}

async function setAlwaysOn(params: BotAlwaysOnSetParams, context: RpcContext) {
  const { runtime } = context
  const { bot, caller } = namedOrCallerBot(params, context)
  // A review only reads, so it can't change when, or whether, it runs.
  if (caller && runtime.parts.bots.lookAround.botOfLook(caller)) {
    throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
  }
  const { on, days, fromHour, toHour } = params
  const patch = { on, days, fromHour, toHour }
  const refusal = alwaysOnRefusal(bot, patch)
  if (refusal) {
    throw new InvalidArgumentError(refusal)
  }
  // Read as saved, inside the update queue, so an owner's edit in Settings is not undone.
  let before = botAlwaysOn(bot)
  const saved = await runtime.parts.bots.records.update(bot.id, (current) => {
    before = botAlwaysOn(current)
    return { alwaysOn: patch }
  })
  const after = botAlwaysOn(saved)
  if (after.on && !before.on) {
    // As the switch does: the first review starts now. A paused bot's waits until it is on again.
    runtimeLookAroundRunner(runtime).lookNow(bot.id)
  }
  const change = alwaysOnChangeText(before, after)
  noteInChat(caller, change)
  return { bot: saved, change }
}

export const BOT_ALWAYS_ON_OWNER_METHODS = [
  defineMethod({
    name: 'bots.alwaysOn.set',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotAlwaysOnSet,
    handler: setAlwaysOn
  }),
  defineMethod({
    name: 'bots.alwaysOn.setBrief',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotOwnerBriefSet,
    handler: (params, context) => {
      requireBot(context, params.botId)
      context.runtime.parts.bots.lookAround.update(params.botId, (state) => ({
        state: withOwnerBrief(state, params.text),
        result: null
      }))
      return { saved: true }
    }
  }),
  defineMethod({
    name: 'bots.insight.dismissReason',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotInsightDismissReason,
    handler: (params, context) => {
      requireBot(context, params.botId)
      const noted = context.runtime.parts.bots.lookAround.update(params.botId, (state) => {
        const next = noteDismissReason(state, params.suggestionId, params.reason)
        return { state: next ?? state, result: next !== null }
      })
      if (!noted) {
        throw new InvalidArgumentError('not_found')
      }
      return { noted: true }
    }
  }),
  defineMethod({
    name: 'bots.projectIntent.get',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ProjectIntentGet,
    handler: async (params) => ({ text: await readProjectIntent(params.projectId) })
  }),
  defineMethod({
    name: 'bots.projectIntent.set',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: ProjectIntentSet,
    handler: async (params) => {
      await saveProjectIntent(params.projectId, params.text)
      return { saved: true }
    }
  })
]
