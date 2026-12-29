// What the owner sets for Always on from the app: the expert brief in their own words, why they
// dismissed an insight, and the intent of a project that every bot on it reads.
import {
  BotOwnerBriefSet,
  BotInsightDismissReason,
  ProjectIntentGet,
  ProjectIntentSet
} from '../../../../shared/rpc-contract/bots-look-around-params'
import { withOwnerBrief } from '../../../bots/bot-always-on-state'
import { noteDismissReason } from '../../../bots/bot-insight-rating'
import { readProjectIntent, saveProjectIntent } from '../../../bots/bot-project-intent'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

function requireBot(context: RpcContext, botId: string): void {
  if (!context.runtime.parts.bots.records.list().some((bot) => bot.id === botId)) {
    throw new InvalidArgumentError('bot_not_found')
  }
}

export const BOT_ALWAYS_ON_OWNER_METHODS = [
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
