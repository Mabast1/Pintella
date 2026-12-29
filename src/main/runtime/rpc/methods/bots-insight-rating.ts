// The owner's thumbs up or down on an insight, from its row in the bot's Insights.
import { BotInsightRate } from '../../../../shared/rpc-contract/bots-look-around-params'
import { rateInsight } from '../../../bots/bot-insight-rating'
import { defineMethod, InvalidArgumentError } from '../core'

export const BOT_INSIGHT_RATING_METHODS = [
  defineMethod({
    name: 'bots.insight.rate',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotInsightRate,
    handler: (params, context) => {
      if (!context.runtime.parts.bots.records.list().some((bot) => bot.id === params.botId)) {
        throw new InvalidArgumentError('bot_not_found')
      }
      const rated = context.runtime.parts.bots.lookAround.update(params.botId, (state) => {
        const next = rateInsight(
          state,
          params.suggestionId,
          params.rating === 'none' ? null : params.rating
        )
        return { state: next ?? state, result: next !== null }
      })
      if (!rated) {
        throw new InvalidArgumentError('not_found')
      }
      return { rated: true }
    }
  })
]
