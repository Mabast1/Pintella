// What a standing instruction does, on the phone: the same facts and choices as the computer's card.
import { useState } from 'react'
import { Text, View } from 'react-native'
import { ChevronDown } from 'lucide-react-native'
import {
  STANDING_PERMISSIONS,
  type StandingPermission,
  type StandingRead,
  type StandingStep
} from '../../../../src/shared/bots/standing-instruction'
import type { StandingTerms } from '../../../../src/shared/bots/standing-instruction-proposal'
import {
  aloneProblem,
  standingAppName,
  standingFieldName,
  standingFixed,
  standingKeyHeader,
  standingOperation,
  type StandingStepDraft,
  standingToolName,
  standingValueText,
  startsOnEveryEmail,
  takesPeople
} from '../../../../src/shared/bots/standing-instruction-words'
import { TextField } from '../../components/composer-input/TextField'
import { composerInputStylesSheet } from '../../components/composer-input/composer-input-styles'
import { PickerModal } from '../../components/sheets/PickerModal'
import { intlLocaleFor } from '../../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { MobileNativeChatNoticePill } from '../../session/native-chat/transcript/notices/MobileNativeChatNoticePill'
import { scaledType } from '../../session/native-chat/transcript/messages/mobile-native-chat-message-styles'
import { spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { operationLabel, permissionLabel, standingWhen } from './standing-words'

type Tone = 'plain' | 'muted' | 'warning' | 'error'

function Line({
  children,
  tone = 'plain',
  fontScale
}: {
  children: string
  tone?: Tone
  fontScale: number
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  return (
    <Text
      style={[
        styles[tone],
        scaledType(tone === 'plain' ? typography.bodySize : typography.metaSize, fontScale)
      ]}
    >
      {children}
    </Text>
  )
}

function Fields({
  entry,
  fontScale
}: {
  entry: StandingRead | StandingStep
  fontScale: number
}): React.JSX.Element {
  const t = useMobileTranslation()
  const operation = standingOperation(entry.target)
  const fixed = standingFixed(entry)
  const keyHeader = standingKeyHeader(entry.target)
  return (
    <>
      <Line tone="muted" fontScale={fontScale}>
        {[
          standingAppName(entry.target),
          operation ? operationLabel(operation, t) : standingToolName(entry.target)
        ].join(' · ')}
      </Line>
      {fixed.length > 0 ? (
        <Line tone="muted" fontScale={fontScale}>
          {`${t('bots.standing.terms.always', 'Always the same.')} ${fixed
            .map(
              ([field, value]) =>
                `${standingFieldName(field)}: ${
                  standingValueText(value) ?? t('bots.standing.terms.event', 'whatever started it')
                }`
            )
            .join('; ')}`}
        </Line>
      ) : null}
      {keyHeader ? (
        <Line tone="muted" fontScale={fontScale}>
          {t('bots.standing.terms.keyHeader', 'Sends your API key as {{header}}', {
            header: keyHeader
          })}
        </Line>
      ) : null}
      {entry.open.length > 0 ? (
        <Line tone="muted" fontScale={fontScale}>
          {t('bots.standing.terms.fills', 'Filled in each time: {{fields}}', {
            fields: entry.open.map(standingFieldName).join(', ')
          })}
        </Line>
      ) : null}
    </>
  )
}

function StepChoice({
  step,
  draft,
  disabled,
  fontScale,
  onChange
}: {
  step: StandingStep
  draft: StandingStepDraft
  disabled: boolean
  fontScale: number
  onChange: (next: StandingStepDraft) => void
}): React.JSX.Element {
  const t = useMobileTranslation()
  const inputStyles = useThemedStyles(composerInputStylesSheet)
  const [picking, setPicking] = useState(false)
  const neverAlone = aloneProblem(step, '') === 'always-asks'
  const wrongAddress = aloneProblem(step, draft.people) === 'address'
  return (
    <>
      <View style={{ flexDirection: 'row' }}>
        <MobileNativeChatNoticePill
          label={permissionLabel(draft.permission, t)}
          TrailingIcon={ChevronDown}
          accessibilityHint={t('bots.standing.terms.permissionFor', 'What it may do: {{step}}', {
            step: step.label
          })}
          disabled={disabled}
          onPress={() => setPicking(true)}
        />
      </View>
      <PickerModal<StandingPermission>
        visible={picking}
        title={step.label}
        selected={draft.permission}
        options={STANDING_PERMISSIONS.map((permission) => ({
          value: permission,
          label: permissionLabel(permission, t),
          disabled: permission === 'do' && neverAlone
        }))}
        onSelect={(permission) => {
          setPicking(false)
          onChange({ ...draft, permission })
        }}
        onClose={() => setPicking(false)}
      />
      {neverAlone ? (
        <Line tone="muted" fontScale={fontScale}>
          {t(
            'bots.standing.terms.neverAlone',
            'It picks where this goes each time, so it asks you first.'
          )}
        </Line>
      ) : null}
      {draft.permission === 'do' && takesPeople(step) ? (
        <>
          <Line tone="muted" fontScale={fontScale}>
            {t('bots.standing.terms.people', 'Who it may write to without asking')}
          </Line>
          <TextField
            accessibilityLabel={t(
              'bots.standing.terms.people',
              'Who it may write to without asking'
            )}
            placeholder={t(
              'bots.standing.terms.peoplePlaceholder',
              'dana@example.com, li@example.com'
            )}
            value={draft.people}
            editable={!disabled}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            onChangeText={(people) => onChange({ ...draft, people })}
            style={inputStyles.filledField}
          />
          <Line tone={wrongAddress ? 'error' : 'muted'} fontScale={fontScale}>
            {wrongAddress
              ? t(
                  'bots.standing.terms.addressWrong',
                  'Use full email addresses, with commas between them.'
                )
              : t('bots.standing.terms.others', 'Anything to someone else waits for you.')}
          </Line>
        </>
      ) : null}
    </>
  )
}

export function MobileStandingTerms({
  terms,
  drafts,
  disabled,
  fontScale,
  onDraft
}: {
  terms: StandingTerms
  drafts: Record<string, StandingStepDraft>
  disabled: boolean
  fontScale: number
  onDraft: (stepId: string, next: StandingStepDraft) => void
}): React.JSX.Element {
  const t = useMobileTranslation()
  const locale = intlLocaleFor(useMobileUiLocale())
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.terms}>
      <View style={styles.entry}>
        <Line fontScale={fontScale}>{terms.words}</Line>
        <Line tone="muted" fontScale={fontScale}>
          {t('bots.standing.phone.starts', 'Starts: {{when}}', {
            when: standingWhen(terms.watch, t, locale)
          })}
        </Line>
        {startsOnEveryEmail(terms.watch) ? (
          <Line tone="warning" fontScale={fontScale}>
            {t(
              'bots.standing.terms.everyEmail',
              'Every email you get starts it, up to 100 a day. Ask for a sender or subject to narrow it.'
            )}
          </Line>
        ) : null}
      </View>
      {terms.reads.length > 0 ? (
        <Line tone="muted" fontScale={fontScale}>
          {t('bots.standing.terms.reads', 'May look up')}
        </Line>
      ) : null}
      {terms.reads.map((read) => (
        <View key={read.id} style={styles.entry}>
          <Line fontScale={fontScale}>{read.label}</Line>
          <Fields entry={read} fontScale={fontScale} />
          {read.mayChange ? (
            <Line tone="warning" fontScale={fontScale}>
              {t(
                'bots.standing.terms.mayChange',
                '{{app}} doesn’t say this only looks things up. It runs without asking you.',
                { app: standingAppName(read.target) }
              )}
            </Line>
          ) : null}
        </View>
      ))}
      {terms.steps.length === 0 ? (
        <Line fontScale={fontScale}>
          {t('bots.standing.terms.onlyTells', 'It only tells you. It changes nothing.')}
        </Line>
      ) : (
        <Line tone="muted" fontScale={fontScale}>
          {t('bots.standing.terms.steps', 'May do, and nothing else')}
        </Line>
      )}
      {terms.steps.map((step) => (
        <View key={step.id} style={styles.entry}>
          <Line fontScale={fontScale}>{step.label}</Line>
          <Fields entry={step} fontScale={fontScale} />
          <StepChoice
            step={step}
            draft={drafts[step.id] ?? { permission: step.permission, people: '' }}
            disabled={disabled}
            fontScale={fontScale}
            onChange={(next) => onDraft(step.id, next)}
          />
        </View>
      ))}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  terms: { gap: spacing.sm },
  entry: { gap: spacing.xs },
  plain: { color: colors.textPrimary },
  muted: { color: colors.textMuted },
  warning: { color: colors.agentQuestion },
  error: { color: colors.statusRed }
}))
