// An insight's kind and how sure the bot is, as the quiet last line of its hover card.
import { useTranslate } from '@/i18n/use-translate'
import type { InsightConfidence, InsightKind } from '../../../../shared/bots/bot-insight'

function useKindLabels(): Record<InsightKind, string> {
  const t = useTranslate()
  return {
    finding: t('bots.insights.kind.finding', 'Finding'),
    question: t('bots.insights.kind.question', 'Open question'),
    risk: t('bots.insights.kind.risk', 'Risk'),
    idea: t('bots.insights.kind.idea', 'Idea')
  }
}

/** The kind beside a row's title, where the group label alone does not say it. */
export function InsightKindTag({ kind }: { kind: InsightKind }): React.JSX.Element {
  return <span className="shrink-0 text-2xs text-muted-foreground">{useKindLabels()[kind]}</span>
}

export function InsightMeta({
  kind,
  confidence
}: {
  kind: InsightKind
  confidence?: InsightConfidence
}): React.JSX.Element {
  const t = useTranslate()
  const kinds = useKindLabels()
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
