import React, { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { kbServerError } from '../../../../shared/octotek/knowledge'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import type { KbImportGroup, KbImportReportRow } from '../../../../shared/octotek/knowledge-imports'
import { KnowledgeImportReport } from './KnowledgeImportReport'
import { kb } from './knowledge-client'
import { kbErrorText } from './knowledge-labels'
import { kbCount, kbImportWhen } from './knowledge-import-numbers'

function statusLabel(row: KbImportGroup, t: Translate): string {
  switch (row.status) {
    case 'running':
      return t('octotek.knowledge.import.statusRunning', 'Running')
    case 'canceled':
      return t('octotek.knowledge.import.statusCanceled', 'Canceled')
    case 'done':
      return t('octotek.knowledge.import.statusDone', 'Finished')
  }
}

/** The last imports the service remembers; each one opens its report. */
export function KnowledgeRecentImportsDialog({
  scope,
  onClose
}: {
  scope: KbScope
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [imports, setImports] = useState<KbImportGroup[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<KbImportGroup | null>(null)
  const [report, setReport] = useState<KbImportReportRow[] | null>(null)

  useEffect(() => {
    let stale = false
    void kb()
      .imports(scope)
      .catch(kbServerError)
      .then((answer) => {
        if (stale) {
          return
        }
        if (answer.ok) {
          setImports(answer.value)
        } else {
          setError(answer.error)
        }
      })
    return () => {
      stale = true
    }
  }, [scope])

  const show = (row: KbImportGroup): void => {
    setOpen(row)
    setReport(null)
    setError(null)
    void kb()
      .importReport(scope, row.ids)
      .catch(kbServerError)
      .then((answer) => {
        if (answer.ok) {
          setReport(answer.value)
        } else {
          setError(answer.error)
        }
      })
  }

  const facts = (row: KbImportGroup): string =>
    t(
      'octotek.knowledge.import.rowDone',
      '{{ready}} ready · {{failed}} failed · {{skipped}} skipped',
      {
        ready: kbCount(row.totals.filesDone),
        failed: kbCount(row.totals.filesFailed),
        skipped: kbCount(row.totals.filesSkipped)
      }
    )

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="form" scrollable>
        <DialogHeader>
          <DialogTitle>
            {open
              ? t('octotek.knowledge.import.reportTitle', 'Report for "{{name}}"', {
                  name: open.sourceName
                })
              : t('octotek.knowledge.import.recent', 'Recent imports')}
          </DialogTitle>
          <DialogDescription>
            {open
              ? `${kbImportWhen(open.createdAt)} · ${statusLabel(open, t)} · ${facts(open)}`
              : t(
                  'octotek.knowledge.import.recentBody',
                  'The last imports into this library. Open one to see what failed or was skipped.'
                )}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          report ? (
            <KnowledgeImportReport rows={report} />
          ) : error ? null : (
            <div className="flex h-24 items-center justify-center" role="status">
              <LoadingSpinner className="size-4" />
            </div>
          )
        ) : imports === null ? (
          error ? null : (
            <div className="flex h-24 items-center justify-center" role="status">
              <LoadingSpinner className="size-4" />
            </div>
          )
        ) : imports.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">
            {t('octotek.knowledge.import.recentEmpty', 'No imports yet.')}
          </p>
        ) : (
          <ul className="scrollbar-sleek max-h-80 divide-y divide-border/50 overflow-y-auto">
            {imports.map((row) => (
              <li key={row.ids.join(':')}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-sm px-1 py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent"
                  onClick={() => show(row)}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{row.sourceName}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {kbImportWhen(row.createdAt)} · {facts(row)}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {statusLabel(row, t)}
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        {error ? <DialogError>{kbErrorText(error, t)}</DialogError> : null}
        <DialogFooter
          start={
            open ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOpen(null)
                  setError(null)
                }}
              >
                <ChevronLeft className="size-3.5" />
                {t('octotek.knowledge.import.recent', 'Recent imports')}
              </Button>
            ) : undefined
          }
        >
          <Button type="button" size="sm" onClick={onClose}>
            {t('octotek.knowledge.share.done', 'Done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
