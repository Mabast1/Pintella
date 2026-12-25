import { Fragment } from 'react'
import { Copy, ExternalLink, Loader2, MoreHorizontal, Trash2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import { Button } from '@/components/ui/button'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { copyArtifactLink, openArtifactInBrowser } from './artifact-link-actions'

export type ArtifactRowAction = {
  key: string
  label: string
  icon: LucideIcon
  onSelect: () => void
  /** Rendered after a separator, styled as destructive. */
  destructive?: boolean
  disabled?: boolean
}

// Why: the actions button and the context menu, on rows and cards, must offer the same actions; one source keeps them from drifting.
export function artifactRowActions(
  item: ArtifactListItem,
  deleteDisabled: boolean,
  deleteArtifact: (item: ArtifactListItem) => void,
  t: Translate = translate
): readonly ArtifactRowAction[] {
  return [
    {
      key: 'copy',
      label: t('auto.components.artifacts.copyLink', 'Copy link'),
      icon: Copy,
      onSelect: () => void copyArtifactLink(item.shareUrl)
    },
    {
      key: 'open',
      label: t('auto.components.artifacts.openInBrowser', 'Open in browser'),
      icon: ExternalLink,
      onSelect: () => openArtifactInBrowser(item.shareUrl)
    },
    {
      key: 'delete',
      label: t('auto.components.artifacts.ArtifactsPage.deleteArtifact', 'Delete artifact'),
      icon: Trash2,
      onSelect: () => deleteArtifact(item),
      destructive: true,
      disabled: deleteDisabled
    }
  ]
}

export function ArtifactActionsButton({
  actions,
  deleting,
  className
}: {
  actions: readonly ArtifactRowAction[]
  deleting: boolean
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-toolbar"
          className={cn('scroll-mt-12', className)}
          aria-label={t('auto.components.artifacts.actions', 'Artifact actions')}
          aria-busy={deleting || undefined}
          onClick={(event) => event.stopPropagation()}
        >
          {deleting ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <MoreHorizontal className="size-4" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {actions.map(({ key, label, icon: Icon, onSelect, destructive, disabled }) => (
          <Fragment key={key}>
            {destructive ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              variant={destructive ? 'destructive' : 'default'}
              disabled={disabled}
              onSelect={onSelect}
            >
              <Icon className="size-3.5" />
              {label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ArtifactContextMenuContent({
  actions
}: {
  actions: readonly ArtifactRowAction[]
}): React.JSX.Element {
  return (
    <ContextMenuContent className="w-48">
      {actions.map(({ key, label, icon: Icon, onSelect, destructive, disabled }) => (
        <Fragment key={key}>
          {destructive ? <ContextMenuSeparator /> : null}
          <ContextMenuItem
            variant={destructive ? 'destructive' : 'default'}
            disabled={disabled}
            onSelect={onSelect}
          >
            <Icon className="size-3.5" />
            {label}
          </ContextMenuItem>
        </Fragment>
      ))}
    </ContextMenuContent>
  )
}
