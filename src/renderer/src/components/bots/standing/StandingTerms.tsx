// What a standing instruction does, as its owner confirms it: when it starts, what it looks up, and
// each step with where it goes, what is fixed, what changes, and how much it may do alone.
import { useId } from 'react'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  STANDING_PERMISSIONS,
  type StandingRead,
  type StandingStep
} from '../../../../../shared/bots/standing-instruction'
import type { StandingTerms as Terms } from '../../../../../shared/bots/standing-instruction-proposal'
import {
  aloneProblem,
  standingFixed,
  startsOnEveryEmail,
  standingAppName,
  standingFieldName,
  standingKeyHeader,
  standingOperation,
  type StandingStepDraft,
  standingToolName,
  standingValueText,
  takesPeople
} from '../../../../../shared/bots/standing-instruction-words'
import { operationLabel, permissionLabel, standingWhen } from './standing-copy'

export type StandingDrafts = Record<string, StandingStepDraft>

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 text-foreground wrap-anywhere">{children}</dd>
    </div>
  )
}

/** The exact values a card fixes and the names of those a run fills in. */
function Fields({ entry }: { entry: StandingRead | StandingStep }): React.JSX.Element {
  const t = useTranslate()
  const pinned = standingFixed(entry)
  const operation = standingOperation(entry.target)
  const keyHeader = standingKeyHeader(entry.target)
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground wrap-anywhere">
      <p>
        {standingAppName(entry.target)}
        {' · '}
        {operation ? (
          operationLabel(operation)
        ) : (
          <span className="font-mono text-2xs">{standingToolName(entry.target)}</span>
        )}
      </p>
      {pinned.length > 0 ? (
        <p>
          {t('bots.standing.terms.always', 'Always the same.')}{' '}
          {pinned.map(([field, value], index) => (
            <span key={field}>
              {index > 0 ? '; ' : ''}
              {standingFieldName(field)}:{' '}
              <span className="text-foreground">
                {standingValueText(value) ?? t('bots.standing.terms.event', 'whatever started it')}
              </span>
            </span>
          ))}
        </p>
      ) : null}
      {keyHeader ? (
        <p>
          {t('bots.standing.terms.keyHeader', 'Sends your API key as {{header}}', {
            header: keyHeader
          })}
        </p>
      ) : null}
      {entry.open.length > 0 ? (
        <p>
          {t('bots.standing.terms.fills', 'Filled in each time: {{fields}}', {
            fields: entry.open.map(standingFieldName).join(', ')
          })}
        </p>
      ) : null}
    </div>
  )
}

function StepPermission({
  step,
  draft,
  disabled,
  onChange
}: {
  step: StandingStep
  draft: StandingStepDraft
  disabled: boolean
  onChange: (next: StandingStepDraft) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const problem = draft.permission === 'do' ? aloneProblem(step, draft.people) : null
  // Always asks whatever its owner picks, so the choice isn't offered.
  const neverAlone = aloneProblem(step, '') === 'always-asks'
  return (
    <div className="space-y-1.5">
      <Select
        value={draft.permission}
        disabled={disabled}
        onValueChange={(value) => {
          const permission = STANDING_PERMISSIONS.find((entry) => entry === value)
          if (permission) {
            onChange({ ...draft, permission })
          }
        }}
      >
        <SelectTrigger
          size="sm"
          className="w-full max-w-60"
          aria-label={t('bots.standing.terms.permissionFor', 'What it may do: {{step}}', {
            step: step.label
          })}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STANDING_PERMISSIONS.map((permission) => (
            <SelectItem
              key={permission}
              value={permission}
              disabled={permission === 'do' && neverAlone}
            >
              {permissionLabel(permission)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {neverAlone ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'bots.standing.terms.neverAlone',
            'It picks where this goes each time, so it asks you first.'
          )}
        </p>
      ) : null}
      {draft.permission === 'do' && takesPeople(step) ? (
        <div className="space-y-1">
          <label htmlFor={id} className="block text-xs text-foreground">
            {t('bots.standing.terms.people', 'Who it may write to without asking')}
          </label>
          <Input
            id={id}
            value={draft.people}
            disabled={disabled}
            placeholder={t(
              'bots.standing.terms.peoplePlaceholder',
              'dana@example.com, li@example.com'
            )}
            aria-invalid={problem === 'address'}
            className="h-8"
            onChange={(event) => onChange({ ...draft, people: event.target.value })}
          />
          <p
            className={
              problem === 'address' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'
            }
          >
            {problem === 'address'
              ? t(
                  'bots.standing.terms.addressWrong',
                  'Use full email addresses, with commas between them.'
                )
              : t('bots.standing.terms.others', 'Anything to someone else waits for you.')}
          </p>
        </div>
      ) : null}
    </div>
  )
}

/** Whether anything on it could ask first: one that only tells has no trial. */
export const mayAct = (steps: readonly StandingStep[], drafts: StandingDrafts): boolean =>
  steps.some(({ id }) => drafts[id].permission !== 'tell')

export function StandingTermsView({
  terms,
  drafts,
  disabled = false,
  onDraft
}: {
  terms: Terms
  drafts: StandingDrafts
  disabled?: boolean
  onDraft: (stepId: string, next: StandingStepDraft) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { watch, reads, steps, words } = terms
  return (
    <div className="space-y-3 text-sm">
      <dl className="space-y-1">
        <Fact label={t('bots.standing.terms.asked', 'Asked')}>{words}</Fact>
        <Fact label={t('bots.standing.terms.when', 'Starts')}>
          {standingWhen(watch)}
          {startsOnEveryEmail(watch) ? (
            <span className="block text-xs text-status-warning-text">
              {t(
                'bots.standing.terms.everyEmail',
                'Every email you get starts it, up to 100 a day. Ask for a sender or subject to narrow it.'
              )}
            </span>
          ) : null}
        </Fact>
      </dl>
      {reads.length > 0 ? (
        <section className="space-y-2">
          <h4 className="text-xs font-semibold text-muted-foreground">
            {t('bots.standing.terms.reads', 'May look up')}
          </h4>
          {reads.map((read) => (
            <div key={read.id} className="space-y-0.5">
              <p className="wrap-anywhere">{read.label}</p>
              <Fields entry={read} />
              {read.mayChange ? (
                <p className="text-xs text-status-warning-text">
                  {t(
                    'bots.standing.terms.mayChange',
                    '{{app}} doesn’t say this only looks things up. It runs without asking you.',
                    { app: standingAppName(read.target) }
                  )}
                </p>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
      <section className="space-y-3">
        {steps.length === 0 ? (
          <p>{t('bots.standing.terms.onlyTells', 'It only tells you. It changes nothing.')}</p>
        ) : (
          <h4 className="text-xs font-semibold text-muted-foreground">
            {t('bots.standing.terms.steps', 'May do, and nothing else')}
          </h4>
        )}
        {steps.map((step) => (
          <div key={step.id} className="space-y-1.5">
            <div className="space-y-0.5">
              <p className="font-medium text-foreground wrap-anywhere">{step.label}</p>
              <Fields entry={step} />
            </div>
            <StepPermission
              step={step}
              draft={drafts[step.id] ?? { permission: step.permission, people: '' }}
              disabled={disabled}
              onChange={(next) => onDraft(step.id, next)}
            />
          </div>
        ))}
      </section>
    </div>
  )
}
