// Which provider account the bot runs on: its computer's active one, or one of its own.
import { useContext } from 'react'
import { Check, Laptop, Server, TriangleAlert, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItemSlot } from '@/components/ui/radio-group'
import { type Translate, useTranslate } from '@/i18n/use-translate'
import { botTarget } from '@/lib/bot-hosts'
import { appStoreActions } from '@/store/actions'
import type { Bot } from '#shared/bot-types'
import type { BotUpdateParams } from '#shared/rpc-contract/bots-params'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { SettingsControlsOffContext, SettingsInsetGroup } from './BotSettingsRows'
import {
  useBotAccountChoices,
  type BotAccountChoice,
  type BotAccountChoices
} from './use-bot-account-choices'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

const FOLLOW = 'follow'
const CLI_LOGIN = 'cli-login'
const valueOf = (choice: BotAccountChoice) => (choice.id === null ? CLI_LOGIN : `id:${choice.id}`)

function followLabel(host: string | null, t: Translate): string {
  return host
    ? t('bots.settingsView.accountFollowHost', 'Follow {{host}}', { host })
    : t('bots.settingsView.accountFollow', 'Follow this computer')
}

const signedOutLabel = (t: Translate) =>
  t('auto.components.status.bar.StatusBar.signedOutAccounts', 'Signed out')

/** The Account row's value on the settings root. */
export function BotAccountRowValue({
  bot,
  accounts: { chosen }
}: {
  bot: Bot
  accounts: BotAccountChoices
}): React.ReactNode {
  const t = useTranslate()
  const host = useBotHostLabel(bot.hostId)
  if (chosen === undefined) {
    return followLabel(host, t)
  }
  return chosen === null || chosen.needsSignIn ? (
    <span className="inline-flex items-center gap-1 align-top">
      <TriangleAlert aria-hidden className="size-3.5 text-status-warning-text" />
      {signedOutLabel(t)}
    </span>
  ) : (
    chosen.label
  )
}

function AccountRow({
  value,
  on,
  icon,
  title,
  detail,
  action
}: {
  value: string
  on: boolean
  icon: React.ReactNode
  title: string
  detail: string | null
  /** Stands in for choosing it, as Sign in does. */
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-inset-row=""
      data-row-icon=""
      className="flex min-h-11 w-full min-w-0 items-center gap-2.5 py-2 pr-2.5 pl-3 text-[13px] transition-colors has-[>[role=radio]:enabled:hover]:bg-accent/60"
    >
      <RadioGroupItemSlot value={value} disabled={action !== undefined}>
        <button
          type="button"
          className="-my-2 -ml-3 flex min-w-0 flex-1 items-center gap-2.5 self-stretch py-2 pl-3 text-left outline-none focus-visible:bg-accent/60 disabled:pointer-events-none"
        >
          <span className="flex w-4 shrink-0 self-start justify-center pt-px text-muted-foreground [&_svg]:size-4">
            {icon}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block break-words font-medium leading-[18px]">{title}</span>
            {detail ? (
              <span className="block break-words text-xs leading-4 text-muted-foreground">
                {detail}
              </span>
            ) : null}
          </span>
        </button>
      </RadioGroupItemSlot>
      {action}
      <span className="flex w-4 shrink-0 justify-center">
        {on ? <Check aria-hidden className="size-4 text-foreground" /> : null}
      </span>
    </div>
  )
}

export function BotAccountPage({
  bot,
  update
}: {
  bot: Bot
  update: Update
}): React.JSX.Element | null {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const host = useBotHostLabel(bot.hostId)
  const accounts = useBotAccountChoices(bot)
  if (!accounts) {
    return null
  }
  const { provider, choices, chosen } = accounts
  const active = choices.find((choice) => choice.active)
  const openAccounts = (): void => {
    appStoreActions.openSettingsTarget({
      pane: 'accounts',
      repoId: null,
      sectionId: `accounts-${provider}`,
      hostScope: botTarget(bot),
      intent: 'native-accounts'
    })
    appStoreActions.openSettingsPage()
  }
  const signIn = (
    <Button variant="outline" size="xs" disabled={controlsOff} onClick={openAccounts}>
      {t('auto.components.status.bar.StatusBar.c35af53b73', 'Sign in')}
    </Button>
  )
  const missing = chosen === null ? bot.providerAccount?.email : undefined
  const choose = (value: string): void => {
    const choice = choices.find((entry) => valueOf(entry) === value)
    void update({ providerAccount: choice ? { provider, accountId: choice.id } : null })
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <RadioGroup
        aria-label={t('bots.settingsView.account', 'Account')}
        value={chosen === undefined ? FOLLOW : chosen ? valueOf(chosen) : ''}
        disabled={controlsOff}
        onValueChange={choose}
      >
        <SettingsInsetGroup>
          <AccountRow
            value={FOLLOW}
            on={chosen === undefined}
            icon={host ? <Server /> : <Laptop />}
            title={followLabel(host, t)}
            detail={
              active
                ? t(
                    'bots.settingsView.accountFollowDetail',
                    'Uses the active account, now {{account}}',
                    { account: active.label }
                  )
                : null
            }
          />
          {choices.map((choice) => (
            <AccountRow
              key={valueOf(choice)}
              value={valueOf(choice)}
              on={choice === chosen}
              icon={<UserRound />}
              title={choice.label}
              detail={
                choice.id === null
                  ? host
                    ? t('accounts.cliLogin.onHostOnly', 'Login on {{host}}', { host })
                    : t('accounts.cliLogin.hereOnly', "This machine's login")
                  : choice.needsSignIn
                    ? signedOutLabel(t)
                    : choice.detail
              }
              action={choice.needsSignIn ? signIn : undefined}
            />
          ))}
          {missing ? (
            <AccountRow
              value=""
              on
              icon={<TriangleAlert className="text-status-warning-text" />}
              title={missing}
              detail={t(
                'bots.settingsView.accountMissing',
                'Not signed in here. {{name}} waits until you sign in or choose another account.',
                { name: bot.name }
              )}
              action={signIn}
            />
          ) : null}
        </SettingsInsetGroup>
      </RadioGroup>
      <p className="px-3 text-xs leading-[17px] text-muted-foreground">
        {t(
          'bots.settingsView.accountFoot',
          'Applies from the next message in each chat. At a usage limit, {{name}} follows “Switch accounts automatically” and returns to this account after the reset.',
          { name: bot.name }
        )}
      </p>
    </div>
  )
}
