import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'

/** A brand-new profile starts with one "Home" folder project (or "~", the home directory itself). */
function isStarterHomeProject(repos: readonly Repo[]): Repo | null {
  if (repos.length !== 1) {
    return null
  }
  const [repo] = repos
  if (repo.kind !== 'folder') {
    return null
  }
  // The starter folder may be "Home 2" and so on, so its house icon marks it.
  const isHomeFolder =
    repo.repoIcon?.type === 'lucide' &&
    repo.repoIcon.name === 'House' &&
    repo.path.split(/[\\/]/).at(-1) === repo.displayName
  return isHomeFolder || repo.displayName === '~' ? repo : null
}

/**
 * Simple mode opens on the start screen (logo, Add a project, New project), not a terminal in the
 * home folder. Only the untouched starter project of a first run is removed; the folder stays on disk.
 */
export async function leaveStarterHomeProjectForSimpleMode(): Promise<void> {
  const state = useAppStore.getState()
  const starter = isStarterHomeProject(state.repos)
  if (!starter) {
    return
  }
  await state.removeProject(starter.id, {
    hostId: LOCAL_EXECUTION_HOST_ID,
    errorFeedback: 'silent'
  })
}
