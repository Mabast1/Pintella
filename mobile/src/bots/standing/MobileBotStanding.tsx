// A colleague's standing instructions on the phone: what waits for the owner, what it told them, then what it watches.
import { useCallback, useState } from 'react'
import { Text, View } from 'react-native'
import { ExternalLink } from 'lucide-react-native'
import type { StandingLogEntry } from '../../../../src/shared/bots/standing-instruction-log-entry'
import {
  standingAppName,
  standingFieldName,
  standingFilledText,
  standingValueText
} from '../../../../src/shared/bots/standing-instruction-words'
import type { StandingInstruction } from '../../../../src/shared/bots/standing-instruction'
import { errorMessage } from '../../../../src/shared/errors/error-message'
import { MobileSwitch } from '../../components/controls/MobileSwitch'
import { ListGroup, ListRow, SectionHeader } from '../../components/list/ListGroup'
import { intlLocaleFor } from '../../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { openExternalLink } from '../../platform/external-links/external-link'
import { MobileNativeChatNoticePill } from '../../session/native-chat/transcript/notices/MobileNativeChatNoticePill'
import { SettingsNote } from '../../settings/settings-screen-frame'
import { spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import {
  standingAnswer,
  standingListRead,
  standingSetEnabled,
  useStandingRead
} from './standing-operations'
import { standingWhen } from './standing-words'

function WaitingAction({
  entry,
  client,
  disabled,
  onAnswered
}: {
  entry: StandingLogEntry
  client: RpcClient
  disabled: boolean
  onAnswered: () => void
}): React.JSX.Element {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const link = entry.link
  const sends =
    entry.draftRef !== undefined ||
    (entry.step?.target.via === 'google' && entry.step.target.operation === 'gmail.send')
  const answer = async (choice: 'do' | 'skip'): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const { result } = standingAnswer.interpret(
        await standingAnswer.request(client, { key: entry.key, answer: choice, edited: {} })
      )
      if (result.status !== 'done' && result.status !== 'waiting') {
        setError(result.summary ?? t('bots.standing.waiting.failed', 'That didn’t work.'))
      }
      onAnswered()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={styles.waiting}>
      <Text style={styles.title}>{entry.label}</Text>
      <Text style={styles.muted}>
        {[entry.step ? standingAppName(entry.step.target) : null, entry.cause]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      {Object.entries(entry.input ?? {}).map(([field, value]) => (
        <Text key={field} style={styles.value} selectable>
          <Text style={styles.muted}>{`${standingFieldName(field)}: `}</Text>
          {standingValueText(value) ?? t('bots.standing.terms.event', 'whatever started it')}
        </Text>
      ))}
      {entry.summary ? <Text style={styles.muted}>{entry.summary}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.actions}>
        <MobileNativeChatNoticePill
          primary
          label={
            busy
              ? t('bots.standing.waiting.busy', 'Working…')
              : sends
                ? t('bots.standing.waiting.send', 'Send')
                : t('bots.standing.waiting.do', 'Do it')
          }
          disabled={busy || disabled}
          onPress={() => void answer('do')}
        />
        {link ? (
          <MobileNativeChatNoticePill
            label={
              entry.draftRef
                ? t('bots.standing.waiting.openDraft', 'Edit in Gmail')
                : t('bots.standing.waiting.open', 'Open')
            }
            Icon={ExternalLink}
            onPress={() => openExternalLink(link)}
          />
        ) : null}
        <MobileNativeChatNoticePill
          label={t('bots.standing.waiting.skip', 'Skip')}
          disabled={busy || disabled}
          onPress={() => void answer('skip')}
        />
      </View>
    </View>
  )
}

function News({
  entry,
  instruction,
  client,
  disabled,
  onSeen
}: {
  entry: StandingLogEntry
  instruction: StandingInstruction | undefined
  client: RpcClient
  disabled: boolean
  onSeen: () => void
}): React.JSX.Element {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const [error, setError] = useState<string | null>(null)
  const filled = entry.stepId ? standingFilledText(entry, instruction?.steps) : null
  const seen = async (): Promise<void> => {
    setError(null)
    try {
      standingAnswer.interpret(
        await standingAnswer.request(client, { key: entry.key, answer: 'skip', edited: {} })
      )
      onSeen()
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }
  return (
    <View style={styles.waiting}>
      <Text style={styles.value} selectable>
        {entry.stepId
          ? [entry.label, filled].filter(Boolean).join(': ')
          : (entry.summary ?? entry.label)}
      </Text>
      <Text style={styles.muted}>
        {[
          entry.result === 'unknown'
            ? t('bots.standing.result.unknown', 'May have worked. Check the app')
            : null,
          instruction?.name,
          entry.cause
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.actions}>
        <MobileNativeChatNoticePill
          label={t('bots.standing.news.gotIt', 'Got it')}
          disabled={disabled}
          onPress={() => void seen()}
        />
      </View>
    </View>
  )
}

export function MobileBotStanding({
  botId,
  client,
  disabled
}: {
  botId: string
  client: RpcClient | null
  disabled: boolean
}): React.JSX.Element | null {
  const t = useMobileTranslation()
  const locale = intlLocaleFor(useMobileUiLocale())
  const read = useCallback(
    (from: RpcClient) =>
      standingListRead
        .request(from, { botId })
        .then((response) => standingListRead.interpret(response)),
    [botId]
  )
  const { value, reread } = useStandingRead(client, botId, read)
  const [error, setError] = useState<string | null>(null)
  if (!client || !value || value.instructions.length + value.waiting.length === 0) {
    return null
  }
  const setEnabled = async (id: string, enabled: boolean): Promise<void> => {
    setError(null)
    try {
      standingSetEnabled.interpret(await standingSetEnabled.request(client, { id, enabled }))
      reread()
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }
  return (
    <View>
      <SectionHeader title={t('bots.standing.list.title', 'Standing instructions')} />
      <ListGroup>
        {value.waiting.map((entry) => (
          <WaitingAction
            key={entry.key}
            entry={entry}
            client={client}
            disabled={disabled}
            onAnswered={reread}
          />
        ))}
        {value.news?.toReversed().map((entry) => (
          <News
            key={entry.key}
            entry={entry}
            instruction={value.instructions.find(({ id }) => id === entry.instructionId)}
            client={client}
            disabled={disabled}
            onSeen={reread}
          />
        ))}
        {value.instructions.map(({ id, name, enabled, watch }) => (
          <ListRow
            key={id}
            title={name}
            subtitle={
              enabled ? standingWhen(watch, t, locale) : t('bots.standing.list.paused', 'Paused')
            }
            accessory={
              <MobileSwitch
                value={enabled}
                disabled={disabled}
                accessibilityLabel={name}
                onValueChange={(next) => void setEnabled(id, next)}
              />
            }
          />
        ))}
      </ListGroup>
      {value.paused ? (
        <SettingsNote>
          {t('bots.standing.list.allPaused', 'All standing instructions are paused.')}
        </SettingsNote>
      ) : null}
      {error ? <SettingsNote>{error}</SettingsNote> : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  waiting: { padding: spacing.md, gap: spacing.xs },
  title: { color: colors.textPrimary, fontSize: typography.bodySize, fontWeight: '600' },
  value: { color: colors.textPrimary, fontSize: typography.metaSize },
  muted: { color: colors.textMuted, fontSize: typography.metaSize },
  error: { color: colors.statusRed, fontSize: typography.metaSize },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingTop: spacing.xs }
}))
