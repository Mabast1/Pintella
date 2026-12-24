import React, { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Progress } from '@/components/ui/progress'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  isKbImportJobOver,
  type KbImportJob,
  type KbImportReportRow
} from '../../../../shared/octotek/knowledge-imports'
import { KnowledgeImportReport } from './KnowledgeImportReport'
import { kb } from './knowledge-client'
import { kbImportReasonText } from './knowledge-import-labels'
import { kbCount } from './knowledge-import-numbers'

/** How far an import is: half for each file sent, half for each file read to its end. */
export const kbImportPercent = (job: KbImportJob): number =>
  job.total === 0
    ? 100
    : Math.min(100, ((job.handled + job.ready + job.failed) / (2 * job.total)) * 100)

export function kbImportTitle(job: KbImportJob, t: Translate): string {
  const name = job.sourceName
  if (job.state === 'canceled') {
    return t('octotek.knowledge.import.titleCanceled', 'Import of "{{name}}" canceled', { name })
  }
  if (job.state === 'done') {
    return job.error
      ? t('octotek.knowledge.import.titleStopped', 'Import of "{{name}}" stopped early', { name })
      : t('octotek.knowledge.import.titleDone', 'Import of "{{name}}" finished', { name })
  }
  return t('octotek.knowledge.import.titleRunning', 'Importing "{{name}}"', { name })
}

function Count({
  label,
  value,
  tone
}: {
  label: string
  value: string
  tone?: 'bad'
}): React.JSX.Element {
  return (
    <div className="min-w-0 rounded-md border border-border px-2.5 py-2">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd
        className={
          tone === 'bad'
            ? 'truncate text-sm font-medium tabular-nums text-destructive'
            : 'truncate text-sm font-medium tabular-nums'
        }
      >
        {value}
      </dd>
    </div>
  )
}

/** One import: its progress while it runs, then the report of what failed or was skipped. */
export function KnowledgeImportJobDialog({
  job,
  report: givenReport,
  onCancel,
  onClose
}: {
  job: KbImportJob
  /** Fixtures pass the report; the page loads it when the import ends. */
  report?: KbImportReportRow[]
  onCancel: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const over = isKbImportJobOver(job)
  const [loaded, setLoaded] = useState<KbImportReportRow[] | null>(null)
  const report = givenReport ?? loaded
  useEffect(() => {
    if (!over || givenReport) {
      return
    }
    let stale = false
    void kb()
      .importJobReport(job.jobId)
      .then((rows) => {
        if (!stale) {
          setLoaded(rows)
        }
      })
    return () => {
      stale = true
    }
  }, [givenReport, job.jobId, over])

  const description = over
    ? job.state === 'canceled'
      ? t(
          'octotek.knowledge.import.canceledBody',
          'Files that were already uploaded stay in the folder.'
        )
      : job.error
        ? `${kbImportReasonText(job.error, t)}.`
        : job.reading > 0
          ? t(
              'octotek.knowledge.import.stillReading',
              'Some files are still being read. They show up in search when they are ready.'
            )
          : t('octotek.knowledge.import.doneBody', 'The files that are ready can be searched now.')
    : job.canceling
      ? t(
          'octotek.knowledge.import.cancelingBody',
          'Canceling… Files that were already uploaded stay in the folder.'
        )
      : job.state === 'reading'
        ? t(
            'octotek.knowledge.import.readingBody',
            'Everything is uploaded. The files are being read so they can be searched.'
          )
        : t(
            'octotek.knowledge.import.runningBody',
            'You can close this and keep working. The import keeps running.'
          )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="form" scrollable>
        <DialogHeader>
          <DialogTitle>{kbImportTitle(job, t)}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-3">
          <div className="grid gap-1.5">
            <p className="text-[13px] tabular-nums">
              {t('octotek.knowledge.import.uploadedOf', '{{done}} of {{total}} files uploaded', {
                done: kbCount(job.uploaded),
                total: kbCount(job.total)
              })}
            </p>
            {over ? null : (
              <Progress value={kbImportPercent(job)} aria-label={kbImportTitle(job, t)} />
            )}
          </div>
          <dl className="grid grid-cols-4 gap-2">
            <Count
              label={t('octotek.knowledge.import.reading', 'Being read')}
              value={kbCount(job.reading)}
            />
            <Count
              label={t('octotek.knowledge.import.ready', 'Ready')}
              value={kbCount(job.ready)}
            />
            <Count
              label={t('octotek.knowledge.import.failed', 'Failed')}
              value={kbCount(job.failed)}
              tone={job.failed > 0 ? 'bad' : undefined}
            />
            <Count
              label={t('octotek.knowledge.import.skipped', 'Skipped')}
              value={kbCount(job.skipped)}
            />
          </dl>
          {over ? (
            report ? (
              <KnowledgeImportReport rows={report} />
            ) : (
              <div className="flex h-16 items-center justify-center" role="status">
                <LoadingSpinner className="size-4" />
              </div>
            )
          ) : null}
        </div>
        <DialogFooter>
          {over ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={job.canceling}
              onClick={onCancel}
            >
              <span className="inline-block w-24">
                {job.canceling
                  ? t('octotek.knowledge.import.canceling', 'Canceling')
                  : t('octotek.knowledge.import.cancel', 'Cancel import')}
              </span>
            </Button>
          )}
          <Button type="button" size="sm" onClick={onClose}>
            {over
              ? t('octotek.knowledge.share.done', 'Done')
              : t('octotek.knowledge.import.hide', 'Close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
