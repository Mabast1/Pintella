// OctoTEK: connects project sync to this computer's project list and git.
import { homedir } from 'node:os'
import type { Store } from '../../persistence/loading-store/store'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'
import { detectGitRemoteIdentity } from '../../workspaces/catalog/repo-git-remote-identity'
import { addLocalRepoFromPath } from '../../ipc/repos/local-repo-registration'
import {
  notifyReposChanged,
  onReposChangedInMain
} from '../../runtime/events/repos-changed-notification'
import { mainWindow } from '../../window/app-window-registry'
import { OctotekProjectSync } from './project-sync-host'

export function createDesktopProjectSync(store: Store, statePath: string): OctotekProjectSync {
  const projects = new OctotekProjectSync({
    statePath,
    homeDir: homedir(),
    listProjects: () =>
      store
        .getRepos()
        .filter(
          (repo) =>
            repo.kind !== 'folder' && getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID
        )
        .map((repo) => ({
          path: repo.path,
          displayName: repo.displayName,
          badgeColor: repo.badgeColor,
          addedAt: repo.addedAt,
          ...(repo.gitRemoteIdentity ? { remote: repo.gitRemoteIdentity } : {})
        })),
    readRemote: async (path) => {
      const identity = await detectGitRemoteIdentity(path, LOCAL_EXECUTION_HOST_ID, {
        hostGit: true
      })
      return identity
        ? { canonicalKey: identity.canonicalKey, remoteUrl: identity.remoteUrl }
        : null
    },
    addProject: async (path, name) => {
      const result = await addLocalRepoFromPath(store, path, 'git', name)
      if ('error' in result) {
        return false
      }
      notifyReposChanged(mainWindow())
      return true
    },
    log: (message, error) => console.warn(`[octotek-project-sync] ${message}`, error ?? '')
  })
  onReposChangedInMain(() => void projects.refresh())
  void projects.refresh()
  return projects
}
