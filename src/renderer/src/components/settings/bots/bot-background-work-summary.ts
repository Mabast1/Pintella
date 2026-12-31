// One plain description each for the work a bot does on its own: what it does, how often it runs,
// and whose plan it uses. The Schedule rows and the pages they open say the same thing.
import { botAgentLabel } from '@/components/bots/core/bot-presentation'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '#shared/bot-types'
import { ALWAYS_ON_LIMITS } from '#shared/bots/bot-always-on'
import { botLookAround } from '#shared/bots/look-around/bot-look-around'
import { lookAroundEveryLabel } from '#shared/bots/look-around/bot-look-around-every-label'
import { botTidyUp, formatTidyUpTime } from '#shared/bots/soul-memory/bot-tidy-up'

type Translate = ReturnType<typeof useTranslate>

export function alwaysOnSummary(bot: Bot, t: Translate): string {
  return t(
    'settings.bots.alwaysOn.summary',
    'Reviews its project when it changes and lists findings under Insights. Up to {{count}} automatic reviews a day on your {{agent}} plan.',
    { count: ALWAYS_ON_LIMITS.reviewsPerDay, agent: botAgentLabel(bot.agent) }
  )
}

export function lookAroundSummary(bot: Bot, t: Translate): string {
  const setting = botLookAround(bot)
  const values = { every: lookAroundEveryLabel(setting.every, t), agent: botAgentLabel(bot.agent) }
  return setting.weekdaysOnly
    ? t(
        'settings.bots.lookAround.summaryWeekdays',
        'Checks your apps and projects and lists next steps under Suggestions. {{every}}, weekdays. Uses your {{agent}} plan.',
        values
      )
    : t(
        'settings.bots.lookAround.summary',
        'Checks your apps and projects and lists next steps under Suggestions. {{every}}. Uses your {{agent}} plan.',
        values
      )
}

export function tidyUpSummary(bot: Bot, t: Translate): string {
  const setting = botTidyUp(bot)
  const values = {
    time: formatTidyUpTime(setting.at, (date, options) => uiDateTimeFormat(options).format(date)),
    agent: botAgentLabel(bot.agent)
  }
  return setting.every === 'night'
    ? t(
        'settings.bots.tidyUp.summary',
        'Tidies its memory every day after {{time}}, when there are new chats. Uses your {{agent}} plan.',
        values
      )
    : t(
        'settings.bots.tidyUp.summaryWeekly',
        'Tidies its memory every 7 days after {{time}}, when there are new chats. Uses your {{agent}} plan.',
        values
      )
}
