import { toast } from 'sonner'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { translate } from '@/i18n/i18n'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import {
  workModeEntryUpdate,
  workRoleSelectionUpdate
} from '../../../shared/work-mode/work-mode-policy'
import type { WorkModeSettings, WorkRoleId } from '../../../shared/work-mode/work-mode-types'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { WorkRolePicker } from './WorkRolePicker'
import { leaveStarterHomeProjectForSimpleMode } from './simple-mode-start'

/** Asked once: a stored role or mode (skip, sync or Settings) means the question was answered. */
export function needsWorkRolePick(settings: WorkModeSettings | null): boolean {
  return settings !== null && settings.workRole === undefined && settings.workMode === undefined
}

async function saveWorkModeSettings(updates: Partial<GlobalSettings>): Promise<boolean> {
  try {
    await appStoreActions.updateSettingsOrThrow(updates)
    return true
  } catch (err) {
    toast.error(translate('workMode.picker.saveFailed', 'Could not save your choice'), {
      description: readIpcErrorDetail(err) ?? String(err)
    })
    return false
  }
}

/** Shows the role picker before the welcome flow on a first run, then the flow itself. */
export function WorkRoleGate({ children }: { children: React.ReactNode }): React.ReactNode {
  const needsPick = useAppStoreKey('settings', needsWorkRolePick)
  if (!needsPick) {
    return children
  }
  return (
    <WorkRolePicker
      onPick={async (role: WorkRoleId) => {
        const update = workRoleSelectionUpdate(role)
        const simple = update?.workMode === 'simple'
        const entry = update
          ? {
              ...update,
              ...workModeEntryUpdate(update.workMode),
              // New profiles start on the Unified sidebar, whose start page can offer a terminal and
              // lists threads, not projects. Simple mode opens on its own start screen instead.
              ...(simple ? { experimentalUnifiedSidebar: false } : {})
            }
          : null
        if (!update || !entry || !(await saveWorkModeSettings(entry))) {
          return false
        }
        if (simple) {
          appStoreActions.setGroupBy('repo')
          await leaveStarterHomeProjectForSimpleMode().catch(() => undefined)
        }
        return true
      }}
      // Skipping keeps the full app, as before this question existed.
      onSetUpLater={() => void saveWorkModeSettings({ workMode: 'developer' })}
    />
  )
}
