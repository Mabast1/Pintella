// OctoTEK: the account menu's workspace row. Shown only to people who belong to a company.
import { Building2 } from 'lucide-react'
import {
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { hasOctotekTeamWorkspace } from '../../../../shared/octotek/workspaces'
import { OctotekWorkspaceMenuItems } from './OctotekWorkspaceMenuItems'
import { octotekWorkspaceName } from './octotek-workspace-labels'
import { useOctotekWorkspaces } from './use-octotek-workspaces'

export function OctotekWorkspaceAccountSubmenu(): React.JSX.Element | null {
  const t = useTranslate()
  const status = useOctotekWorkspaces()
  if (!status || !hasOctotekTeamWorkspace(status) || !status.activeWorkspace) {
    return null
  }
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Building2 className="size-3.5" />
          <span className="truncate">{octotekWorkspaceName(status.activeWorkspace, t)}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-56" scrollable>
          <OctotekWorkspaceMenuItems status={status} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
    </>
  )
}
