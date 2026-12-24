// The standing instruction card's own frame and lines, kept here since the shared setup frame moved to the chat's card.
import type { ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Laptop } from 'lucide-react-native'
import { spacing, typography } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { stylesSheet as cardStylesSheet } from '../agent-messages/mobile-agent-message-card-styles'
import { scaledType } from '../messages/mobile-native-chat-message-styles'

const AVATAR_SIZE = 24

export function MobileStandingCardFrame({
  avatar,
  heading,
  trailing,
  trailingTone,
  title,
  titleLines = 1,
  fontScale,
  children
}: {
  avatar: ReactNode
  heading: string
  trailing?: string | null
  /** `ask` when it waits on the owner. */
  trailingTone?: 'ask'
  title?: string
  titleLines?: number
  fontScale: number
  children?: ReactNode
}): React.JSX.Element {
  const card = useThemedStyles(cardStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={card.compactCard}>
      <View style={styles.head}>
        <View style={styles.avatar}>{avatar}</View>
        <View style={styles.text}>
          <View style={styles.headingLine}>
            <Text
              numberOfLines={1}
              style={[styles.heading, scaledType(typography.metaSize, fontScale, 4)]}
            >
              {heading}
            </Text>
            {trailing ? (
              <Text
                style={[
                  styles.trailing,
                  trailingTone === 'ask' && styles.trailingAsk,
                  scaledType(typography.metaSize, fontScale, 4)
                ]}
              >
                {trailing}
              </Text>
            ) : null}
          </View>
          {title ? (
            <Text
              numberOfLines={titleLines}
              style={[styles.title, scaledType(typography.bodySize, fontScale, 4)]}
            >
              {title}
            </Text>
          ) : null}
        </View>
      </View>
      {children ? <View style={styles.body}>{children}</View> : null}
    </View>
  )
}

/** The card's left-aligned row of pills. */
export function MobileStandingCardActions({
  children
}: {
  children: ReactNode
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  return <View style={styles.actions}>{children}</View>
}

/** The one line that says this part happens on the computer. */
export function MobileStandingCardOnComputer({
  text,
  fontScale
}: {
  text: string
  fontScale: number
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.onComputer}>
      <Laptop size={14} color={colors.textMuted} />
      <Text style={[styles.onComputerText, scaledType(typography.metaSize, fontScale)]}>
        {text}
      </Text>
    </View>
  )
}

export function MobileStandingCardMuted({
  text,
  fontScale
}: {
  text: string
  fontScale: number
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  return <Text style={[styles.muted, scaledType(typography.metaSize, fontScale, 4)]}>{text}</Text>
}

export function MobileStandingCardError({
  text,
  fontScale
}: {
  text: string | null
  fontScale: number
}): React.JSX.Element | null {
  const styles = useThemedStyles(stylesSheet)
  return text ? (
    <Text style={[styles.error, scaledType(typography.metaSize, fontScale)]}>{text}</Text>
  ) : null
}

const stylesSheet = themedStyleSheet((colors) => ({
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 44
  },
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 4,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgRaised,
    marginTop: 2
  },
  text: { flex: 1, minWidth: 0, gap: 1 },
  headingLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  heading: { flexShrink: 1, color: colors.textMuted },
  trailing: { color: colors.textMuted, marginLeft: 'auto' },
  trailingAsk: { color: colors.agentQuestion },
  title: { color: colors.textPrimary, fontWeight: '600' },
  body: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm, gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  muted: { color: colors.textMuted },
  onComputer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: -spacing.md,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle
  },
  onComputerText: { flex: 1, color: colors.textSecondary },
  error: { color: colors.statusRed }
}))
