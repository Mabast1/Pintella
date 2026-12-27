// Insights in a bot's Activity list: what its Always on reviews found, as two short lists.
import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { markBotUpNextSeen } from '@/lib/bot-up-next-unseen'
import type { Bot } from '../../../../shared/bot-types'
import { alwaysOnActive } from '../../../../shared/bots/bot-always-on'
import { insightList, type InsightKind } from '../../../../shared/bots/bot-insight'
import type { BotUpNext, Suggestion } from '../../../../shared/bots/look-around/bot-look-around'
import { BotPanelSection } from './panel/BotPanelSection'
import { UpNextRow } from './automations/BotUpNextSection'
import { useBotPanelFold } from '../../lib/bots/panel/use-bot-panel-fold'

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
      <p className="px-2 pt-1 pb-0.5 text-2xs font-medium text-muted-foreground select-none">
        {label}
      </p>
      {items.map((item) => (
        <UpNextRow key={item.id} bot={bot} item={item} unseen={item.createdAt > seenAt} />
      ))}
    </div>
  )
}

/** Shown while Always on is on or the bot still has insights; plain suggestions stay under Suggestions. */
export function BotInsightsSection({
  bot,
  upNext
}: {
  bot: Bot
  upNext: BotUpNext
}): React.JSX.Element | null {
  const t = useTranslate()
  const fold = useBotPanelFold(bot.id, 'insights')
  const insights = useMemo(() => upNext.items.filter(isInsight), [upNext.items])
  // What was new when the panel opened keeps its dot while it is being read.
  const [seenWhenOpened] = useState(upNext.state.seenAt)
  const unseen = fold.open && insights.some((item) => item.createdAt > upNext.state.seenAt)
  const { hostId, id } = bot
  useEffect(() => {
    if (unseen) {
      void markBotUpNextSeen({ hostId, id })
    }
  }, [hostId, id, unseen])
  const active = alwaysOnActive(bot)
  if (insights.length === 0 && !active) {
    return null
  }
  const findings = insights.filter((item) => insightList(item.kind) === 'findings')
  const ideas = insights.filter((item) => insightList(item.kind) === 'ideas')
  const newCount = insights.filter((item) => item.createdAt > seenWhenOpened).length
  const reviewing = active && upNext.state.running
  return (
    <BotPanelSection
      title={t('bots.insights.title', 'Insights')}
      fold={fold}
      summary={
        fold.open ? null : (
          <>
            {insights.length}
            {newCount > 0 ? (
              <span className="text-foreground">
                {' · '}
                {t('bots.insights.newCount', '{{count}} new', {
                  count: newCount
                })}
              </span>
            ) : null}
          </>
        )
      }
    >
      {reviewing || (insights.length === 0 && !upNext.state.reviewNote) ? (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          {reviewing
            ? t('bots.insights.reviewing', 'Reviewing the project…')
            : upNext.state.lastLookedAt
              ? t(
                  'bots.insights.none',
                  'Nothing open. {{name}} reviews again when the project changes.',
                  { name: bot.name }
                )
              : t(
                  'bots.insights.empty',
                  'Nothing to flag yet. {{name}} reviews when the project changes.',
                  { name: bot.name }
                )}
        </p>
      ) : null}
      {upNext.state.reviewNote && !reviewing ? (
        <p role="status" className="px-2 py-1 text-xs select-text">
          {t('bots.insights.reviewNote', 'From the last review: {{note}}', {
            note: upNext.state.reviewNote
          })}
        </p>
      ) : null}
      <InsightGroup
        bot={bot}
        label={t('bots.insights.findings', 'Findings')}
        items={findings}
        seenAt={seenWhenOpened}
      />
      <InsightGroup
        bot={bot}
        label={t('bots.insights.ideas', 'Ideas and open questions')}
        items={ideas}
        seenAt={seenWhenOpened}
      />
    </BotPanelSection>
  )
}
