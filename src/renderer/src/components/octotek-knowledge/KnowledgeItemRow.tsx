import React from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { cn } from '@/lib/class-names'
import {
  LIST_TABLE_ROW_CLASS,
  LIST_TABLE_ROW_DIVIDER_CLASS,
  LIST_TABLE_ROW_SELECTED_CLASS
} from '@/lib/list-interaction/list-table-layout'
import type { KbItem } from '../../../../shared/octotek/knowledge'
import { KnowledgeItemIcon } from './KnowledgeItemIcon'
import {
  kbItemActions,
  type KbItemAction,
  type KbItemActionHandler
} from './knowledge-item-actions'
import { kbKindLine, kbReadFailureText } from './knowledge-labels'

export const KNOWLEDGE_GRID_CLASS =
  'grid grid-cols-[minmax(0,1fr)_10rem_7rem_1.75rem] @max-[40rem]/rail-page:grid-cols-[minmax(0,1fr)_1.75rem]'
export const KNOWLEDGE_HIDE_NARROW = '@max-[40rem]/rail-page:hidden'
export const KNOWLEDGE_ROW_ATTRIBUTE = 'data-knowledge-row'

const DATE: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }

function StatusBadges({
  item,
  personal
}: {
  item: KbItem
  personal: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const status = item.file?.status
  return (
    <>
      {/* Nothing in a person's own library is shared, so access badges would only confuse. */}
      {personal ? null : item.access === 'shared' ? (
        <Badge variant="compactOutline">{t('octotek.knowledge.badge.shared', 'Shared')}</Badge>
      ) : item.access === 'restricted' && !item.open ? (
        <Badge variant="compactOutline">
          {t('octotek.knowledge.badge.restricted', 'Restricted')}
        </Badge>
      ) : null}
      {status === 'uploading' || status === 'queued' || status === 'processing' ? (
        <Badge variant="compactMuted">
          <LoadingSpinner className="size-3" />
          {status === 'uploading'
            ? t('octotek.knowledge.badge.uploading', 'Uploading')
            : t('octotek.knowledge.badge.reading', 'Reading')}
        </Badge>
      ) : null}
    </>
  )
}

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
  const when = new Date(item.trashedAt ?? item.updatedAt)
  const run = (action: KbItemAction): void => onAction(action.id, item)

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
                <StatusBadges item={item} personal={personal} />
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
            {Number.isNaN(when.getTime()) ? '' : uiDateTimeFormat(DATE, locale).format(when)}
          </div>
          <div role="gridcell" className="flex justify-end">
            {actions.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost-inset"
                    size="icon-toolbar"
                    tabIndex={tabStop ? 0 : -1}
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
                        onSelect={() => run(action)}
                      >
                        {action.label}
                      </DropdownMenuItem>
                    </React.Fragment>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {actions.map((action) => (
          <React.Fragment key={action.id}>
            {action.separatorBefore ? <ContextMenuSeparator /> : null}
            <ContextMenuItem
              variant={action.destructive ? 'destructive' : 'default'}
              onSelect={() => run(action)}
            >
              {action.label}
            </ContextMenuItem>
          </React.Fragment>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  )
}
