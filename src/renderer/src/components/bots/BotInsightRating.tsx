// Thumbs on an insight's row: the next review reads them, so the list gets more useful over time.
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { InsightRating } from '../../../../shared/bots/bot-insight'
import { rateInsight } from './automations/bot-up-next-actions'

export function InsightRatingButtons({
  bot,
  id,
  rating,
  disabled,
  className
}: {
  bot: Bot
  id: string
  rating: InsightRating | undefined
  disabled: boolean
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const button = (value: InsightRating, label: string, icon: React.JSX.Element) => (
    <Button
      // The set one reads as pressed.
      variant={rating === value ? 'outline-on-accent' : 'ghost-on-accent'}
      size="icon-xs"
      className={className}
      disabled={disabled}
      aria-label={label}
      aria-pressed={rating === value}
      // Pressing the one that is set takes it back.
      onClick={() => void rateInsight(bot, id, rating === value ? 'none' : value)}
    >
      {icon}
    </Button>
  )
  return (
    <>
      {button('up', t('bots.insights.helpful', 'Helpful'), <ThumbsUp />)}
      {button('down', t('bots.insights.notHelpful', 'Not helpful'), <ThumbsDown />)}
    </>
  )
}
