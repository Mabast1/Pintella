// What a colleague's standing instructions wait to do, above everything else in its Activity list.
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { Bot } from '../../../../../shared/bot-types'
import type { StandingListView } from '../../../../../shared/bots/standing-instruction-view'
import { BotPanelSection } from '../BotPanelSection'
import { answerStanding, useStandingList } from './standing-client'
import { type StandingAnswer, StandingWaitingRow } from './StandingWaitingRow'

export function StandingWaitingSectionView({
  list: { waiting, instructions },
  onAnswer,
  onOpenLink
}: {
  list: Pick<StandingListView, 'waiting' | 'instructions'>
  onAnswer: StandingAnswer
  onOpenLink: (url: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  return waiting.length === 0 ? null : (
    <BotPanelSection
      title={t('bots.standing.waiting.title', 'Waiting for your OK')}
      summary={waiting.length}
    >
      {waiting.map((entry) => (
        <StandingWaitingRow
          key={entry.key}
          entry={entry}
          instructionName={instructions.find(({ id }) => id === entry.instructionId)?.name}
          onAnswer={onAnswer}
          onOpenLink={onOpenLink}
        />
      ))}
    </BotPanelSection>
  )
}

export function StandingWaitingSection({ bot }: { bot: Bot }): React.JSX.Element | null {
  const { value: list } = useStandingList(bot)
  return list ? (
    <StandingWaitingSectionView
      list={list}
      onAnswer={(key, answer, edited) => answerStanding(bot, key, answer, edited)}
      onOpenLink={(url) => void openAppHttpLink(url)}
    />
  ) : null
}
