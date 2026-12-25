import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { LIST_TABLE_HEADER_CLASS } from '@/lib/list-interaction/list-table-layout'
import type { KbItem } from '../../../../shared/octotek/knowledge'
import { KNOWLEDGE_GRID_CLASS, KNOWLEDGE_HIDE_NARROW, KnowledgeItemRow } from './KnowledgeItemRow'
import type { KbItemActionHandler } from './knowledge-item-actions'
import { useKnowledgeItemFocus } from './use-knowledge-item-focus'

function SectionLabel({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div
      role="row"
      className="px-(--rail-page-gutter) pt-4 pb-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground"
    >
      <span role="gridcell">{children}</span>
    </div>
  )
}

const NONE: KbItem[] = []

/** Folders and files as one keyboard list: arrows move, Enter opens or downloads, the menu key opens actions. */
export function KnowledgeItemList({
  label,
  items,
  shared = NONE,
  personal,
  trashed,
  highlightId,
  onAction
}: {
  label: string
  items: readonly KbItem[]
  shared?: readonly KbItem[]
  personal: boolean
  trashed: boolean
  highlightId: string | null
  onAction: KbItemActionHandler
}): React.JSX.Element {
  const t = useTranslate()
  const count = shared.length + items.length
  const { tabStopId, gridProps } = useKnowledgeItemFocus(shared, items, highlightId)

  const row = (item: KbItem, last: boolean): React.JSX.Element => (
    <KnowledgeItemRow
      key={item.id}
      item={item}
      personal={personal}
      trashed={trashed}
      highlighted={item.id === highlightId}
      tabStop={item.id === tabStopId}
      last={last}
      onAction={onAction}
    />
  )

  return (
    <div
      {...gridProps}
      role="grid"
      aria-label={label}
      aria-rowcount={count}
      className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto"
    >
      <div role="row" className={cn(KNOWLEDGE_GRID_CLASS, LIST_TABLE_HEADER_CLASS)}>
        <span role="columnheader">{t('octotek.knowledge.column.name', 'Name')}</span>
        <span role="columnheader" className={KNOWLEDGE_HIDE_NARROW}>
          {t('octotek.knowledge.column.type', 'Type')}
        </span>
        <span role="columnheader" className={KNOWLEDGE_HIDE_NARROW}>
          {trashed
            ? t('octotek.knowledge.column.trashed', 'Trashed')
            : t('octotek.knowledge.column.updated', 'Updated')}
        </span>
        <span role="columnheader">
          <span className="sr-only">{t('octotek.knowledge.column.actions', 'Actions')}</span>
        </span>
      </div>
      {shared.length > 0 ? (
        <>
          <SectionLabel>{t('octotek.knowledge.sharedWithMe', 'Shared with me')}</SectionLabel>
          {shared.map((item, index) => row(item, index === shared.length - 1))}
          {items.length > 0 ? (
            <SectionLabel>{t('octotek.knowledge.allFolders', 'Folders')}</SectionLabel>
          ) : null}
        </>
      ) : null}
      {items.map((item, index) => row(item, index === items.length - 1))}
    </div>
  )
}
