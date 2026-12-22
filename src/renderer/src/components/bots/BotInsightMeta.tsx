// An insight's kind and how sure the bot is, as the quiet last line of its hover card.
import { useTranslate } from '@/i18n/use-translate'
import type { InsightConfidence, InsightKind } from '../../../../shared/bots/bot-insight'

export function InsightMeta({
  kind,
  confidence
}: {
  kind: InsightKind
  confidence?: InsightConfidence
}): React.JSX.Element {
  const t = useTranslate()
  const kinds: Record<InsightKind, string> = {
    finding: t('bots.insights.kind.finding', 'Finding'),
    question: t('bots.insights.kind.question', 'Open question'),
    risk: t('bots.insights.kind.risk', 'Risk'),
    idea: t('bots.insights.kind.idea', 'Idea')
  }
  const sure: Record<InsightConfidence, string> = {
    high: t('bots.insights.confidence.high', 'High confidence'),
    medium: t('bots.insights.confidence.medium', 'Medium confidence'),
    low: t('bots.insights.confidence.low', 'Low confidence')
  }
  return (
    <p className="mt-1.5 text-muted-foreground">
      {confidence ? `${kinds[kind]} · ${sure[confidence]}` : kinds[kind]}
    </p>
  )
}
