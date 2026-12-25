import React from 'react'
import { TriangleAlert } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DocumentArtwork, type DocumentArtworkKind } from '@/components/item-grid/DocumentArtwork'
import {
  ITEM_CARD_CLASS,
  ITEM_CARD_PICTURE_CLASS,
  ITEM_CARD_SELECTED_CLASS
} from '@/components/item-grid/item-grid-classes'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { kbFileExtension, type KbItem } from '../../../../shared/octotek/knowledge'
import { KnowledgeItemIcon } from './KnowledgeItemIcon'
import { KnowledgeItemContextMenu, KnowledgeItemMenuButton } from './KnowledgeItemMenus'
import { KnowledgeStatusBadges } from './KnowledgeStatusBadges'
import { kbItemActions, type KbItemActionHandler } from './knowledge-item-actions'
import { kbItemDate, kbKindLabel, kbKindLine, kbReadFailureText } from './knowledge-labels'
import { KNOWLEDGE_ROW_ATTRIBUTE } from './use-knowledge-item-focus'

export type KnowledgeItemCardProps = {
  item: KbItem
  personal: boolean
  trashed: boolean
  highlighted: boolean
  tabStop: boolean
  onAction: KbItemActionHandler
}

function artworkKind(name: string): DocumentArtworkKind {
  switch (kbFileExtension(name)) {
    case 'pdf':
      return 'pdf'
    case 'docx':
      return 'word'
    case 'pptx':
      return 'slides'
    case 'xlsx':
    case 'csv':
      return 'sheet'
    case 'html':
    case 'htm':
      return 'web'
    case null:
      return 'file'
    default:
      return 'text'
  }
}

/** What a card does is what a list row does: folders open on click, files download on double-click or Enter. */
function CardShell({
  item,
  personal,
  trashed,
  highlighted,
  tabStop,
  onAction,
  className,
  children
}: KnowledgeItemCardProps & {
  className?: string
  children: (menu: React.ReactNode) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const actions = kbItemActions(item, { personal, trashed }, t)
  const primary = trashed ? null : item.kind === 'file' ? 'download' : 'open'
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={actions.length === 0}>
        <div
          role="row"
          {...{ [KNOWLEDGE_ROW_ATTRIBUTE]: item.id }}
          tabIndex={tabStop ? 0 : -1}
          aria-selected={highlighted || undefined}
          className={cn(
            ITEM_CARD_CLASS,
            primary === 'open' ? 'cursor-pointer' : 'cursor-default',
            highlighted && ITEM_CARD_SELECTED_CLASS,
            className
          )}
          onClick={primary === 'open' ? () => onAction('open', item) : undefined}
          onDoubleClick={primary === 'download' ? () => onAction('download', item) : undefined}
          onKeyDown={(event) => {
            if (event.target === event.currentTarget && event.key === 'Enter' && primary) {
              event.preventDefault()
              onAction(primary, item)
            }
          }}
        >
          {children(
            <KnowledgeItemMenuButton
              item={item}
              actions={actions}
              tabStop={tabStop}
              className="shrink-0"
              onAction={onAction}
            />
          )}
        </div>
      </ContextMenuTrigger>
      <KnowledgeItemContextMenu item={item} actions={actions} onAction={onAction} />
    </ContextMenu>
  )
}

export function KnowledgeFolderCard(props: KnowledgeItemCardProps): React.JSX.Element {
  const { item, personal } = props
  const t = useTranslate()
  const locale = useIntlLocale()
  const badged =
    !personal && (item.access === 'shared' || (item.access === 'restricted' && !item.open))
  return (
    <CardShell {...props} className="[contain-intrinsic-size:auto_4rem]">
      {(menu) => (
        <div role="gridcell" className="flex h-17 min-w-0 items-center gap-3 ps-3 pe-1.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
            <KnowledgeItemIcon item={item} className="size-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium" title={item.name}>
              {item.name}
            </p>
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span className="truncate">
                {badged ? kbKindLabel(item, t, personal) : kbItemDate(item, locale)}
              </span>
              <KnowledgeStatusBadges item={item} personal={personal} />
            </div>
          </div>
          {menu}
        </div>
      )}
    </CardShell>
  )
}

export function KnowledgeFileCard(props: KnowledgeItemCardProps): React.JSX.Element {
  const { item, personal } = props
  const t = useTranslate()
  const locale = useIntlLocale()
  const failed = item.file?.status === 'failed'
  const failure = failed ? kbReadFailureText(item.file?.errorCode, t) : null
  return (
    <CardShell {...props}>
      {(menu) => (
        <div role="gridcell" className="flex min-w-0 flex-col">
          <div className={ITEM_CARD_PICTURE_CLASS}>
            <DocumentArtwork
              kind={artworkKind(item.name)}
              seed={item.id}
              className={cn(failed && 'opacity-40')}
            />
            <span className="absolute right-2 bottom-2 flex gap-1 [&>*]:bg-card">
              <KnowledgeStatusBadges item={item} personal={personal} />
            </span>
          </div>
          <div className="flex min-w-0 items-start gap-1 py-2.5 ps-3 pe-1.5">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="truncate text-sm font-medium" title={item.name}>
                {item.name}
              </p>
              {failure ? (
                <p
                  className="line-clamp-2 text-xs text-destructive"
                  title={t('octotek.knowledge.couldNotRead', 'Could not read: {{reason}}', {
                    reason: failure
                  })}
                >
                  <TriangleAlert className="me-1 inline size-3 align-[-0.125em]" aria-hidden />
                  {failure}
                </p>
              ) : (
                <>
                  <p className="truncate text-xs text-muted-foreground">
                    {kbKindLine(item, t, personal)}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {kbItemDate(item, locale)}
                  </p>
                </>
              )}
            </div>
            {menu}
          </div>
        </div>
      )}
    </CardShell>
  )
}
