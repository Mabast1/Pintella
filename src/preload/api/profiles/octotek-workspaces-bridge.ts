import { ipcRenderer } from 'electron'
import {
  OCTOTEK_WORKSPACES_STATUS_CHANGED_CHANNEL,
  type OctotekWorkspacesStatus
} from '../../../shared/octotek/workspaces'
import type { OrcaProfileApi } from './orca-profile-api'

type WorkspacesBridge = Pick<
  OrcaProfileApi,
  | 'octotekWorkspacesStatus'
  | 'octotekWorkspacesRefresh'
  | 'octotekWorkspacesSelect'
  | 'octotekWorkspacesOpenConsole'
  | 'onOctotekWorkspacesStatusChanged'
>

export const octotekWorkspacesBridge: WorkspacesBridge = {
  octotekWorkspacesStatus: () => ipcRenderer.invoke('octotekWorkspaces:status'),
  octotekWorkspacesRefresh: () => ipcRenderer.invoke('octotekWorkspaces:refresh'),
  octotekWorkspacesSelect: (workspaceId) =>
    ipcRenderer.invoke('octotekWorkspaces:select', workspaceId),
  octotekWorkspacesOpenConsole: (workspaceId) =>
    ipcRenderer.invoke('octotekWorkspaces:openConsole', workspaceId),
  onOctotekWorkspacesStatusChanged: (callback) => {
    const listener = (_event: unknown, status: OctotekWorkspacesStatus): void => callback(status)
    ipcRenderer.on(OCTOTEK_WORKSPACES_STATUS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(OCTOTEK_WORKSPACES_STATUS_CHANGED_CHANNEL, listener)
  }
}
