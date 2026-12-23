import type { Translate } from '@/i18n/use-translate'
import type { OctotekWorkspace } from '../../../../shared/octotek/workspaces'

export function octotekWorkspaceName(workspace: OctotekWorkspace, t: Translate): string {
  return workspace.kind === 'personal'
    ? t('settings.octotekWorkspaces.personal', 'Personal')
    : workspace.name
}

function roleLabel(workspace: OctotekWorkspace, t: Translate): string {
  switch (workspace.role) {
    case 'owner':
      return t('settings.octotekWorkspaces.roleOwner', 'Owner')
    case 'admin':
      return t('settings.octotekWorkspaces.roleAdmin', 'Admin')
    case 'guest':
      return t('settings.octotekWorkspaces.roleGuest', 'Guest')
    case 'member':
      return t('settings.octotekWorkspaces.roleMember', 'Member')
  }
}

/** The small line under a name: "Team · Admin" for a company, the plan alone for Personal. */
export function octotekWorkspaceDetail(workspace: OctotekWorkspace, t: Translate): string {
  if (workspace.kind === 'personal') {
    return workspace.planName
  }
  return [workspace.planName, roleLabel(workspace, t)].filter(Boolean).join(' · ')
}

/** Why a workspace can't be switched to, or null when it can. */
export function octotekWorkspaceBlocked(workspace: OctotekWorkspace, t: Translate): string | null {
  if (workspace.kind === 'personal' || workspace.status === 'active') {
    return null
  }
  return workspace.status === 'suspended'
    ? t('settings.octotekWorkspaces.suspended', 'Suspended. Ask an owner of this company.')
    : t('settings.octotekWorkspaces.scheduledDeletion', 'Scheduled for deletion.')
}
