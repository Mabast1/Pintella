import React, { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { kbServerError, type KbResult } from '../../../../shared/octotek/knowledge'
import type { KbDriveAnswer, KbDriveFile } from '../../../../shared/octotek/knowledge-drive'
import { KnowledgeDriveTrouble } from './KnowledgeDriveTrouble'
import { kb } from './knowledge-client'
import { kbImportWhen } from './knowledge-import-numbers'
import { kbErrorText } from './knowledge-labels'

// Longer than Knowledge's own search: every question counts against Google's daily allowance.
const DEBOUNCE_MS = 700

function DriveResult({ file }: { file: KbDriveFile }): React.JSX.Element {
  const { url } = file
  const facts = [file.owner, file.modifiedTime ? kbImportWhen(file.modifiedTime) : null]
    .filter(Boolean)
    .join(' · ')
  return (
    <li className="border-b border-border/50 px-(--rail-page-gutter) py-3 last:border-b-0">
      {url ? (
        <button
          type="button"
          className="flex max-w-full items-center gap-1.5 rounded-sm text-left text-sm font-medium outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          onClick={() => void kb().openDriveFile(url)}
        >
          <span className="truncate">{file.title}</span>
          <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      ) : (
        <p className="truncate text-sm font-medium">{file.title}</p>
      )}
      <p className="truncate text-xs text-muted-foreground">{facts}</p>
      {file.snippet ? (
        <p className="mt-1.5 line-clamp-3 text-[13px] leading-5 text-foreground/85">
          {file.snippet}
        </p>
      ) : null}
    </li>
  )
}

/** Matches from the person's own Google Drive, asked live and never saved. */
export function KnowledgeDriveResults({ query }: { query: string }): React.JSX.Element {
  const t = useTranslate()
  const headingId = React.useId()
  const [settled, setSettled] = useState<{ query: string; answer: KbResult<KbDriveAnswer> } | null>(
    null
  )
  useEffect(() => {
    let stale = false
    const timer = setTimeout(() => {
      void kb()
        .driveSearch(query)
        .catch(kbServerError)
        .then((answer) => {
          if (!stale) {
            setSettled({ query, answer })
          }
        })
    }, DEBOUNCE_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [query])

  const answer = settled?.query === query ? settled.answer : null
  const found = answer?.ok ? answer.value : null
  return (
    <section aria-labelledby={headingId} className="border-t border-border">
      <h2
        id={headingId}
        className="flex items-center gap-2 px-(--rail-page-gutter) pt-3 pb-1 text-xs text-muted-foreground"
      >
        {t('octotek.knowledge.drive.results', 'From your Google Drive, only you see these')}
        {answer ? null : <LoadingSpinner className="size-3" />}
      </h2>
      {found?.state === 'ready' && found.files.length > 0 ? (
        <ul>
          {found.files.map((file) => (
            <DriveResult key={file.id} file={file} />
          ))}
        </ul>
      ) : answer ? (
        <div className="px-(--rail-page-gutter) pt-1 pb-4">
          {found && found.state !== 'ready' ? (
            <KnowledgeDriveTrouble trouble={found} />
          ) : (
            <p className="text-[13px] text-muted-foreground" role="status">
              {answer.ok
                ? t('octotek.knowledge.drive.noMatch', 'Nothing in your Drive matches.')
                : kbErrorText(answer.error, t)}
            </p>
          )}
        </div>
      ) : null}
    </section>
  )
}
