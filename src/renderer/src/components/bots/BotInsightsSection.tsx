// Insights in a bot's Activity list: what its Always on reviews found, as two short lists.
import { useEffect } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { markBotUpNextSeen } from '@/lib/bot-up-next-unseen'
import type { Bot } from '../../../../shared/bot-types'
import { insightList, type InsightKind } from '../../../../shared/bots/bot-insight'
import type { BotUpNext, Suggestion } from '../../../../shared/bots/bot-look-around'
import { BotPanelSection } from './BotPanelSection'
import { UpNextRow } from './BotUpNextSection'
import { useBotPanelFold } from './use-bot-panel-fold'

export type Insight = Suggestion & { kind: InsightKind }

export function isInsight(item: Suggestion): item is Insight {
  return item.kind !== undefined
}

function InsightGroup({
  bot,
  label,
  items,
  seenAt
}: {
  bot: Bot
  label: string
  items: readonly Insight[]
  seenAt: number
}): React.JSX.Element | null {
  if (items.length === 0) {
    return null
  }
  return (
    <div role="group" aria-label={label}>
      <p className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground select-none">
        {label}
      </p>
      {items.map((item) => (
        <UpNextRow key={item.id} bot={bot} item={item} unseen={item.createdAt > seenAt} />
      ))}
    </div>
  )
}

/** Shown while the bot has insights; its plain suggestions stay under Suggestions. */
export function BotInsightsSection({
  bot,
  upNext
}: {
  bot: Bot
  upNext: BotUpNext
}): React.JSX.Element | null {
  const t = useTranslate()
  const fold = useBotPanelFold(bot.id, 'insights')
  const insights = upNext.items.filter(isInsight)
  const unseen = fold.open && insights.some((item) => item.createdAt > upNext.state.seenAt)
  const { hostId, id } = bot
  useEffect(() => {
    if (unseen) {
      void markBotUpNextSeen({ hostId, id })
    }
  }, [hostId, id, unseen])
  if (insights.length === 0) {
    return null
  }
  const findings = insights.filter((item) => insightList(item.kind) === 'findings')
  const ideas = insights.filter((item) => insightList(item.kind) === 'ideas')
  return (
    <BotPanelSection
      className="rounded-lg"
      title={t('bots.insights.title', 'Insights')}
      fold={fold}
      summary={fold.open ? null : insights.length}
    >
      <InsightGroup
        bot={bot}
        label={t('bots.insights.findings', 'Findings')}
        items={findings}
        seenAt={upNext.state.seenAt}
      />
      <InsightGroup
        bot={bot}
        label={t('bots.insights.ideas', 'Ideas and open questions')}
        items={ideas}
        seenAt={upNext.state.seenAt}
      />
    </BotPanelSection>
  )
}
