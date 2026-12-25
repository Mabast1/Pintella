// What a colleague's standing instructions hold for its owner, above everything else in its Activity list.
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { Bot } from '../../../../../shared/bot-types'
import type { StandingListView } from '../../../../../shared/bots/standing-instruction-view'
import { BotPanelSection } from '../panel/BotPanelSection'
import { botToolErrorMessage } from '../tools/bot-tools-client'
import { answerStanding, useStandingList } from './standing-client'
import { StandingNewsRow } from './StandingNewsRow'
import { type StandingAnswer, StandingWaitingRow } from './StandingWaitingRow'

export function StandingWaitingSectionView({
  list,
  onAnswer,
  onOpenLink
}: {
  list: Pick<StandingListView, 'waiting' | 'news' | 'instructions'>
  onAnswer: StandingAnswer
  onOpenLink: (url: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { waiting, instructions } = list
  const news = list.news ?? []
  const instructionOf = (id: string) => instructions.find((entry) => entry.id === id)
  const seen = (key: string): Promise<unknown> => onAnswer(key, 'skip', {})
  return (
    <>
      {waiting.length > 0 ? (
        <BotPanelSection
          title={t('bots.standing.waiting.title', 'Waiting for your OK')}
          summary={waiting.length}
        >
          {waiting.map((entry) => (
            <StandingWaitingRow
              key={entry.key}
              entry={entry}
              instructionName={instructionOf(entry.instructionId)?.name}
              onAnswer={onAnswer}
              onOpenLink={onOpenLink}
            />
          ))}
        </BotPanelSection>
      ) : null}
      {news.length > 0 ? (
        <BotPanelSection
          title={t('bots.standing.news.title', 'For you to know')}
          summary={news.length}
          live={
            news.length > 1 ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  void Promise.all(news.map(({ key }) => seen(key))).catch((error: unknown) => {
                    toast.error(botToolErrorMessage(error))
                  })
                }
              >
                {t('bots.standing.news.gotAll', 'Got all of it')}
              </Button>
            ) : null
          }
        >
          {news.toReversed().map((entry) => (
            <StandingNewsRow
              key={entry.key}
              entry={entry}
              instruction={instructionOf(entry.instructionId)}
              onSeen={() => seen(entry.key)}
              onOpenLink={onOpenLink}
            />
          ))}
        </BotPanelSection>
      ) : null}
    </>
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
