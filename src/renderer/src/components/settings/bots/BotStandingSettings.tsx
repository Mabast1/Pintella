// Standing instructions in a bot's settings: how to give one in chat, and the switch that stops all.
import { toast } from 'sonner'
import { botToolErrorMessage } from '@/components/bots/tools/bot-tools-client'
import { setAllStandingPaused, useStandingList } from '@/components/bots/standing/standing-client'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { SettingsRow } from '../form-controls/SettingsFormControls'

export function BotStandingSettingsView({
  bot,
  paused,
  hasAny,
  onSetPaused
}: {
  bot: Bot
  paused: boolean
  hasAny: boolean
  onSetPaused: (paused: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('settings.bots.standing.run', 'Run standing instructions')
  return (
    <div className="space-y-1 pt-2">
      <h4 className="text-sm font-medium">
        {t('settings.bots.standing.title', 'Standing instructions')}
      </h4>
      <p className="text-xs text-muted-foreground">
        {t(
          'settings.bots.standing.description',
          'Tell {{name}} in chat what to watch and what to do, in any app it can reach. No project needed. For example: “When a customer emails me a question, add it to our Notion list and draft a reply.” You confirm each step on a card before anything runs.',
          { name: bot.name }
        )}
      </p>
      {hasAny || paused ? (
        <SettingsRow
          label={label}
          description={t(
            'settings.bots.standing.runDescription',
            'Turn this off to stop every bot’s standing instructions on this bot’s computer.'
          )}
          control={
            <Switch
              checked={!paused}
              onCheckedChange={(checked) => onSetPaused(!checked)}
              aria-label={label}
            />
          }
        />
      ) : null}
    </div>
  )
}

export function BotStandingSettings({ bot }: { bot: Bot }): React.JSX.Element | null {
  const { value } = useStandingList(bot)
  // A computer on an older version has none of this.
  if (!value) {
    return null
  }
  return (
    <BotStandingSettingsView
      bot={bot}
      paused={value.paused}
      hasAny={value.instructions.length > 0}
      onSetPaused={(paused) =>
        void setAllStandingPaused(bot, paused).catch((error: unknown) => {
          toast.error(botToolErrorMessage(error))
        })
      }
    />
  )
}
