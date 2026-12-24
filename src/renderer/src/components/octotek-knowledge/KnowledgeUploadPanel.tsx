import React, { useRef, useState } from 'react'
import { AlertCircle, Check, ChevronDown, Clock, X } from 'lucide-react'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Progress } from '@/components/ui/progress'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatFileSize } from '../../../../shared/text/format-bytes'
import { kbCount } from './knowledge-import-numbers'
import { kbErrorText, kbReadFailureText } from './knowledge-labels'
import type { KbUploadRow } from './use-knowledge-uploads'

function RowState({ row }: { row: KbUploadRow }): React.JSX.Element {
  const t = useTranslate()
  switch (row.state) {
    case 'waiting':
      return (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Clock className="size-3.5" aria-hidden />
          {t('octotek.knowledge.upload.waiting', 'Waiting')}
        </span>
      )
    case 'uploading':
      return (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <LoadingSpinner className="size-3.5" />
          {t('octotek.knowledge.badge.uploading', 'Uploading')}
        </span>
      )
    case 'reading':
      return (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <LoadingSpinner className="size-3.5" />
          {t('octotek.knowledge.badge.reading', 'Reading')}
        </span>
      )
    case 'done':
      return (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Check className="size-3.5 text-status-success" aria-hidden />
          {t('octotek.knowledge.upload.done', 'Done')}
        </span>
      )
    case 'failed':
      return (
        <span className="flex items-center gap-1.5 text-destructive">
          <AlertCircle className="size-3.5" aria-hidden />
          {row.readFailure
            ? t('octotek.knowledge.upload.notRead', 'Could not read')
            : t('octotek.knowledge.upload.failed', 'Not uploaded')}
        </span>
      )
  }
}

/** Every file of the current batch with where it stands; stays until the person closes it. */
export function KnowledgeUploadPanel({
  rows,
  onClose
}: {
  rows: readonly KbUploadRow[]
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [folded, setFolded] = useState(false)
  const panel = useRef<HTMLElement | null>(null)
  // The round terminal button moves off the panel instead of covering its last rows.
  useKeepFloatingTerminalTriggerClear(panel, rows.length > 0)
  if (rows.length === 0) {
    return null
  }
  const ended = rows.filter((row) => row.state === 'done' || row.state === 'failed').length
  const failed = rows.filter((row) => row.state === 'failed').length
  const busy = ended < rows.length
  const title = busy
    ? t('octotek.knowledge.upload.progress', 'Uploading {{done}} of {{total}}', {
        done: kbCount(Math.min(ended + 1, rows.length)),
        total: kbCount(rows.length)
      })
    : failed > 0
      ? t('octotek.knowledge.upload.endedWithFailures', '{{failed}} of {{total}} not added', {
          failed: kbCount(failed),
          total: kbCount(rows.length)
        })
      : t('octotek.knowledge.upload.allDone', 'Uploads finished')
  return (
    <section
      ref={panel}
      aria-label={t('octotek.knowledge.upload.label', 'Uploads')}
      className="absolute right-(--rail-page-gutter) bottom-4 z-40 flex max-h-[min(22rem,70%)] w-[min(24rem,calc(100%-2*var(--rail-page-gutter)))] flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-floating"
    >
      <header className="flex shrink-0 items-center gap-2 py-2 pr-2 pl-3">
        <h2 className="min-w-0 flex-1 truncate text-xs font-semibold" aria-live="polite">
          {title}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-expanded={!folded}
          aria-label={
            folded
              ? t('octotek.knowledge.upload.show', 'Show uploads')
              : t('octotek.knowledge.upload.hide', 'Hide uploads')
          }
          onClick={() => setFolded((value) => !value)}
        >
          <ChevronDown
            className={cn(
              'size-3.5 transition-transform motion-reduce:transition-none',
              folded && 'rotate-180'
            )}
          />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={busy}
          aria-label={t('octotek.knowledge.upload.close', 'Close uploads')}
          onClick={onClose}
        >
          <X className="size-3.5" />
        </Button>
      </header>
      <Progress value={(ended / rows.length) * 100} aria-label={title} className="h-0.5 shrink-0" />
      {folded ? null : (
        <ul className="scrollbar-sleek min-h-0 overflow-y-auto py-1">
          {rows.map((row) => (
            <li key={row.id} className="px-3 py-1.5 text-xs">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate font-medium" title={row.name}>
                  {row.name}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {formatFileSize(row.bytes)}
                </span>
                <span className="w-28 shrink-0 whitespace-nowrap">
                  <RowState row={row} />
                </span>
              </div>
              {row.state === 'failed' ? (
                <p className="mt-0.5 text-muted-foreground">
                  {row.readFailure
                    ? kbReadFailureText(row.error, t)
                    : kbErrorText(row.error ?? '', t)}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
