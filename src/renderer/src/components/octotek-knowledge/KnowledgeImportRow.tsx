import React from 'react'
import { AlertCircle, Check, FolderUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { useTranslate } from '@/i18n/use-translate'
import { isKbImportJobOver, type KbImportJob } from '../../../../shared/octotek/knowledge-imports'
import { kbImportPercent, kbImportTitle } from './KnowledgeImportJobDialog'
import { kbCount } from './knowledge-import-numbers'

/** One line per import above the list: where it stands, and the way to its details. */
export function KnowledgeImportRow({
  job,
  onOpen,
  onCancel,
  onDismiss
}: {
  job: KbImportJob
  onOpen: () => void
  onCancel: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const over = isKbImportJobOver(job)
  const trouble = job.failed > 0 || job.error !== null
  const facts = over
    ? t(
        'octotek.knowledge.import.rowDone',
        '{{ready}} ready · {{failed}} failed · {{skipped}} skipped',
        {
          ready: kbCount(job.ready),
          failed: kbCount(job.failed),
          skipped: kbCount(job.skipped)
        }
      )
    : t(
        'octotek.knowledge.import.rowRunning',
        '{{uploaded}} of {{total}} uploaded · {{ready}} ready · {{failed}} failed',
        {
          uploaded: kbCount(job.uploaded),
          total: kbCount(job.total),
          ready: kbCount(job.ready),
          failed: kbCount(job.failed)
        }
      )
  return (
    <div
      role="status"
      className="flex min-h-9 shrink-0 items-center gap-3 border-b border-border px-(--rail-page-gutter) py-1.5 text-xs"
    >
      {over ? (
        trouble ? (
          <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
        ) : (
          <Check className="size-3.5 shrink-0 text-status-success" aria-hidden />
        )
      ) : (
        <FolderUp className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <span className="min-w-0 shrink truncate font-medium">{kbImportTitle(job, t)}</span>
      <span className="min-w-0 flex-1 truncate tabular-nums text-muted-foreground">{facts}</span>
      {over ? null : (
        <Progress
          value={kbImportPercent(job)}
          aria-label={kbImportTitle(job, t)}
          className="h-1 w-28 shrink-0 @max-[40rem]/rail-page:hidden"
        />
      )}
      <Button type="button" variant="ghost" size="xs" onClick={onOpen}>
        {over
          ? t('octotek.knowledge.import.viewReport', 'View report')
          : t('octotek.knowledge.import.details', 'Details')}
      </Button>
      {over ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('octotek.knowledge.import.dismiss', 'Dismiss')}
          onClick={onDismiss}
        >
          <X className="size-3.5" />
        </Button>
      ) : (
        <Button type="button" variant="ghost" size="xs" disabled={job.canceling} onClick={onCancel}>
          {t('octotek.knowledge.import.cancelShort', 'Cancel')}
        </Button>
      )}
    </div>
  )
}
