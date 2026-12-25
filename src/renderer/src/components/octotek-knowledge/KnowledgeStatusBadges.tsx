import React from 'react'
import { Badge } from '@/components/ui/badge'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type { KbItem } from '../../../../shared/octotek/knowledge'

export function KnowledgeStatusBadges({
  item,
  personal
}: {
  item: KbItem
  personal: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const status = item.file?.status
  return (
    <>
      {/* Nothing in a person's own library is shared, so access badges would only confuse. */}
      {personal ? null : item.access === 'shared' ? (
        <Badge variant="compactOutline">{t('octotek.knowledge.badge.shared', 'Shared')}</Badge>
      ) : item.access === 'restricted' && !item.open ? (
        <Badge variant="compactOutline">
          {t('octotek.knowledge.badge.restricted', 'Restricted')}
        </Badge>
      ) : null}
      {status === 'uploading' || status === 'queued' || status === 'processing' ? (
        <Badge variant="compactMuted">
          <LoadingSpinner className="size-3" />
          {status === 'uploading'
            ? t('octotek.knowledge.badge.uploading', 'Uploading')
            : t('octotek.knowledge.badge.reading', 'Reading')}
        </Badge>
      ) : null}
    </>
  )
}
