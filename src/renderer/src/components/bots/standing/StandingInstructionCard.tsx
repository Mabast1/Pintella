// A standing instruction to confirm, in its colleague's chat. Drawn from what the host holds, never
// from the message, so every client shows the same terms and it locks once answered.
import { useId, useState } from 'react'
import { Eye } from 'lucide-react'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  NativeChatCardActions,
  NativeChatCardAvatar,
  NativeChatCardFrame,
  NativeChatCardStatus
} from '@/components/native-chat/NativeChatCardFrame'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { botTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import { STANDING_LIMITS } from '../../../../../shared/bots/standing-instruction'
import type {
  StandingCardRef,
  StandingProposalView
} from '../../../../../shared/bots/standing-instruction-proposal'
import type { StandingStepChoice } from '../../../../../shared/bots/standing-instruction-words'
import { botAgentLabel } from '../core/bot-presentation'
import { botToolErrorMessage } from '../tools/bot-tools-client'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { WebhookCopyUrlButton } from '../webhooks/WebhookCopyUrlButton'
import { confirmStanding, declineStanding, useStandingProposal } from './standing-client'
import { mayAct, StandingTermsView } from './StandingTerms'
import { useStandingDrafts } from './use-standing-drafts'

function KeyField({
  host,
  saved,
  value,
  disabled,
  onChange
}: {
  host: string
  saved: boolean
  value: string
  disabled: boolean
  onChange: (next: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs text-foreground">
        {saved
          ? t('bots.standing.card.newKey', 'New API key for {{host}}', { host })
          : t('bots.standing.card.key', 'API key for {{host}}', { host })}
      </label>
      <Input
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={value}
        disabled={disabled}
        placeholder={
          saved ? t('bots.standing.card.keepKey', 'Leave empty to keep the saved one') : undefined
        }
        className="h-8"
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function OpenCard({
  bot,
  view,
  onConfirm,
  onDecline
}: {
  bot: Bot
  view: StandingProposalView
  onConfirm: (steps: StandingStepChoice[], keys: Record<string, string>) => Promise<unknown>
  onDecline: () => Promise<unknown>
}): React.JSX.Element {
  const t = useTranslate()
  const computer = useBotHostLabel(bot.hostId)
  const { proposal, keys } = view
  const choice = useStandingDrafts(proposal.terms.steps)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const missingKey = keys.some(({ ref, saved }) => !saved && !typed[ref]?.trim())
  const run = (work: Promise<unknown>): void => {
    setBusy(true)
    setError(null)
    void work
      .catch((caught: unknown) => setError(botToolErrorMessage(caught)))
      .finally(() => setBusy(false))
  }
  const changes = proposal.changes !== undefined
  return (
    <NativeChatCardFrame
      avatar={
        <NativeChatCardAvatar>
          <Eye className="size-4 text-muted-foreground" />
        </NativeChatCardAvatar>
      }
      heading={
        // Beside the kind, not at the right edge, where the chat's own buttons float while scrolling.
        <span className="flex flex-wrap items-baseline gap-x-2">
          {changes
            ? t('bots.standing.card.changeHeading', 'Change to a standing instruction')
            : t('bots.standing.card.heading', 'Standing instruction')}
          <NativeChatCardStatus tone="warning">
            {t('bots.standing.card.open', 'Needs your OK')}
          </NativeChatCardStatus>
        </span>
      }
      title={proposal.terms.name}
      footer={
        <NativeChatCardActions>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => run(onDecline())}>
            {t('bots.standing.card.notNow', 'Not now')}
          </Button>
          <Button
            size="sm"
            disabled={busy || missingKey || !choice.choices}
            onClick={() => {
              if (choice.choices) {
                run(
                  onConfirm(
                    choice.choices,
                    Object.fromEntries(
                      keys.flatMap(({ ref }) => {
                        const key = typed[ref]?.trim()
                        return key ? [[ref, key]] : []
                      })
                    )
                  )
                )
              }
            }}
          >
            {busy
              ? t('bots.standing.card.saving', 'Saving…')
              : changes
                ? t('bots.standing.card.save', 'Save change')
                : t('bots.standing.card.turnOn', 'Turn on')}
          </Button>
        </NativeChatCardActions>
      }
    >
      <div className="mt-2 space-y-3">
        <StandingTermsView
          terms={proposal.terms}
          drafts={choice.drafts}
          disabled={busy}
          onDraft={choice.change}
        />
        {keys.length > 0 ? (
          <div className="space-y-2">
            {keys.map(({ ref, host, saved }) => (
              <KeyField
                key={ref}
                host={host}
                saved={saved === true}
                value={typed[ref] ?? ''}
                disabled={busy}
                onChange={(next) => setTyped((before) => ({ ...before, [ref]: next }))}
              />
            ))}
            <p className="text-xs text-muted-foreground">
              {computer
                ? t(
                    'bots.standing.card.keyOnHost',
                    'It stays on {{host}} and is only sent to that address. {{name}} never sees it.',
                    { host: computer, name: bot.name }
                  )
                : t(
                    'bots.standing.card.keyHere',
                    'It stays on this computer and is only sent to that address. {{name}} never sees it.',
                    { name: bot.name }
                  )}
            </p>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {[
            ...(view.paused
              ? [
                  t(
                    'bots.standing.card.staysPaused',
                    'It is paused. Saving keeps it paused until you turn it on in Activity.'
                  )
                ]
              : []),
            ...(mayAct(proposal.terms.steps, choice.drafts)
              ? [
                  t(
                    'bots.standing.card.trialFirst',
                    'The first {{count}} actions ask you, whatever you pick above.',
                    { count: STANDING_LIMITS.trialActions }
                  )
                ]
              : []),
            t(
              'bots.standing.card.messages',
              'What it has to tell you shows in Activity and stays in {{name}}’s Home chat.',
              { name: bot.name }
            ),
            t(
              'bots.standing.card.runs',
              'It runs while the computer is on and the app is open, catches up after, and each run counts toward your {{agent}} plan limits.',
              { agent: botAgentLabel(bot.agent) }
            )
          ].join(' ')}
        </p>
        {error ? (
          <p role="alert" className="text-xs text-destructive wrap-anywhere">
            {error}
          </p>
        ) : null}
      </div>
    </NativeChatCardFrame>
  )
}

function AnsweredCard({ bot, view }: { bot: Bot; view: StandingProposalView }): React.JSX.Element {
  const t = useTranslate()
  const { proposal, hookId, removed, paused } = view
  const confirmed = proposal.status === 'confirmed' && !removed
  return (
    <NativeChatCardFrame
      heading={t('bots.standing.card.heading', 'Standing instruction')}
      status={
        <NativeChatCardStatus tone={confirmed ? 'success' : 'muted'}>
          {confirmed
            ? t('bots.standing.card.confirmed', 'Confirmed')
            : removed
              ? t('bots.standing.card.removed', 'Removed')
              : proposal.status === 'declined'
                ? t('bots.standing.card.declined', 'Not turned on')
                : t('bots.standing.card.replaced', 'Replaced by a newer card')}
        </NativeChatCardStatus>
      }
      title={proposal.terms.name}
    >
      {confirmed ? (
        <p className="mt-0.5 text-xs text-muted-foreground">
          {paused
            ? t('bots.standing.card.paused', 'It is paused. Turn it on in Activity.')
            : t(
                'bots.standing.card.where',
                'What it has to tell you shows in Activity and stays in {{name}}’s Home chat. See what it does, pause it or change it on the Activity panel.',
                { name: bot.name }
              )}
        </p>
      ) : null}
      {hookId ? (
        <div className="mt-2 space-y-1.5">
          <p className="text-xs text-muted-foreground">
            {t(
              'bots.standing.card.webhook',
              'Paste this URL in the other app’s webhook settings. It starts the instruction.'
            )}
          </p>
          <WebhookCopyUrlButton target={botTarget(bot)} hookId={hookId} botName={bot.name} />
        </div>
      ) : null}
    </NativeChatCardFrame>
  )
}

export function StandingInstructionCardView({
  bot,
  view,
  ...actions
}: {
  bot: Bot
  view: StandingProposalView
  onConfirm: (steps: StandingStepChoice[], keys: Record<string, string>) => Promise<unknown>
  onDecline: () => Promise<unknown>
}): React.JSX.Element {
  return view.proposal.status === 'open' ? (
    <OpenCard bot={bot} view={view} {...actions} />
  ) : (
    <AnsweredCard bot={bot} view={view} />
  )
}

function LoadedCard({ bot, card }: { bot: Bot; card: StandingCardRef }): React.JSX.Element {
  const t = useTranslate()
  const read = useStandingProposal(bot, card.proposalId)
  const view = read.value?.view
  if (view) {
    return (
      <StandingInstructionCardView
        bot={bot}
        view={view}
        onConfirm={(steps, keys) => confirmStanding(bot, { id: card.proposalId, steps, keys })}
        onDecline={() => declineStanding(bot, card.proposalId)}
      />
    )
  }
  return (
    <NativeChatCardFrame
      heading={t('bots.standing.card.heading', 'Standing instruction')}
      title={card.name}
      footer={
        read.failed ? (
          <NativeChatCardActions>
            <Button variant="outline" size="sm" onClick={read.reread}>
              {t('bots.standing.card.retry', 'Try again')}
            </Button>
          </NativeChatCardActions>
        ) : undefined
      }
    >
      <p role="status" className="mt-0.5 text-xs text-muted-foreground">
        {read.failed
          ? t('bots.standing.card.unread', 'Couldn’t reach {{name}}’s computer.', {
              name: bot.name
            })
          : read.value
            ? t('bots.standing.card.gone', 'This card is no longer available.')
            : t('bots.standing.card.loading', 'Loading…')}
      </p>
    </NativeChatCardFrame>
  )
}

export function StandingInstructionChatCard({
  card,
  fallback
}: {
  card: StandingCardRef
  /** The host's line, for a bot this window can't read. */
  fallback: string
}): React.JSX.Element {
  useUiLanguageRevision()
  const bot = useBots().find((entry) => entry.id === card.botId)
  return bot ? (
    <LoadedCard bot={bot} card={card} />
  ) : (
    <p className="text-sm text-chat-foreground-faint">{fallback}</p>
  )
}
