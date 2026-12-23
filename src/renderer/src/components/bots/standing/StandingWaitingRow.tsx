// An action that waits for its owner: exactly what would happen, and Do it, Edit or Skip.
import { useId, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { StandingLogEntry } from '../../../../../shared/bots/standing-instruction-log-entry'
import {
  editableFields,
  standingAppName,
  standingFieldName,
  standingValueText
} from '../../../../../shared/bots/standing-instruction-words'
import { botToolErrorMessage } from '../bot-tools-client'
import type { StandingAnswerResult } from './standing-client'

export type StandingAnswer = (
  key: string,
  answer: 'do' | 'skip',
  edited?: Record<string, string>
) => Promise<{ result: StandingAnswerResult }>

export function StandingWaitingRow({
  entry,
  instructionName,
  onAnswer,
  onOpenLink
}: {
  entry: StandingLogEntry
  instructionName?: string
  onAnswer: StandingAnswer
  onOpenLink: (url: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const [edited, setEdited] = useState<Record<string, string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const editable = editableFields(entry)
  const link = entry.link
  // An email that is sent by this press, whether from its saved draft or as written here.
  const sends =
    entry.draftRef !== undefined ||
    (entry.step?.target.via === 'google' && entry.step.target.operation === 'gmail.send')
  const answer = (choice: 'do' | 'skip'): void => {
    const changed = Object.fromEntries(
      editable.flatMap(([field, value]) =>
        edited?.[field] !== undefined && edited[field] !== value ? [[field, edited[field]]] : []
      )
    )
    setBusy(true)
    setError(null)
    void onAnswer(entry.key, choice, choice === 'do' ? changed : {})
      .then(({ result }) => {
        if (result.status !== 'done' && result.status !== 'waiting') {
          setError(result.summary ?? t('bots.standing.waiting.failed', 'That didn’t work.'))
        }
      })
      .catch((caught: unknown) => setError(botToolErrorMessage(caught)))
      .finally(() => setBusy(false))
  }
  return (
    <div role="group" aria-label={entry.label} className="space-y-1.5 px-2 py-1.5">
      <div className="space-y-0.5 wrap-anywhere">
        <p className="text-sm text-foreground">{entry.label}</p>
        <p className="text-xs text-muted-foreground">
          {[entry.step ? standingAppName(entry.step.target) : null, instructionName, entry.cause]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      {entry.input ? (
        <dl className="max-h-60 space-y-1 overflow-y-auto scrollbar-sleek text-xs select-text">
          {Object.entries(entry.input).map(([field, value]) => (
            <div key={field}>
              <dt className="text-muted-foreground">
                <label htmlFor={`${id}-${field}`}>{standingFieldName(field)}</label>
              </dt>
              <dd className="whitespace-pre-wrap text-foreground wrap-anywhere">
                {edited?.[field] !== undefined ? (
                  <Textarea
                    id={`${id}-${field}`}
                    value={edited[field]}
                    disabled={busy}
                    className="min-h-8 text-xs"
                    onChange={(event) => setEdited({ ...edited, [field]: event.target.value })}
                  />
                ) : (
                  (standingValueText(value) ??
                  t('bots.standing.terms.event', 'whatever started it'))
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {entry.summary ? (
        <p className="text-xs text-muted-foreground wrap-anywhere">{entry.summary}</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" disabled={busy} onClick={() => answer('do')}>
          {busy
            ? t('bots.standing.waiting.busy', 'Working…')
            : sends
              ? t('bots.standing.waiting.send', 'Send')
              : t('bots.standing.waiting.do', 'Do it')}
        </Button>
        {editable.length > 0 && !edited ? (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => setEdited(Object.fromEntries(editable))}
          >
            {t('bots.standing.waiting.edit', 'Edit')}
          </Button>
        ) : null}
        {link ? (
          <Button size="xs" variant="outline" onClick={() => onOpenLink(link)}>
            {entry.draftRef
              ? t('bots.standing.waiting.openDraft', 'Edit in Gmail')
              : t('bots.standing.waiting.open', 'Open')}
            <ExternalLink />
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => answer('skip')}>
          {t('bots.standing.waiting.skip', 'Skip')}
        </Button>
      </div>
    </div>
  )
}
