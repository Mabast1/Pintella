// The account row over a bot's models: its computer's active account, or one saved there.
import type { AgentPickerAccounts } from '@/components/agent/AgentPickerAccounts'
import { useTranslate } from '@/i18n/use-translate'
import type { BotProviderAccountPick } from '#shared/bots/settings/bot-provider-account'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { followLabel, signedOutLabel } from '../settings-view/bot-account-labels'
import {
  useBotAccountChoices,
  type BotAccountOwner
} from '../settings-view/use-bot-account-choices'

const FOLLOW = 'follow'
const CLI_LOGIN = 'cli-login'

/** Undefined with one saved account or none, when the picker looks as it does without accounts. */
export function useBotAgentAccounts(
  bot: BotAccountOwner,
  onPick: ((account: BotProviderAccountPick | null) => void) | undefined
): AgentPickerAccounts | undefined {
  const t = useTranslate()
  const host = useBotHostLabel(bot.hostId)
  const accounts = useBotAccountChoices(bot, onPick !== undefined)
  if (!onPick || !accounts || accounts.choices.filter(({ id }) => id !== null).length < 2) {
    return undefined
  }
  const { provider, choices, chosen } = accounts
  const active = choices.find((choice) => choice.active)
  const follow = followLabel(host, t)
  return {
    agent: bot.agent,
    title: t('bots.settingsView.account', 'Account'),
    label: chosen === undefined ? follow : (chosen?.label ?? signedOutLabel(t)),
    rows: [
      {
        id: FOLLOW,
        label: follow,
        detail:
          active &&
          t('bots.settingsView.accountFollowNow', 'Now {{account}}', { account: active.label }),
        current: chosen === undefined
      },
      // The CLI's own login is chosen on the Account page; here it only shows once it is.
      ...choices
        .filter((choice) => choice.id !== null || choice === chosen)
        .map((choice) => ({
          id: choice.id ?? CLI_LOGIN,
          label: choice.label,
          detail: choice.needsSignIn ? signedOutLabel(t) : choice.detail,
          current: choice === chosen,
          disabled: choice.needsSignIn
        }))
    ],
    onPick: (id) =>
      onPick(id === FOLLOW ? null : { provider, accountId: id === CLI_LOGIN ? null : id })
  }
}
