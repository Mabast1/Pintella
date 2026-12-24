// Something a standing instruction told its owner, or may have done, until they press Got it.
import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { formatAutomationDateTime } from '@/components/automations/automation-page-parts'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { StandingLogEntry } from '../../../../../shared/bots/standing-instruction-log-entry'
import type { StandingInstructionView } from '../../../../../shared/bots/standing-instruction-view'
import { standingFilledText } from '../../../../../shared/bots/standing-instruction-words'
import { botToolErrorMessage } from '../tools/bot-tools-client'
import { resultLabel } from './standing-copy'

export function StandingNewsRow({
  entry,
  instruction,
  onSeen,
  onOpenLink
}: {
  entry: StandingLogEntry
  instruction?: StandingInstructionView
  onSeen: () => Promise<unknown>
  onOpenLink: (url: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { link } = entry
  const filled = entry.stepId ? standingFilledText(entry, instruction?.steps) : null
  const text = entry.stepId
    ? [entry.label, filled].filter(Boolean).join(': ')
    : (entry.summary ?? entry.label)
  return (
    <div className="space-y-1.5 px-2 py-1.5">
      <div className="space-y-0.5 wrap-anywhere">
        <p className="text-sm whitespace-pre-wrap text-foreground select-text">{text}</p>
        {entry.result === 'unknown' ? (
          <p className="text-xs text-status-warning-text">{resultLabel('unknown')}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {[instruction?.name, entry.cause, formatAutomationDateTime(entry.at)]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            setError(null)
            void onSeen()
              .catch((caught: unknown) => setError(botToolErrorMessage(caught)))
              .finally(() => setBusy(false))
          }}
        >
          {t('bots.standing.news.gotIt', 'Got it')}
        </Button>
        {link ? (
          <Button size="xs" variant="ghost" onClick={() => onOpenLink(link)}>
            {t('bots.standing.waiting.open', 'Open')}
            <ExternalLink />
          </Button>
        ) : null}
      </div>
    </div>
  )
}
