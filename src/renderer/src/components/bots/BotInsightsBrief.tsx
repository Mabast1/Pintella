// The daily brief: once a day, one quiet line saying how many new insights wait, with a way in.
// It never repeats that day, so Always on stays something the owner reads when they choose.
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useBotUpNextUnseen } from '@/lib/bot-up-next-unseen'
import type { Bot } from '../../../../shared/bot-types'

const SHOWN_DAY_KEY = 'pintella.insights-brief.day'

function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
}

function UnseenCount({
  bot,
  report
}: {
  bot: Bot
  report: (key: string, count: number) => void
}): null {
  const count = useBotUpNextUnseen(bot)
  const key = `${bot.hostId}:${bot.id}`
  useEffect(() => report(key, count), [key, count, report])
  return null
}

export function InsightsBrief({
  bots,
  onOpen
}: {
  bots: readonly Bot[]
  onOpen: () => void
}): React.JSX.Element {
  const [counts, setCounts] = useState<Readonly<Record<string, number>>>({})
  const [report] = useState(
    () => (key: string, count: number) =>
      setCounts((was) => (was[key] === count ? was : { ...was, [key]: count }))
  )
  const total = bots.reduce((sum, bot) => sum + (counts[`${bot.hostId}:${bot.id}`] ?? 0), 0)
  useEffect(() => {
    if (total === 0 || localStorage.getItem(SHOWN_DAY_KEY) === today()) {
      return
    }
    localStorage.setItem(SHOWN_DAY_KEY, today())
    toast(
      translate('bots.insights.brief', '{{count}} new insights since you last looked.', {
        count: total,
        defaultValue_one: '{{count}} new insight since you last looked.'
      }),
      { action: { label: translate('bots.insights.briefOpen', 'See them'), onClick: onOpen } }
    )
  }, [total, onOpen])
  return (
    <>
      {bots.map((bot) => (
        <UnseenCount key={`${bot.hostId}:${bot.id}`} bot={bot} report={report} />
      ))}
    </>
  )
}
