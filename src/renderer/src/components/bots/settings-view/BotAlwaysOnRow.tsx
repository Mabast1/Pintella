// The Always on row in a bot's settings: shown once the bot has a project, or while it is on.
import { Sparkles } from 'lucide-react'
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
  if (!lookAroundSupported(bot.agent) || !(bot.projectId || setting.on)) {
    return null
  }
  const title = t('settings.bots.alwaysOn.title', 'Always on')
  return (
    <SettingsInsetRow
      icon={<Sparkles />}
      title={title}
      value={
        setting.on
          ? t('settings.bots.alwaysOn.rowOn', 'Reviewing its project')
          : t('settings.bots.alwaysOn.rowOff', 'Reviews its project as it changes')
      }
      onOpen={() => open('look-around')}
      end={
        <Switch
          checked={setting.on}
          size="compact"
          className="after:absolute after:-inset-2"
          aria-label={title}
          onCheckedChange={() => void update({ alwaysOn: { on: !setting.on } })}
        />
      }
    />
  )
}
