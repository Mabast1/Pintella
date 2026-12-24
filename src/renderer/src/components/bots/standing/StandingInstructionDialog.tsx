// One standing instruction: what it may do, what it did lately, and its owner's controls.
import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { formatAutomationDateTime } from '@/components/automations/automation-page-parts'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import type { StandingLogEntry } from '../../../../../shared/bots/standing-instruction-log-entry'
import type { StandingInstructionView } from '../../../../../shared/bots/standing-instruction-view'
import { botToolErrorMessage } from '../tools/bot-tools-client'
import { WebhookCopyUrlButton } from '../webhooks/WebhookCopyUrlButton'
import {
  standingFilledText,
  type StandingStepChoice
} from '../../../../../shared/bots/standing-instruction-words'
import type { StandingStep } from '../../../../../shared/bots/standing-instruction'
import { resultLabel } from './standing-copy'
import { mayAct, StandingTermsView } from './StandingTerms'
import { useStandingDrafts } from './use-standing-drafts'

function Recent({
  entries,
  steps,
  hasRun,
  onOpenLink
}: {
  entries: readonly StandingLogEntry[]
  hasRun: boolean
  steps: readonly StandingStep[]
  onOpenLink: (url: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <section className="space-y-1.5">
      <h4 className="text-xs font-semibold text-muted-foreground">
        {t('bots.standing.detail.recent', 'Lately')}
      </h4>
      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {hasRun
            ? t('bots.standing.detail.nothingNeeded', 'Nothing needed doing.')
            : t('bots.standing.detail.none', 'Nothing yet.')}
        </p>
      ) : null}
      {entries
        .map((entry) => ({ ...entry, filled: standingFilledText(entry, steps) }))
        .map(({ key, at, label, result, summary, link, cause, filled }) => (
          <div key={`${key}-${at}`} className="flex items-start gap-2 text-xs">
            <div className="min-w-0 flex-1 wrap-anywhere">
              <p className="text-foreground">{label}</p>
              {filled ? <p className="text-foreground select-text">{filled}</p> : null}
              <p className="text-muted-foreground">
                {[
                  resultLabel(result) === label ? null : resultLabel(result),
                  cause,
                  formatAutomationDateTime(at)
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {summary && summary !== label && summary !== resultLabel(result) ? (
                <p className="text-muted-foreground select-text">{summary}</p>
              ) : null}
            </div>
            {link ? (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t('bots.standing.detail.open', 'Open: {{label}}', { label })}
                onClick={() => onOpenLink(link)}
              >
                <ExternalLink />
              </Button>
            ) : null}
          </div>
        ))}
    </section>
  )
}

export function StandingInstructionDialog({
  bot,
  instruction,
  recent,
  onClose,
  onChoose,
  onTry,
  onRemove,
  onOpenLink
}: {
  bot: Bot
  instruction: StandingInstructionView
  recent: readonly StandingLogEntry[]
  onClose: () => void
  onChoose: (steps: StandingStepChoice[]) => Promise<unknown>
  onTry: () => Promise<unknown>
  onRemove: () => Promise<unknown>
  onOpenLink: (url: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const choice = useStandingDrafts(instruction.steps)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null)
  const run = (work: Promise<unknown>, done?: () => void): void => {
    setBusy(true)
    setNote(null)
    void work
      .then(done, (caught: unknown) => setNote({ text: botToolErrorMessage(caught), failed: true }))
      .finally(() => setBusy(false))
  }
  const { trialLeft, hookId, enabled, lastRun } = instruction
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{instruction.name}</DialogTitle>
          <DialogDescription>
            {trialLeft > 0 && mayAct(instruction.steps, choice.drafts)
              ? t(
                  'bots.standing.detail.trial',
                  'Its next {{count}} actions ask you first. Then it follows your choices below.',
                  {
                    count: trialLeft,
                    defaultValue_one:
                      'Its next action asks you first. Then it follows your choices below.'
                  }
                )
              : t(
                  'bots.standing.detail.change',
                  'To change what it watches or does, tell {{name}} in chat.',
                  { name: bot.name }
                )}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1 scrollbar-sleek">
          <StandingTermsView
            terms={instruction}
            drafts={choice.drafts}
            disabled={busy}
            onDraft={choice.change}
          />
          {choice.changed ? (
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={busy || !choice.choices}
                onClick={() => choice.choices && run(onChoose(choice.choices), choice.reset)}
              >
                {t('bots.standing.detail.save', 'Save choices')}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={choice.reset}>
                {t('bots.standing.detail.cancel', 'Cancel')}
              </Button>
            </div>
          ) : null}
          {hookId ? (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                {t(
                  'bots.standing.card.webhook',
                  'Paste this URL in the other app’s webhook settings. It starts the instruction.'
                )}
              </p>
              <WebhookCopyUrlButton target={botTarget(bot)} hookId={hookId} botName={bot.name} />
            </div>
          ) : null}
          {lastRun?.error ? (
            <p className="text-xs text-destructive wrap-anywhere">
              {t('bots.standing.detail.lastError', 'Last time it couldn’t finish: {{error}}', {
                error: lastRun.error
              })}
            </p>
          ) : null}
          {lastRun && !lastRun.error ? (
            <p className="text-xs text-muted-foreground">
              {t('bots.standing.detail.lastRun', 'Last ran {{time}}.', {
                time: formatAutomationDateTime(lastRun.at)
              })}
            </p>
          ) : null}
          <Recent
            hasRun={lastRun !== undefined && !lastRun.error}
            entries={recent}
            steps={instruction.steps}
            onOpenLink={onOpenLink}
          />
          {note ? (
            <p
              role={note.failed ? 'alert' : 'status'}
              className={
                note.failed
                  ? 'text-xs text-destructive wrap-anywhere'
                  : 'text-xs text-muted-foreground'
              }
            >
              {note.text}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={() => run(onRemove(), onClose)}
          >
            {t('bots.standing.detail.remove', 'Remove')}
          </Button>
          {instruction.canTry ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !enabled}
              onClick={() =>
                run(onTry(), () =>
                  setNote({
                    text: t(
                      'bots.standing.detail.tried',
                      'Started. What it does shows here in a minute or so. If nothing needs doing, only the time of its last run changes.'
                    ),
                    failed: false
                  })
                )
              }
            >
              {t('bots.standing.detail.try', 'Try it now')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
