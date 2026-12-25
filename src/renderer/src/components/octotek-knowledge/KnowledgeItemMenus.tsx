import React from 'react'
import { MoreHorizontal } from 'lucide-react'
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
import { useTranslate } from '@/i18n/use-translate'
import type { KbItem } from '../../../../shared/octotek/knowledge'
import type { KbItemAction, KbItemActionHandler } from './knowledge-item-actions'

type MenuProps = {
  item: KbItem
  actions: readonly KbItemAction[]
  onAction: KbItemActionHandler
}

export function KnowledgeItemMenuButton({
  item,
  actions,
  tabStop,
  className,
  onAction
}: MenuProps & { tabStop: boolean; className?: string }): React.JSX.Element | null {
  const t = useTranslate()
  if (actions.length === 0) {
    return null
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost-inset"
          size="icon-toolbar"
          tabIndex={tabStop ? 0 : -1}
          className={className}
          aria-label={t('octotek.knowledge.moreFor', 'More actions for {{name}}', {
            name: item.name
          })}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
        {actions.map((action) => (
          <React.Fragment key={action.id}>
            {action.separatorBefore ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              variant={action.destructive ? 'destructive' : 'default'}
              onSelect={() => onAction(action.id, item)}
            >
              {action.label}
            </DropdownMenuItem>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function KnowledgeItemContextMenu({
  item,
  actions,
  onAction
}: MenuProps): React.JSX.Element {
  return (
    <ContextMenuContent>
      {actions.map((action) => (
        <React.Fragment key={action.id}>
          {action.separatorBefore ? <ContextMenuSeparator /> : null}
          <ContextMenuItem
            variant={action.destructive ? 'destructive' : 'default'}
            onSelect={() => onAction(action.id, item)}
          >
            {action.label}
          </ContextMenuItem>
        </React.Fragment>
      ))}
    </ContextMenuContent>
  )
}
