import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  OrcaCloudSignInProgress,
  OrcaProfileAuthStatus,
  OrcaProfileListResult
} from '../../../shared/orca-profiles/orca-profiles'
import { getOrcaProfileListState } from '../../orca-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../orca-profiles/profile-ui-scope'
import type { OrcaAccountService } from '../../orca-profiles/orca-account-service'
import { onOrcaCloudSessionInvalidated } from '../../orca-profiles/cloud-session/profile-cloud-session-invalidation'
import {
  broadcastOrcaProfileAuthStatusChanged,
  broadcastOrcaProfileSignInProgressChanged,
  broadcastTeamPolicyChanges
} from './orca-profile-auth-status-broadcast'
import {
  getOrcaCloudSignInProgress,
  onOrcaCloudSignInProgressChanged
} from '../../orca-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'
import type { RegisterOrcaProfileHandlersOptions } from './orca-profile-action-handlers'
import { ARTIFACT_PREVIEW_IPC_CHANNELS } from '../../../shared/artifacts/artifact-preview-picture'
import { OCTOTEK_SYNC_IPC_CHANNELS } from '../../../shared/octotek/octotek-sync-status'
import { OCTOTEK_WORKSPACES_IPC_CHANNELS } from '../../../shared/octotek/workspaces'
import { OCTOTEK_KNOWLEDGE_IPC_CHANNELS } from '../../../shared/octotek/knowledge-bridge'
import { OCTOTEK_MEETINGS_IPC_CHANNELS } from '../../../shared/octotek/meetings'
import { OCTOTEK_LOGIN_ACTIVE } from '../../../shared/branding/cloud-sign-in'

const ORCA_PROFILE_ACTION_IPC_CHANNELS = [
  'orcaProfiles:createLocal',
  'orcaProfiles:switch',
  'orcaProfiles:transferProject',
  'orcaProfiles:findProjectProfiles',
  'orcaProfiles:connectCurrent',
  'orcaProfiles:cancelSignIn',
  'orcaProfiles:createCloudLinked',
  'orcaProfiles:refreshAuth',
  'orcaProfiles:signOutCurrent',
  'orcaProfiles:selectOrg',
  'orcaProfiles:openCloudConsole'
] as const

const ORCA_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS = [
  'orcaProfiles:accountDeletionPreview',
  'orcaProfiles:accountDeletionStart'
] as const

export function registerOrcaProfileHandlers(
  store: Store,
  orcaAccount: OrcaAccountService,
  options: RegisterOrcaProfileHandlersOptions = {}
): void {
  ipcMain.handle('orcaProfiles:list', (): OrcaProfileListResult => ({
    ...getOrcaProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  }))

  ipcMain.handle('orcaProfiles:authStatus', (): OrcaProfileAuthStatus =>
    orcaAccount.getAuthStatus()
  )

  ipcMain.handle('orcaProfiles:signInProgress', (): OrcaCloudSignInProgress | null =>
    getOrcaCloudSignInProgress()
  )

  // Push background invalidation; re-entering onAuthMutation would loop into the relay coordinator that just failed.
  onOrcaCloudSessionInvalidated(broadcastOrcaProfileAuthStatusChanged)
  broadcastTeamPolicyChanges()
  onOrcaCloudSignInProgressChanged(broadcastOrcaProfileSignInProgressChanged)

  registerLazyIpcHandleGroup(ORCA_PROFILE_ACTION_IPC_CHANNELS, async (ipc) => {
    const { registerOrcaProfileActionHandlers } = await import('./orca-profile-action-handlers')
    registerOrcaProfileActionHandlers(store, orcaAccount, options, ipc)
  })

  // OctoTEK: Settings' sync section (status, Sync now, on/off).
  registerLazyIpcHandleGroup(OCTOTEK_SYNC_IPC_CHANNELS, async (ipc) => {
    const sync = await import('../../octotek/settings-sync/desktop-settings-sync')
    ipc.handle('octotekSync:status', () => sync.getOctotekSyncStatus())
    ipc.handle('octotekSync:syncNow', () => sync.syncOctotekNow())
    ipc.handle('octotekSync:setEnabled', (_event, enabled: unknown) =>
      sync.setOctotekSyncEnabled(enabled === true)
    )
    ipc.handle('octotekSync:dismissProject', (_event, key: unknown) =>
      typeof key === 'string' ? sync.dismissOctotekProject(key) : sync.getOctotekSyncStatus()
    )
  })

  // OctoTEK: which workspace (Personal or a company) the person is working in.
  registerLazyIpcHandleGroup(OCTOTEK_WORKSPACES_IPC_CHANNELS, async (ipc) => {
    const { registerOctotekWorkspacesHandlers } = await import('../octotek/workspaces-handlers')
    registerOctotekWorkspacesHandlers(ipc)
  })

  // OctoTEK: the Knowledge page (browse, upload, share and search the organization's files).
  registerLazyIpcHandleGroup(OCTOTEK_KNOWLEDGE_IPC_CHANNELS, async (ipc) => {
    const { registerOctotekKnowledgeHandlers } = await import('../octotek/knowledge-handlers')
    registerOctotekKnowledgeHandlers(ipc)
  })

  // Pintella: still pictures for the Artifacts grid.
  registerLazyIpcHandleGroup(ARTIFACT_PREVIEW_IPC_CHANNELS, async (ipc) => {
    const { registerArtifactPreviewHandlers } = await import('../octotek/artifact-preview-handlers')
    registerArtifactPreviewHandlers(store, ipc)
  })

  // Pintella: a colleague's Meetings tab (calls it joins, live transcript, notes).
  registerLazyIpcHandleGroup(OCTOTEK_MEETINGS_IPC_CHANNELS, async (ipc) => {
    const { registerOctotekMeetingsHandlers } = await import('../octotek/meetings-handlers')
    registerOctotekMeetingsHandlers(ipc)
  })
  // A colleague in a call runs its lookups on this computer, so meetings start without a Meetings tab.
  if (OCTOTEK_LOGIN_ACTIVE) {
    void import('../../octotek/meetings/desktop-meetings')
      .then((meetings) => meetings.startMeetingsInBackground())
      .catch((error: unknown) => console.warn('[pintella-meetings] could not start', error))
  }

  registerLazyIpcHandleGroup(ORCA_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS, async (ipc) => {
    const { registerOrcaProfileAccountDeletionHandlers } =
      await import('./orca-profile-account-deletion-handlers')
    registerOrcaProfileAccountDeletionHandlers(orcaAccount, ipc)
  })
}
