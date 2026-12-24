// OctoTEK: the radio rows both compact switchers share (sidebar pill and account menu).
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { OctotekWorkspacesStatus } from '../../../../shared/octotek/workspaces'
import {
  octotekWorkspaceBlocked,
  octotekWorkspaceDetail,
  octotekWorkspaceName
} from './octotek-workspace-labels'
import { runOctotekWorkspacesAction } from './use-octotek-workspaces'

export function OctotekWorkspaceMenuItems({
  status
}: {
  status: OctotekWorkspacesStatus
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <DropdownMenuLabel>
        {t('settings.octotekWorkspaces.switchTitle', 'Switch organization')}
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={status.activeWorkspaceId ?? ''}
        onValueChange={(workspaceId) =>
          void runOctotekWorkspacesAction((api) => api.octotekWorkspacesSelect(workspaceId))
        }
      >
        {status.workspaces.map((workspace) => {
          const blocked = octotekWorkspaceBlocked(workspace, t)
          const detail = blocked ?? octotekWorkspaceDetail(workspace, t)
          return (
            <DropdownMenuRadioItem
              key={workspace.id}
              value={workspace.id}
              indicator="check"
              disabled={blocked !== null}
            >
              <span className="min-w-0">
                <span className="block truncate">{octotekWorkspaceName(workspace, t)}</span>
                {detail ? (
                  <span className="block truncate text-[11px] text-muted-foreground">{detail}</span>
                ) : null}
              </span>
            </DropdownMenuRadioItem>
          )
        })}
      </DropdownMenuRadioGroup>
    </>
  )
}
