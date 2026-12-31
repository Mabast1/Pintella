import { ARTIFACT_PREVIEW_IPC_CHANNELS } from '#shared/artifacts/artifact-preview-picture'
import { OCTOTEK_SYNC_IPC_CHANNELS } from '#shared/octotek/octotek-sync-status'
import { OCTOTEK_WORKSPACES_IPC_CHANNELS } from '#shared/octotek/workspaces'
import { OCTOTEK_KNOWLEDGE_IPC_CHANNELS } from '#shared/octotek/knowledge-bridge'
import { OCTOTEK_MEETINGS_IPC_CHANNELS } from '#shared/octotek/meetings'
import { OCTOTEK_LOGIN_ACTIVE } from '#shared/branding/cloud-sign-in'
import type { Store } from '../../persistence/loading-store/store'
import { registerLazyIpcGroup, type IpcHandleRegistrar } from '../lazy-ipc-group'

/** The fork's own pages. Desktop only: the backend process must not load them, nor the browser that demos use. */
export function registerOctotekHandlers(ipc: IpcHandleRegistrar, store: Store): void {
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
    const { registerOctotekWorkspacesHandlers } = await import('./workspaces-handlers')
    registerOctotekWorkspacesHandlers(actions)
  })

  // OctoTEK: the Knowledge page (browse, upload, share and search the organization's files).
  registerLazyIpcGroup(ipc, OCTOTEK_KNOWLEDGE_IPC_CHANNELS, async (actions) => {
    const { registerOctotekKnowledgeHandlers } = await import('./knowledge-handlers')
    registerOctotekKnowledgeHandlers(actions)
  })

  // Pintella: still pictures for the Artifacts grid.
  registerLazyIpcGroup(ipc, ARTIFACT_PREVIEW_IPC_CHANNELS, async (actions) => {
    const { registerArtifactPreviewHandlers } = await import('./artifact-preview-handlers')
    registerArtifactPreviewHandlers(store, actions)
  })

  // Pintella: a colleague's Meetings tab (calls it joins, live transcript, notes).
  registerLazyIpcGroup(ipc, OCTOTEK_MEETINGS_IPC_CHANNELS, async (actions) => {
    const { registerOctotekMeetingsHandlers } = await import('./meetings-handlers')
    registerOctotekMeetingsHandlers(actions)
  })
  // A colleague in a call runs its lookups on this computer, so meetings start without a Meetings tab.
  if (OCTOTEK_LOGIN_ACTIVE) {
    void import('../../octotek/meetings/desktop-meetings')
      .then((meetings) => meetings.startMeetingsInBackground())
      .catch((error: unknown) => console.warn('[pintella-meetings] could not start', error))
  }
}
