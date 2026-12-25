import React from 'react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  LIST_TABLE_ROW_CLASS,
  LIST_TABLE_ROW_DIVIDER_CLASS,
  LIST_TABLE_ROW_SELECTED_CLASS
} from '@/lib/list-interaction/list-table-layout'
import type { KbItem } from '../../../../shared/octotek/knowledge'
import { KnowledgeItemIcon } from './KnowledgeItemIcon'
import { KnowledgeItemContextMenu, KnowledgeItemMenuButton } from './KnowledgeItemMenus'
import { KnowledgeStatusBadges } from './KnowledgeStatusBadges'
import { kbItemActions, type KbItemActionHandler } from './knowledge-item-actions'
import { kbItemDate, kbKindLine, kbReadFailureText } from './knowledge-labels'
import { KNOWLEDGE_ROW_ATTRIBUTE } from './use-knowledge-item-focus'

export const KNOWLEDGE_GRID_CLASS =
  'grid grid-cols-[minmax(0,1fr)_10rem_7rem_1.75rem] @max-[40rem]/rail-page:grid-cols-[minmax(0,1fr)_1.75rem]'
export const KNOWLEDGE_HIDE_NARROW = '@max-[40rem]/rail-page:hidden'

export function KnowledgeItemRow({
  item,
  personal,
  trashed,
  highlighted,
  tabStop,
  last,
  onAction
}: {
  item: KbItem
  personal: boolean
  trashed: boolean
  highlighted: boolean
  tabStop: boolean
  last: boolean
  onAction: KbItemActionHandler
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const actions = kbItemActions(item, { personal, trashed }, t)
  const primary = trashed ? null : item.kind === 'file' ? 'download' : 'open'
  const failed = item.file?.status === 'failed'

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) {
      return
    }
    if (event.key === 'Enter' && primary) {
      event.preventDefault()
      onAction(primary, item)
    }
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={actions.length === 0}>
        <div
          role="row"
          {...{ [KNOWLEDGE_ROW_ATTRIBUTE]: item.id }}
          tabIndex={tabStop ? 0 : -1}
          data-current={highlighted ? 'true' : undefined}
          aria-selected={highlighted || undefined}
          className={cn(
            KNOWLEDGE_GRID_CLASS,
            LIST_TABLE_ROW_CLASS,
            'py-2 focus-visible:ring-inset motion-reduce:transition-none',
            item.kind === 'file' && 'cursor-default',
            !last && LIST_TABLE_ROW_DIVIDER_CLASS,
            highlighted && LIST_TABLE_ROW_SELECTED_CLASS
          )}
          onClick={() => {
            if (primary === 'open') {
              onAction('open', item)
            }
          }}
          onDoubleClick={() => {
            if (primary === 'download') {
              onAction('download', item)
            }
          }}
          onKeyDown={onKeyDown}
        >
          <div role="gridcell" className="flex min-w-0 items-center gap-2.5">
            <KnowledgeItemIcon item={item} />
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium" title={item.name}>
                  {item.name}
                </span>
                <KnowledgeStatusBadges item={item} personal={personal} />
              </div>
              {failed ? (
                <p className="truncate text-xs text-destructive">
                  {t('octotek.knowledge.couldNotRead', 'Could not read: {{reason}}', {
                    reason: kbReadFailureText(item.file?.errorCode, t)
                  })}
                </p>
              ) : null}
            </div>
          </div>
          <div
            role="gridcell"
            className={cn('truncate text-xs text-muted-foreground', KNOWLEDGE_HIDE_NARROW)}
          >
            {kbKindLine(item, t, personal)}
          </div>
          <div
            role="gridcell"
            className={cn('truncate text-xs text-muted-foreground', KNOWLEDGE_HIDE_NARROW)}
          >
            {kbItemDate(item, locale)}
          </div>
          <div role="gridcell" className="flex justify-end">
            <KnowledgeItemMenuButton
              item={item}
              actions={actions}
              tabStop={tabStop}
              onAction={onAction}
            />
          </div>
        </div>
      </ContextMenuTrigger>
      <KnowledgeItemContextMenu item={item} actions={actions} onAction={onAction} />
    </ContextMenu>
  )
}
