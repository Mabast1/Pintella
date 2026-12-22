// The Always on row in a bot's settings; without a project it says so and its switch stays off.
import { Sparkles } from 'lucide-react'
import { setAlwaysOn } from '@/components/bots/bot-always-on-actions'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { botAlwaysOn } from '../../../../../shared/bots/bot-always-on'
import { lookAroundSupported } from '../../../../../shared/bots/bot-look-around'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import type { BotSettingsPage } from './bot-settings-place'
import { SettingsInsetRow } from './BotSettingsRows'

export function BotAlwaysOnRow({
  bot,
  update,
  open
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
  open: (page: BotSettingsPage) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const setting = botAlwaysOn(bot)
  if (!lookAroundSupported(bot.agent)) {
    return null
  }
  const title = t('settings.bots.alwaysOn.title', 'Always on')
  return (
    <SettingsInsetRow
      icon={<Sparkles />}
      title={title}
      value={
        setting.on
          ? t('settings.bots.alwaysOn.rowOn', 'On')
          : bot.projectId
            ? t('settings.bots.alwaysOn.rowOff', 'Off')
            : t('settings.bots.alwaysOn.rowNeedsProject', 'Needs a project')
      }
      onOpen={() => open('look-around')}
      end={
        <Switch
          checked={setting.on}
          size="compact"
          className="after:absolute after:-inset-2"
          aria-label={title}
          disabled={!bot.projectId && !setting.on}
          onCheckedChange={() => void setAlwaysOn(update, !setting.on)}
        />
      }
    />
  )
}
