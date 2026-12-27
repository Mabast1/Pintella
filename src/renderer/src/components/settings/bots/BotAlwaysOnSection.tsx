// Always on in a bot's settings: the switch, the days and hours reviews may run, and Review now.
import { useBotActivity } from '@/components/bots/work/use-bot-activity'
import { setAlwaysOn } from '@/components/bots/bot-always-on-actions'
import { lookNow } from '@/components/bots/automations/bot-up-next-actions'
import { formatAutomationDateTime } from '@/components/automations/automation-page-parts'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import {
  ALWAYS_ON_DAYS,
  ALWAYS_ON_LIMITS,
  botAlwaysOn,
  type AlwaysOnDays,
  type BotAlwaysOn
} from '../../../../../shared/bots/bot-always-on'
import { botAgentLabel } from '@/components/bots/core/bot-presentation'
import { lookAroundSupported } from '../../../../../shared/bots/look-around/bot-look-around'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { SettingsRow, SettingsSubsectionHeader } from '../form-controls/SettingsFormControls'
import { ExpertBriefEditor, ProjectIntentEditor } from './BotAlwaysOnBrief'
import { BotStandingSettings } from './BotStandingSettings'

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

function hourLabel(hour: number): string {
  return uiDateTimeFormat({ hour: 'numeric' }).format(new Date(2000, 0, 1, hour % 24))
}

function HourSelect({
  value,
  label,
  hours,
  onChange
}: {
  value: number
  label: string
  hours: readonly number[]
  onChange: (hour: number) => void
}): React.JSX.Element {
  return (
    <Select value={String(value)} onValueChange={(next) => onChange(Number(next))}>
      <SelectTrigger size="sm" className="w-28" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {hours.map((hour) => (
          <SelectItem key={hour} value={String(hour)}>
            {hourLabel(hour)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function BotAlwaysOnSection({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element | null {
  const t = useTranslate()
  const setting = botAlwaysOn(bot)
  const { upNext } = useBotActivity(bot)
  if (!lookAroundSupported(bot.agent)) {
    return null
  }
  // Only the changed field, so quick edits never undo each other.
  const change = (next: Partial<BotAlwaysOn>): void => {
    void update({ alwaysOn: next })
  }
  const title = t('settings.bots.alwaysOn.title', 'Always on')
  const bound = Boolean(bot.projectId)
  const state = upNext?.state
  const dayLabels: Record<AlwaysOnDays, string> = {
    weekdays: t('settings.bots.alwaysOn.weekdays', 'Weekdays'),
    'every-day': t('settings.bots.alwaysOn.everyDay', 'Every day')
  }
  return (
    <section className="space-y-1 wrap-anywhere">
      <SettingsSubsectionHeader
        className="flex-nowrap pb-2"
        title={title}
        description={
          setting.on
            ? t('settings.bots.alwaysOn.onLine', '{{days}}, {{from}} to {{to}}', {
                days: dayLabels[setting.days],
                from: hourLabel(setting.fromHour),
                to: hourLabel(setting.toHour)
              })
            : t('settings.bots.alwaysOn.offLine', 'Off')
        }
        action={
          <Switch
            checked={setting.on}
            disabled={!bound && !setting.on}
            onCheckedChange={() => void setAlwaysOn(update, !setting.on)}
            aria-label={title}
          />
        }
      />
      <p className="text-xs text-muted-foreground">
        {bound
          ? t(
              'settings.bots.alwaysOn.description',
              '{{name}} reviews its project when it changes and lists what it finds under Insights: problems it can prove, plus risks, questions and ideas. It only reads. It never changes files or sends anything.',
              { name: bot.name }
            )
          : t(
              'settings.bots.alwaysOn.needsProject',
              'With a project, {{name}} reviews it as it changes. Add {{name}} to a project to turn this on. Without one, use standing instructions below.',
              { name: bot.name }
            )}
      </p>
      {bound ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.bots.alwaysOn.cost',
            'The first review starts when you turn this on. Reviews count toward your {{agent}} plan limits, up to {{count}} a day. Small changes get a quick check on a lighter model, and a full review runs when a change is large or looks important. The project’s folder must be on {{name}}’s computer.',
            {
              agent: botAgentLabel(bot.agent),
              count: ALWAYS_ON_LIMITS.reviewsPerDay,
              name: bot.name
            }
          )}
        </p>
      ) : null}
      {bound ? <ProjectIntentEditor bot={bot} /> : null}
      {setting.on ? (
        <>
          <SettingsRow
            label={t('settings.bots.alwaysOn.days', 'Days')}
            control={
              <Select
                value={setting.days}
                onValueChange={(value) => {
                  const days = ALWAYS_ON_DAYS.find((choice) => choice === value)
                  if (days) {
                    change({ days })
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-40"
                  aria-label={t('settings.bots.alwaysOn.days', 'Days')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ALWAYS_ON_DAYS.map((choice) => (
                    <SelectItem key={choice} value={choice}>
                      {dayLabels[choice]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          <SettingsRow
            label={t('settings.bots.alwaysOn.hours', 'Hours')}
            description={[
              t(
                'settings.bots.alwaysOn.hoursDescription',
                'Reviews start only between these hours, on the clock of {{name}}’s computer.',
                { name: bot.name }
              ),
              setting.toHour % 24 === setting.fromHour
                ? t('settings.bots.alwaysOn.hoursAllDay', 'All day.')
                : setting.toHour < setting.fromHour
                  ? t(
                      'settings.bots.alwaysOn.hoursOvernight',
                      'Runs overnight, until {{to}} the next day.',
                      { to: hourLabel(setting.toHour) }
                    )
                  : ''
            ]
              .filter(Boolean)
              .join(' ')}
            control={
              <span className="flex items-center gap-2">
                <HourSelect
                  value={setting.fromHour}
                  label={t('settings.bots.alwaysOn.from', 'Reviews start from')}
                  hours={HOURS}
                  onChange={(fromHour) => change({ fromHour })}
                />
                <span className="text-xs text-muted-foreground">
                  {t('settings.bots.alwaysOn.between', 'to')}
                </span>
                <HourSelect
                  value={setting.toHour}
                  label={t('settings.bots.alwaysOn.to', 'Reviews stop at')}
                  hours={HOURS.map((hour) => hour + 1)}
                  onChange={(toHour) => change({ toHour })}
                />
              </span>
            }
          />
          <SettingsRow
            label={t('settings.bots.alwaysOn.lastReviewed', 'Last reviewed')}
            description={
              state?.lastLookedAt
                ? formatAutomationDateTime(state.lastLookedAt)
                : t(
                    'settings.bots.alwaysOn.notYet',
                    'Not yet. The first review takes longer while {{name}} gets to know the project.',
                    { name: bot.name }
                  )
            }
            control={
              <Button
                variant="outline"
                size="sm"
                disabled={state?.running === true || bot.paused}
                onClick={() => void lookNow(bot)}
              >
                {state?.running
                  ? t('settings.bots.alwaysOn.reviewing', 'Reviewing…')
                  : t('settings.bots.alwaysOn.reviewNow', 'Review now')}
              </Button>
            }
          />
          <ExpertBriefEditor bot={bot} />
        </>
      ) : null}
      <BotStandingSettings bot={bot} />
    </section>
  )
}
