import React, { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { LIST_TABLE_HEADER_CLASS } from '@/lib/list-interaction/list-table-layout'
import type { KbItem } from '../../../../shared/octotek/knowledge'
import {
  KNOWLEDGE_GRID_CLASS,
  KNOWLEDGE_HIDE_NARROW,
  KNOWLEDGE_ROW_ATTRIBUTE,
  KnowledgeItemRow
} from './KnowledgeItemRow'
import type { KbItemActionHandler } from './knowledge-item-actions'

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
  const gridRef = useRef<HTMLDivElement>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const ordered = [...shared, ...items]
  const tabStopId =
    (focusedId && ordered.some((item) => item.id === focusedId) ? focusedId : null) ??
    highlightId ??
    ordered[0]?.id ??
    null

  useEffect(() => {
    if (!highlightId) {
      return
    }
    const row = gridRef.current?.querySelector<HTMLElement>(
      `[${KNOWLEDGE_ROW_ATTRIBUTE}="${CSS.escape(highlightId)}"]`
    )
    row?.scrollIntoView({ block: 'nearest' })
    row?.focus({ preventScroll: true })
  }, [highlightId])

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target
    if (!(target instanceof HTMLElement) || !target.hasAttribute(KNOWLEDGE_ROW_ATTRIBUTE)) {
      return
    }
    const rows = Array.from(
      gridRef.current?.querySelectorAll<HTMLElement>(`[${KNOWLEDGE_ROW_ATTRIBUTE}]`) ?? []
    )
    const index = rows.indexOf(target)
    const next =
      event.key === 'ArrowDown'
        ? Math.min(index + 1, rows.length - 1)
        : event.key === 'ArrowUp'
          ? Math.max(index - 1, 0)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? rows.length - 1
              : null
    if (next === null || index === -1) {
      return
    }
    event.preventDefault()
    rows[next]?.focus()
  }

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
      ref={gridRef}
      role="grid"
      aria-label={label}
      aria-rowcount={ordered.length}
      className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto"
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        const id =
          event.target instanceof HTMLElement
            ? event.target.getAttribute(KNOWLEDGE_ROW_ATTRIBUTE)
            : null
        if (id) {
          setFocusedId(id)
        }
      }}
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
