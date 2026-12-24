import { app, BrowserWindow, shell } from 'electron'
import { OCTOTEK_LOGIN_ACTIVE } from '../../../shared/branding/cloud-sign-in'
import {
  OCTOTEK_WORKSPACES_STATUS_CHANGED_CHANNEL,
  type OctotekWorkspace,
  type OctotekWorkspacesStatus
} from '../../../shared/octotek/workspaces'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import { OrcaCloudRequestError } from '../../orca-profiles/cloud-auth/profile-cloud-client'
import { runWithFreshOrcaCloudSession } from '../../orca-profiles/cloud-session/profile-cloud-session-refresh'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { mainProcessState as state } from '../../startup/main-process-state'
import { readSyncActiveProfile } from '../settings-sync/sync-active-profile'
import { WorkspacesRequestError } from './workspaces-client'
import { OctotekWorkspaces, type WorkspacesAccount } from './workspaces-service'
import { workspacesStatePath } from './workspaces-state'

let service: OctotekWorkspaces | null = null

const NOT_AVAILABLE: OctotekWorkspacesStatus = {
  available: false,
  signedIn: false,
  loading: false,
  outcome: null,
  workspaces: [],
  activeWorkspaceId: null,
  activeWorkspace: null,
  lastLoadedAt: null
}

/** The signed-in OctoTEK account with a way to run calls on a fresh token; null when signed out. */
export async function currentAccount(): Promise<WorkspacesAccount | null> {
  const configState = getOrcaCloudAuthConfig()
  const startup = state.activeOrcaProfile
  if (!configState.configured || !startup) {
    return null
  }
  const userDataPath = getProfileUserDataPath()
  const active = await readSyncActiveProfile(startup, userDataPath)
  const cloud = active.profile.cloud
  if (!cloud) {
    return null
  }
  const config = configState.config
  return {
    userId: cloud.userId,
    apiBaseUrl: config.apiBaseUrl,
    async withAccessToken(operation) {
      const result = await runWithFreshOrcaCloudSession(config, active, userDataPath, (session) =>
        operation(session.accessToken).catch((error: unknown) => {
          // Lets the session refresh once on an expired token, as other cloud calls do.
          if (error instanceof WorkspacesRequestError && error.statusCode === 401) {
            throw new OrcaCloudRequestError(401)
          }
          throw error
        })
      )
      return result.status === 'ok' ? { value: result.value } : null
    }
  }
}

function broadcast(status: OctotekWorkspacesStatus): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(OCTOTEK_WORKSPACES_STATUS_CHANGED_CHANNEL, status)
    }
  }
}

function workspaces(): OctotekWorkspaces | null {
  // Only OctoTEK's own login service has workspaces; never ask Orca Cloud for them.
  if (!OCTOTEK_LOGIN_ACTIVE) {
    return null
  }
  if (!service) {
    service = new OctotekWorkspaces({
      statePath: workspacesStatePath(app.getPath('userData')),
      fetch: (url, init) => mainSessionFetch(url, init),
      getAccount: currentAccount,
      openExternal: (url) => shell.openExternal(url),
      log: (message, error) => console.warn(`[octotek-workspaces] ${message}`, error ?? '')
    })
    service.onStatus(broadcast)
  }
  return service
}

export async function getOctotekWorkspacesStatus(): Promise<OctotekWorkspacesStatus> {
  return (await workspaces()?.getStatus()) ?? NOT_AVAILABLE
}

export async function refreshOctotekWorkspaces(): Promise<OctotekWorkspacesStatus> {
  return (await workspaces()?.refresh()) ?? NOT_AVAILABLE
}

export async function selectOctotekWorkspace(id: string): Promise<OctotekWorkspacesStatus> {
  return (await workspaces()?.select(id)) ?? NOT_AVAILABLE
}

export async function openOctotekWorkspaceConsole(id: string, page?: 'groups'): Promise<boolean> {
  return (await workspaces()?.openConsole(id, page)) ?? false
}

/** The workspace the signed-in person is working in on this computer; null when signed out or not available. */
export async function getActiveOctotekWorkspace(): Promise<OctotekWorkspace | null> {
  return (await getOctotekWorkspacesStatus()).activeWorkspace
}
