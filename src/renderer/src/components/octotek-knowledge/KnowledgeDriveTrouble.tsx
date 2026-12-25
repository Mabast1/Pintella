import React from 'react'
import { Button } from '@/components/ui/button'
import { BOTS_GOOGLE_SECTION_ID } from '@/components/settings/bots/bot-settings-section-ids'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import type { KbDriveTrouble } from '../../../../shared/octotek/knowledge-drive'
import { kb } from './knowledge-client'
import { kbWatchErrorText } from './knowledge-watch-labels'

/** Google accounts are connected on the Bots page of Settings. */
function openGoogleSettings(): void {
  appStoreActions.openSettingsTarget({
    pane: 'bots',
    repoId: null,
    sectionId: BOTS_GOOGLE_SECTION_ID
  })
  appStoreActions.openSettingsPage()
}

function troubleText(trouble: KbDriveTrouble, t: Translate): string {
  switch (trouble.state) {
    case 'not_connected':
      return t(
        'octotek.knowledge.drive.notConnected',
        'Connect a Google account with Google Drive turned on.'
      )
    case 'reconnect':
      return kbWatchErrorText('drive_reconnect', t)
    case 'gateway_off':
      return kbWatchErrorText('drive_gateway_off', t)
    case 'blocked':
      return kbWatchErrorText('drive_blocked', t)
  }
}

/** Why Google Drive cannot be asked, and the one step that fixes it. */
export function KnowledgeDriveTrouble({
  trouble,
  onLeave
}: {
  trouble: KbDriveTrouble
  /** Runs before Settings opens, so a dialog does not stay on top of it. */
  onLeave?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const settings = (): void => {
    onLeave?.()
    openGoogleSettings()
  }
  return (
    <div role="status" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <p className="min-w-0 flex-1 basis-56 text-[13px] text-muted-foreground">
        {'account' in trouble ? `${trouble.account}: ` : ''}
        {troubleText(trouble, t)}
      </p>
      {trouble.state === 'gateway_off' ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void kb().openDriveFile(trouble.enableUrl)}
        >
          {t('octotek.knowledge.drive.turnOn', 'Turn it on at Google')}
        </Button>
      ) : trouble.state === 'blocked' ? null : (
        <Button type="button" variant="outline" size="sm" onClick={settings}>
          {trouble.state === 'not_connected'
            ? t('octotek.knowledge.drive.connect', 'Connect Google')
            : t('octotek.knowledge.drive.reconnect', 'Sign in again')}
        </Button>
      )}
    </div>
  )
}
