import React, { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  groupKbImportReasons,
  type KbImportReportRow,
  type KbImportSkipGroup
} from '../../../../shared/octotek/knowledge-imports'
import { kbImportReasonText } from './knowledge-import-labels'
import { kbCount } from './knowledge-import-numbers'

const SHOWN_PER_REASON = 200
const SHOWN_CLOSED = 5

/** The whole report as text a person can paste into a message or a sheet. */
export function kbImportReportText(rows: readonly KbImportReportRow[], t: Translate): string {
  return rows
    .map((row) => {
      const outcome =
        row.outcome === 'failed'
          ? t('octotek.knowledge.import.failed', 'Failed')
          : t('octotek.knowledge.import.skipped', 'Skipped')
      return `${outcome}\t${row.path}\t${kbImportReasonText(row.reason, t)}`
    })
    .join('\n')
}

function Group({ group }: { group: KbImportSkipGroup }): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const shown = open ? group.examples : group.examples.slice(0, SHOWN_CLOSED)
  const more = group.count - shown.length
  const text = t('octotek.knowledge.import.moreOf', 'and {{more}} more', {
    more: kbCount(more)
  })
  return (
    <div className="mt-1.5 min-w-0">
      <p className="text-xs text-muted-foreground">
        {kbImportReasonText(group.reason, t)} ({kbCount(group.count)})
      </p>
      <ul className="mt-0.5 text-[13px]">
        {shown.map((path, index) => (
          <li key={`${index}:${path}`} className="truncate" title={path}>
            {path}
          </li>
        ))}
      </ul>
      {more <= 0 ? null : open ? (
        <p className="text-xs text-muted-foreground">{text}</p>
      ) : (
        <Button
          type="button"
          variant="link"
          size="inlineText"
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          {text}
        </Button>
      )}
    </div>
  )
}

function Section({
  title,
  rows
}: {
  title: string
  rows: readonly KbImportReportRow[]
}): React.JSX.Element | null {
  if (rows.length === 0) {
    return null
  }
  return (
    <section className="min-w-0">
      <h3 className="text-xs font-semibold">
        {title} <span className="font-normal text-muted-foreground">{kbCount(rows.length)}</span>
      </h3>
      {groupKbImportReasons(rows, SHOWN_PER_REASON).map((group) => (
        <Group key={group.reason} group={group} />
      ))}
    </section>
  )
}

/** Failed and skipped files with the reason for each, and a way to copy all of it. */
export function KnowledgeImportReport({
  rows
}: {
  rows: readonly KbImportReportRow[]
}): React.JSX.Element {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  if (rows.length === 0) {
    return (
      <p className="text-[13px] text-muted-foreground">
        {t('octotek.knowledge.import.reportEmpty', 'No file failed or was skipped.')}
      </p>
    )
  }
  return (
    <div className="grid min-w-0 gap-3">
      <div className="scrollbar-sleek grid max-h-72 min-w-0 gap-3 overflow-y-auto rounded-md border border-border px-3 py-2">
        <Section
          title={t('octotek.knowledge.import.failed', 'Failed')}
          rows={rows.filter((row) => row.outcome === 'failed')}
        />
        <Section
          title={t('octotek.knowledge.import.skipped', 'Skipped')}
          rows={rows.filter((row) => row.outcome === 'skipped')}
        />
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        onClick={() => {
          void window.api.ui.writeClipboardText(kbImportReportText(rows, t)).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 2000)
          })
        }}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        <span className="inline-block w-24 text-left">
          {copied
            ? t('octotek.knowledge.import.copied', 'Copied')
            : t('octotek.knowledge.import.copyReport', 'Copy report')}
        </span>
      </Button>
    </div>
  )
}
