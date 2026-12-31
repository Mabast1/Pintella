import {
  ORCA_PROFILE_ACTION_CHANNELS,
  ORCA_SIGN_IN_CHANNELS,
  ORCA_ACCOUNT_SESSION_CHANNELS,
  ORCA_ACCOUNT_DELETION_CHANNELS
} from '#shared/backend/backend-orca-profiles-ipc-channels'
import type { Store } from '../../persistence/loading-store/store'
import type {
  OrcaCloudSignInProgress,
  OrcaProfileListResult
} from '#shared/orca-profiles/orca-profiles'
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
import {
  registerLazyIpcGroup,
  type IpcHandleListener,
  type IpcHandleRegistrar
} from '../lazy-ipc-group'
import type { RegisterOrcaProfileHandlersOptions } from './orca-profile-action-handlers'
import { ARTIFACT_PREVIEW_IPC_CHANNELS } from '../../../shared/artifacts/artifact-preview-picture'
import { OCTOTEK_SYNC_IPC_CHANNELS } from '../../../shared/octotek/octotek-sync-status'
import { OCTOTEK_WORKSPACES_IPC_CHANNELS } from '../../../shared/octotek/workspaces'
import { OCTOTEK_KNOWLEDGE_IPC_CHANNELS } from '../../../shared/octotek/knowledge-bridge'
import { OCTOTEK_MEETINGS_IPC_CHANNELS } from '../../../shared/octotek/meetings'
import { OCTOTEK_LOGIN_ACTIVE } from '../../../shared/branding/cloud-sign-in'

const ORCA_PROFILE_ACTION_IPC_CHANNELS = [
  ...ORCA_PROFILE_ACTION_CHANNELS,
  ...ORCA_SIGN_IN_CHANNELS,
  ...ORCA_ACCOUNT_SESSION_CHANNELS
] as const

type ProfileActions = RegisterOrcaProfileHandlersOptions & { store: Store }
type IsTrusted = (event: Parameters<IpcHandleListener>[0]) => boolean

/** The fork's own pages, all desktop only. */
function registerOctotekHandlers(ipc: IpcHandleRegistrar, store: Store): void {
  // OctoTEK: Settings' sync section (status, Sync now, on/off).
  registerLazyIpcGroup(ipc, OCTOTEK_SYNC_IPC_CHANNELS, async (actions) => {
    const sync = await import('../../octotek/settings-sync/desktop-settings-sync')
    actions.handle('octotekSync:status', () => sync.getOctotekSyncStatus())
    actions.handle('octotekSync:syncNow', () => sync.syncOctotekNow())
    actions.handle('octotekSync:setEnabled', (_event, enabled: unknown) =>
      sync.setOctotekSyncEnabled(enabled === true)
    )
    actions.handle('octotekSync:dismissProject', (_event, key: unknown) =>
      typeof key === 'string' ? sync.dismissOctotekProject(key) : sync.getOctotekSyncStatus()
    )
  })

  // OctoTEK: which workspace (Personal or a company) the person is working in.
  registerLazyIpcGroup(ipc, OCTOTEK_WORKSPACES_IPC_CHANNELS, async (actions) => {
    const { registerOctotekWorkspacesHandlers } = await import('../octotek/workspaces-handlers')
    registerOctotekWorkspacesHandlers(actions)
  })

  // OctoTEK: the Knowledge page (browse, upload, share and search the organization's files).
  registerLazyIpcGroup(ipc, OCTOTEK_KNOWLEDGE_IPC_CHANNELS, async (actions) => {
    const { registerOctotekKnowledgeHandlers } = await import('../octotek/knowledge-handlers')
    registerOctotekKnowledgeHandlers(actions)
  })

  // Pintella: still pictures for the Artifacts grid.
  registerLazyIpcGroup(ipc, ARTIFACT_PREVIEW_IPC_CHANNELS, async (actions) => {
    const { registerArtifactPreviewHandlers } = await import('../octotek/artifact-preview-handlers')
    registerArtifactPreviewHandlers(store, actions)
  })

  // Pintella: a colleague's Meetings tab (calls it joins, live transcript, notes).
  registerLazyIpcGroup(ipc, OCTOTEK_MEETINGS_IPC_CHANNELS, async (actions) => {
    const { registerOctotekMeetingsHandlers } = await import('../octotek/meetings-handlers')
    registerOctotekMeetingsHandlers(actions)
  })
  // A colleague in a call runs its lookups on this computer, so meetings start without a Meetings tab.
  if (OCTOTEK_LOGIN_ACTIVE) {
    void import('../../octotek/meetings/desktop-meetings')
      .then((meetings) => meetings.startMeetingsInBackground())
      .catch((error: unknown) => console.warn('[pintella-meetings] could not start', error))
  }
}

export function registerDesktopOrcaProfileHandlers(
  ipc: IpcHandleRegistrar,
  orcaAccount: OrcaAccountService,
  isTrusted: IsTrusted,
  profiles: ProfileActions
): void {
  ipc.handle('orcaProfiles:list', (): OrcaProfileListResult => ({
    ...getOrcaProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  }))
  registerOctotekHandlers(ipc, profiles.store)
  registerOrcaProfileHandlers(ipc, orcaAccount, isTrusted, profiles)
}

export function registerOrcaProfileHandlers(
  ipc: IpcHandleRegistrar,
  orcaAccount: OrcaAccountService,
  isTrusted: IsTrusted,
  profiles: ProfileActions
): () => void {
  ipc.handle('orcaProfiles:authStatus', () => orcaAccount.readAuthStatus())

  ipc.handle('orcaProfiles:signInProgress', (): OrcaCloudSignInProgress | null =>
    getOrcaCloudSignInProgress()
  )

  // Push background invalidation; re-entering onAuthMutation would loop into the relay coordinator that just failed.
  const stopInvalidation = onOrcaCloudSessionInvalidated(broadcastOrcaProfileAuthStatusChanged)
  const stopPolicy = broadcastTeamPolicyChanges()
  const stopProgress = onOrcaCloudSignInProgressChanged(broadcastOrcaProfileSignInProgressChanged)

  registerLazyIpcGroup(ipc, ORCA_PROFILE_ACTION_IPC_CHANNELS, async (actions) => {
    const { registerOrcaProfileActionHandlers, registerOrcaAccountActions } =
      await import('./orca-profile-action-handlers')
    registerOrcaProfileActionHandlers(profiles.store, orcaAccount, profiles, actions)
    registerOrcaAccountActions(orcaAccount, actions)
  })

  registerLazyIpcGroup(ipc, ORCA_ACCOUNT_DELETION_CHANNELS, async (actions) => {
    const { registerOrcaProfileAccountDeletionHandlers } =
      await import('./orca-profile-account-deletion-handlers')
    registerOrcaProfileAccountDeletionHandlers(orcaAccount, actions, isTrusted)
  })
  return () => {
    stopInvalidation()
    stopPolicy()
    stopProgress()
  }
}
