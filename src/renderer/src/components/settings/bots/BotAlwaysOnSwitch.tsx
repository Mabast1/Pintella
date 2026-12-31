// Always on's switch. Without a project it can't turn on, and hovering or focusing it says why.
import { setAlwaysOn } from '@/components/bots/bot-always-on-actions'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '#shared/bot-types'
import { botAlwaysOn } from '#shared/bots/bot-always-on'
import type { BotUpdateParams } from '#shared/rpc-contract/bots-params'

export function BotAlwaysOnSwitch({
  bot,
  update,
  size,
  className
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
  size?: 'default' | 'compact'
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const { on } = botAlwaysOn(bot)
  const blocked = !bot.projectId && !on
  return (
    <Tooltip>
      {/* Always wrapped, so the switch keeps its focus; its own state, not the tooltip's. */}
      <TooltipTrigger asChild data-state={on ? 'checked' : 'unchecked'}>
        <Switch
          checked={on}
          size={size}
          className={className}
          aria-label={t('settings.bots.alwaysOn.title', 'Always on insights')}
          // Not `disabled`, which would keep the tooltip from opening.
          aria-disabled={blocked || undefined}
          onCheckedChange={() => {
            if (!blocked) {
              void setAlwaysOn(update, !on)
            }
          }}
        />
      </TooltipTrigger>
      {blocked ? (
        <TooltipContent side="top" sideOffset={4} className="max-w-64">
          {t(
            'settings.bots.alwaysOn.needsProjectHint',
            'Assign {{name}} to a project to turn this on. No project? Ask {{name}} in chat to watch your email or apps.',
            { name: bot.name }
          )}
        </TooltipContent>
      ) : null}
    </Tooltip>
  )
}
