// A standing instruction to confirm, as the computer's card: drawn from what the host holds. A card
// that needs an API key is confirmed on the computer, where the key is typed.
import { useCallback, useState } from 'react'
import { Text } from 'react-native'
import { Eye } from 'lucide-react-native'
import {
  STANDING_LIMITS,
  type StandingStep
} from '../../../../../../src/shared/bots/standing-instruction'
import type {
  StandingCardRef,
  StandingProposalView
} from '../../../../../../src/shared/bots/standing-instruction-proposal'
import {
  standingDraftOf,
  type StandingStepDraft,
  standingStepChoices
} from '../../../../../../src/shared/bots/standing-instruction-words'
import { errorMessage } from '../../../../../../src/shared/errors/error-message'
import { useHostBotById } from '../../../../bots/core/host-bot-store'
import { MobileStandingTerms } from '../../../../bots/standing/MobileStandingTerms'
import {
  standingConfirm,
  standingDecline,
  standingProposalRead,
  useStandingRead
} from '../../../../bots/standing/standing-operations'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { typography } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { scaledType } from '../messages/mobile-native-chat-message-styles'
import { MobileNativeChatNoticePill } from '../notices/MobileNativeChatNoticePill'
import {
  MobileStandingCardActions,
  MobileStandingCardError,
  MobileStandingCardFrame,
  MobileStandingCardMuted,
  MobileStandingCardOnComputer
} from './MobileStandingCardParts'
import { useMobileBotCardHost } from './mobile-bot-card-host'

function OpenCard({
  client,
  view,
  fontScale,
  onAnswered
}: {
  client: RpcClient
  view: StandingProposalView
  fontScale: number
  onAnswered: () => void
}): React.JSX.Element {
  const t = useMobileTranslation()
  const { proposal } = view
  const keys = view.keys.filter(({ saved }) => !saved)
  const steps: readonly StandingStep[] = proposal.terms.steps
  const [typed, setTyped] = useState<Record<string, StandingStepDraft>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const drafts = Object.fromEntries(
    steps.map((step) => [step.id, typed[step.id] ?? standingDraftOf(step)])
  )
  const choices = standingStepChoices(steps, drafts)
  const run = async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await work()
      onAnswered()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <MobileStandingTerms
        terms={proposal.terms}
        drafts={drafts}
        disabled={busy}
        fontScale={fontScale}
        onDraft={(id, next) => setTyped((before) => ({ ...before, [id]: next }))}
      />
      <MobileStandingCardMuted
        text={[
          ...(view.paused
            ? [
                t(
                  'chat.botCards.standing.staysPaused',
                  'It is paused. Saving keeps it paused until you turn it on in Activity.'
                )
              ]
            : []),
          ...(steps.some(({ id }) => drafts[id].permission !== 'tell')
            ? [
                t(
                  'chat.botCards.standing.trialFirst',
                  'The first {{count}} actions ask you, whatever you pick above.',
                  { count: STANDING_LIMITS.trialActions }
                )
              ]
            : []),
          t(
            'chat.botCards.standing.runs',
            'It runs while the computer is on and the app is open, and each run counts toward your plan limits.'
          )
        ].join(' ')}
        fontScale={fontScale}
      />
      <MobileStandingCardError text={error} fontScale={fontScale} />
      <MobileStandingCardActions>
        {keys.length > 0 ? null : (
          <MobileNativeChatNoticePill
            primary
            label={
              busy
                ? t('chat.botCards.standing.saving', 'Saving…')
                : proposal.changes === undefined
                  ? t('chat.botCards.standing.turnOn', 'Turn on')
                  : t('chat.botCards.standing.save', 'Save change')
            }
            disabled={busy || !choices}
            onPress={() =>
              void run(async () =>
                standingConfirm.interpret(
                  await standingConfirm.request(client, {
                    id: proposal.id,
                    steps: choices ?? [],
                    keys: {}
                  })
                )
              )
            }
          />
        )}
        <MobileNativeChatNoticePill
          label={t('chat.botCards.standing.notNow', 'Not now')}
          disabled={busy}
          onPress={() =>
            void run(async () =>
              standingDecline.interpret(await standingDecline.request(client, { id: proposal.id }))
            )
          }
        />
      </MobileStandingCardActions>
      {keys.length > 0 ? (
        <MobileStandingCardOnComputer
          text={t(
            'chat.botCards.standing.keyOnComputer',
            'It needs an API key for {{host}}. Open this chat on your computer to add it.',
            { host: keys.map(({ host }) => host).join(', ') }
          )}
          fontScale={fontScale}
        />
      ) : null}
    </>
  )
}

function LoadedCard({
  card,
  client,
  fontScale
}: {
  card: StandingCardRef
  client: RpcClient
  fontScale: number
}): React.JSX.Element {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const read = useCallback(
    (from: RpcClient) =>
      standingProposalRead
        .request(from, { id: card.proposalId })
        .then((response) => standingProposalRead.interpret(response)),
    [card.proposalId]
  )
  const { value, failed, reread } = useStandingRead(client, card.botId, read)
  const view = value?.view
  const status = view?.proposal.status
  const state =
    status === 'open'
      ? t('chat.botCards.standing.open', 'Needs your OK')
      : view?.removed
        ? t('chat.botCards.standing.removed', 'Removed')
        : status === 'confirmed'
          ? t('chat.botCards.standing.confirmed', 'Confirmed')
          : status === 'declined'
            ? t('chat.botCards.standing.declined', 'Not turned on')
            : status === 'replaced'
              ? t('chat.botCards.standing.replaced', 'Replaced by a newer card')
              : null
  return (
    <MobileStandingCardFrame
      avatar={<Eye size={14} color={colors.textMuted} />}
      heading={t('chat.botCards.standing.heading', 'Standing instruction')}
      trailing={state}
      {...(status === 'open' ? { trailingTone: 'ask' as const } : {})}
      title={view?.proposal.terms.name ?? card.name}
      titleLines={2}
      fontScale={fontScale}
    >
      {view && status === 'open' ? (
        <OpenCard client={client} view={view} fontScale={fontScale} onAnswered={reread} />
      ) : view ? null : (
        <>
          <MobileStandingCardMuted
            text={
              value
                ? t('chat.botCards.standing.gone', 'This card is no longer available.')
                : failed
                  ? t('chat.botCards.standing.unread', 'Couldn’t load this card.')
                  : t('chat.botCards.standing.loading', 'Loading…')
            }
            fontScale={fontScale}
          />
          {failed && !value ? (
            <MobileStandingCardActions>
              <MobileNativeChatNoticePill
                label={t('chat.botCards.standing.retry', 'Try again')}
                onPress={reread}
              />
            </MobileStandingCardActions>
          ) : null}
        </>
      )}
    </MobileStandingCardFrame>
  )
}

export function MobileStandingInstructionCard({
  card,
  fallback,
  fontScale
}: {
  card: StandingCardRef
  fallback: string
  fontScale: number
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const host = useMobileBotCardHost()
  const bot = useHostBotById(card.botId)
  return host?.client && bot ? (
    <LoadedCard card={card} client={host.client} fontScale={fontScale} />
  ) : (
    <Text style={[styles.fallback, scaledType(typography.bodySize, fontScale)]}>{fallback}</Text>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({ fallback: { color: colors.textMuted } }))
