import type { Translate } from '@/i18n/use-translate'

/** A bot without its own account, by the computer it runs on; null is this one. */
export function followLabel(host: string | null, t: Translate): string {
  return host
    ? t('bots.settingsView.accountFollowHost', 'Follow {{host}}', { host })
    : t('bots.settingsView.accountFollow', 'Follow this computer')
}

export const signedOutLabel = (t: Translate) =>
  t('auto.components.status.bar.StatusBar.signedOutAccounts', 'Signed out')
