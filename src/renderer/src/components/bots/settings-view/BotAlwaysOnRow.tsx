// The Always on row in a bot's settings; without a project its switch stays off and says why.
import { Sparkles } from 'lucide-react'
import { BotAlwaysOnSwitch } from '@/components/settings/bots/BotAlwaysOnSwitch'
import { alwaysOnSummary } from '@/components/settings/bots/bot-background-work-summary'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { lookAroundSupported } from '../../../../../shared/bots/look-around/bot-look-around'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import type { BotSettingsPage } from '../../../lib/bots/settings/bot-settings-place'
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
  if (!lookAroundSupported(bot.agent)) {
    return null
  }
  return (
    <SettingsInsetRow
      icon={<Sparkles />}
      title={t('settings.bots.alwaysOn.title', 'Always on insights')}
      detail={alwaysOnSummary(bot, t)}
      wrapDetail
      onOpen={() => open('look-around')}
      end={
        <BotAlwaysOnSwitch
          bot={bot}
          update={update}
          size="compact"
          className="after:absolute after:-inset-2"
        />
      }
    />
  )
}
