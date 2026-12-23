// After Dismiss on an insight: an optional "why", so the next review lists less of that kind.
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import {
  INSIGHT_DISMISS_REASONS,
  type InsightDismissReason
} from '../../../../shared/bots/bot-insight'

function reasonLabel(reason: InsightDismissReason): string {
  switch (reason) {
    case 'wrong':
      return translate('bots.insights.dismissWrong', 'It was wrong')
    case 'known':
      return translate('bots.insights.dismissKnown', 'Already knew')
    case 'notRelevant':
      return translate('bots.insights.dismissNotRelevant', 'Not relevant')
  }
}

/** Asks once, in a toast that goes away by itself; answering is optional. */
export function askDismissReason(bot: Bot, suggestionId: string): void {
  const id = toast(translate('bots.insights.dismissed', 'Dismissed. Want to say why?'), {
    duration: 8000,
    description: (
      <span className="flex flex-wrap gap-1 pt-1">
        {INSIGHT_DISMISS_REASONS.map((reason) => (
          <Button
            key={reason}
            variant="outline"
            size="xs"
            onClick={() => {
              toast.dismiss(id)
              void callBotRpc(bot, 'bots.insight.dismissReason', {
                botId: bot.id,
                suggestionId,
                reason
              }).catch((error: unknown) => console.error('Failed to note a reason:', error))
            }}
          >
            {reasonLabel(reason)}
          </Button>
        ))}
      </span>
    )
  })
}
