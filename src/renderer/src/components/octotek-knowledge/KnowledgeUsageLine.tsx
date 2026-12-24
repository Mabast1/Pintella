import { useEffect, useState } from 'react'
import { Progress } from '@/components/ui/progress'
import { useTranslate } from '@/i18n/use-translate'
import type { KbUsage } from '../../../../shared/octotek/knowledge'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import { formatFileSize } from '../../../../shared/text/format-bytes'
import { kb } from './knowledge-client'
import { kbCount } from './knowledge-import-numbers'

/** A quiet footer: how much is stored against the plan. Hidden for people who may not see it. */
export function KnowledgeUsageLine({
  scope,
  refreshKey
}: {
  scope: KbScope
  /** Changes after an upload or a delete, so the numbers follow. */
  refreshKey: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const [usage, setUsage] = useState<KbUsage | null>(null)
  useEffect(() => {
    let stale = false
    void kb()
      .usage(scope)
      .then((answer) => {
        if (!stale) {
          setUsage(answer.ok ? answer.value : null)
        }
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [refreshKey, scope])
  if (!usage) {
    return null
  }
  const documents =
    usage.documentLimit === null
      ? t('octotek.knowledge.usage.documentsShown', '{{shown}} documents', {
          count: usage.documents,
          shown: kbCount(usage.documents),
          defaultValue_one: '{{shown}} document'
        })
      : t('octotek.knowledge.usage.documentsOf', '{{used}} of {{limit}} documents', {
          used: kbCount(usage.documents),
          limit: kbCount(usage.documentLimit)
        })
  const storage =
    usage.storageLimitBytes === null
      ? t('octotek.knowledge.usage.storage', '{{used}} used', {
          used: formatFileSize(usage.storageBytes)
        })
      : t('octotek.knowledge.usage.storageOf', '{{used}} of {{limit}} used', {
          used: formatFileSize(usage.storageBytes),
          limit: formatFileSize(usage.storageLimitBytes)
        })
  const share =
    usage.storageLimitBytes && usage.storageLimitBytes > 0
      ? Math.min(100, (usage.storageBytes / usage.storageLimitBytes) * 100)
      : null
  return (
    <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-border px-(--rail-page-gutter) text-2xs text-muted-foreground">
      <span className="truncate tabular-nums">{documents}</span>
      <span aria-hidden>·</span>
      <span className="truncate tabular-nums">{storage}</span>
      {share === null ? null : (
        <Progress
          value={share}
          aria-label={t('octotek.knowledge.usage.storageLabel', 'Storage used')}
          className="h-1 w-24 shrink-0"
        />
      )}
    </footer>
  )
}
