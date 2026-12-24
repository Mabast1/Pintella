// OctoTEK: the sidebar footer's workspace pill. Shown only to people who belong to a company.
import { Building2, ChevronsUpDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { hasOctotekTeamWorkspace } from '../../../../shared/octotek/workspaces'
import { OctotekWorkspaceMenuItems } from './OctotekWorkspaceMenuItems'
import { octotekWorkspaceName } from './octotek-workspace-labels'
import { useOctotekWorkspaces } from './use-octotek-workspaces'

export function OctotekWorkspacePill(): React.JSX.Element | null {
  const t = useTranslate()
  const status = useOctotekWorkspaces()
  if (!status || !hasOctotekTeamWorkspace(status) || !status.activeWorkspace) {
    return null
  }
  const name = octotekWorkspaceName(status.activeWorkspace, t)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          className="min-w-0 max-w-36"
          aria-label={t('settings.octotekWorkspaces.switcherLabel', 'Organization: {{name}}', {
            name
          })}
        >
          <Building2 className="size-3.5 shrink-0" />
          <span className="truncate">{name}</span>
          <ChevronsUpDown className="size-3 shrink-0 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-56">
        <OctotekWorkspaceMenuItems status={status} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
