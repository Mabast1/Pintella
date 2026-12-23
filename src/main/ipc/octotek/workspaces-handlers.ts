// OctoTEK: IPC for the workspace switcher. Every argument is checked here.
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import * as workspaces from '../../octotek/workspaces/desktop-workspaces'

const ID = /^[\w.:-]{1,128}$/
const id = (value: unknown): string | null =>
  typeof value === 'string' && ID.test(value) ? value : null

export function registerOctotekWorkspacesHandlers(ipc: IpcHandleRegistrar): void {
  ipc.handle('octotekWorkspaces:status', () => workspaces.getOctotekWorkspacesStatus())
  ipc.handle('octotekWorkspaces:refresh', () => workspaces.refreshOctotekWorkspaces())
  ipc.handle('octotekWorkspaces:select', (_event, value: unknown) => {
    const workspaceId = id(value)
    return workspaceId
      ? workspaces.selectOctotekWorkspace(workspaceId)
      : workspaces.getOctotekWorkspacesStatus()
  })
  ipc.handle('octotekWorkspaces:openConsole', (_event, value: unknown) => {
    const workspaceId = id(value)
    return workspaceId ? workspaces.openOctotekWorkspaceConsole(workspaceId) : false
  })
}
