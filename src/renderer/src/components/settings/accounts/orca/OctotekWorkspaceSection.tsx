// OctoTEK: Settings › Account › "Workspace": which workspace (Personal or a company) you work in.
import { useState } from 'react'
import { Check, ExternalLink, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  octotekWorkspaceBlocked,
  octotekWorkspaceDetail,
  octotekWorkspaceName
} from '@/components/octotek-workspaces/octotek-workspace-labels'
import {
  runOctotekWorkspacesAction,
  useOctotekWorkspaces
} from '@/components/octotek-workspaces/use-octotek-workspaces'
import { SettingsSubsectionHeader } from '../../form-controls/SettingsFormControls'
import {
  hasOctotekTeamWorkspace,
  octotekWorkspaceConsolePath,
  type OctotekWorkspace,
  type OctotekWorkspacesStatus
} from '../../../../../../shared/octotek/workspaces'

function fallbackNotice(status: OctotekWorkspacesStatus, t: Translate): string | null {
  const fallback = status.fallback
  if (!fallback) {
    return null
  }
  const name = fallback.name ?? t('settings.octotekWorkspaces.thatWorkspace', 'That organization')
  return fallback.reason === 'not-active'
    ? t(
        'settings.octotekWorkspaces.fallbackNotActive',
        '{{name}} is not active right now, so you are working in Personal again.',
        { name }
      )
    : t(
        'settings.octotekWorkspaces.fallbackNotFound',
        '{{name}} is no longer available to you, so you are working in Personal again.',
        { name }
      )
}

function problemNotice(status: OctotekWorkspacesStatus, t: Translate): string | null {
  if (status.problem === 'reconnect-required') {
    return t(
      'settings.octotekWorkspaces.reconnect',
      'Your session expired. Sign in again to update your organizations.'
    )
  }
  if (status.problem === 'failed') {
    return t(
      'settings.octotekWorkspaces.failed',
      'Couldn’t update your organizations. Check your connection and try again.'
    )
  }
  return null
}

async function openConsole(workspace: OctotekWorkspace, t: Translate): Promise<void> {
  const opened = await window.api.orcaProfiles
    .octotekWorkspacesOpenConsole(workspace.id)
    .catch(() => false)
  if (!opened) {
    toast.error(
      t('settings.octotekWorkspaces.consoleFailed', 'Couldn’t open the browser. Try again.')
    )
  }
}

function WorkspaceRow({
  workspace,
  active,
  busy,
  onSelect
}: {
  workspace: OctotekWorkspace
  active: boolean
  busy: boolean
  onSelect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const blocked = octotekWorkspaceBlocked(workspace, t)
  const detail = blocked ?? octotekWorkspaceDetail(workspace, t)
  return (
    <div className="flex items-center gap-2 px-3 py-2">
      <button
        type="button"
        role="radio"
        aria-checked={active}
        disabled={busy || blocked !== null}
        onClick={active ? undefined : onSelect}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring',
          blocked !== null && 'opacity-60'
        )}
      >
        <span className="flex size-4 shrink-0 items-center justify-center text-foreground">
          {active ? <Check className="size-4" /> : null}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">
            {octotekWorkspaceName(workspace, t)}
          </span>
          {detail ? (
            <span className="block truncate text-xs text-muted-foreground">{detail}</span>
          ) : null}
        </span>
      </button>
      {octotekWorkspaceConsolePath(workspace) ? (
        <Button
          type="button"
          variant="link"
          size="inlineText"
          className="shrink-0"
          onClick={() => void openConsole(workspace, t)}
        >
          {t('settings.octotekWorkspaces.openConsole', 'Open organization console')}
          <ExternalLink />
        </Button>
      ) : null}
    </div>
  )
}

export function OctotekWorkspaceSection(): React.JSX.Element | null {
  const t = useTranslate()
  const status = useOctotekWorkspaces()
  const [busy, setBusy] = useState(false)

  // Nothing shows until the first answer, so the section never flashes where workspaces are off.
  if (
    !status?.available ||
    !status.signedIn ||
    (status.outcome === null && status.lastLoadedAt === null)
  ) {
    return null
  }

  const run = (action: Parameters<typeof runOctotekWorkspacesAction>[0]): Promise<void> => {
    setBusy(true)
    return runOctotekWorkspacesAction(action).finally(() => setBusy(false))
  }
  const title = t('settings.octotekWorkspaces.title', 'Organization')
  const notices = [fallbackNotice(status, t), problemNotice(status, t)].filter(
    (line): line is string => line !== null
  )

  return (
    <div className="space-y-3 border-t border-border/60 pt-5">
      <SettingsSubsectionHeader
        title={title}
        description={t(
          'settings.octotekWorkspaces.description',
          'Switching only chooses where you are working: Personal or an organization. Your settings, colleagues and projects stay with your account.'
        )}
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || status.loading}
            onClick={() => void run((api) => api.octotekWorkspacesRefresh())}
          >
            <RefreshCw className={status.loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            {t('settings.octotekWorkspaces.refresh', 'Refresh')}
          </Button>
        }
      />
      <div
        role="radiogroup"
        aria-label={title}
        className="divide-y divide-border/60 rounded-md border border-border/60"
      >
        {status.workspaces.map((workspace) => (
          <WorkspaceRow
            key={workspace.id}
            workspace={workspace}
            active={workspace.id === status.activeWorkspaceId}
            busy={busy}
            onSelect={() => void run((api) => api.octotekWorkspacesSelect(workspace.id))}
          />
        ))}
      </div>
      {hasOctotekTeamWorkspace(status) ? null : (
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.octotekWorkspaces.onlyPersonal',
            'Organizations appear here once one invites you.'
          )}
        </p>
      )}
      {notices.length > 0 ? (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {notices.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
