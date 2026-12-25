import React from 'react'
import {
  ITEM_GRID_CLASS,
  ITEM_GRID_SECTION_LABEL_CLASS
} from '@/components/item-grid/item-grid-classes'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { KbItem } from '../../../../shared/octotek/knowledge'
import { KnowledgeFileCard, KnowledgeFolderCard } from './KnowledgeItemCard'
import type { KnowledgeItemList } from './KnowledgeItemList'
import { useKnowledgeItemFocus } from './use-knowledge-item-focus'

const NONE: KbItem[] = []

/** The same items and actions as the list, as cards: folders first, then files. */
export function KnowledgeItemGrid({
  label,
  items,
  shared = NONE,
  personal,
  trashed,
  highlightId,
  onAction
}: React.ComponentProps<typeof KnowledgeItemList>): React.JSX.Element {
  const t = useTranslate()
  const folders = items.filter((item) => item.kind !== 'file')
  const files = items.filter((item) => item.kind === 'file')
  const { tabStopId, gridProps } = useKnowledgeItemFocus(
    shared,
    // The order on screen, so Tab lands on the first card.
    [...folders, ...files],
    highlightId
  )
  const sections = [
    {
      key: 'shared',
      label: t('octotek.knowledge.sharedWithMe', 'Shared with me'),
      items: shared
    },
    { key: 'folders', label: t('octotek.knowledge.allFolders', 'Folders'), items: folders },
    { key: 'files', label: t('octotek.knowledge.files', 'Files'), items: files }
  ].filter((section) => section.items.length > 0)

  return (
    <div
      {...gridProps}
      role="grid"
      aria-label={label}
      aria-rowcount={shared.length + items.length}
      className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto pt-1 pb-2"
    >
      {sections.map((section) => (
        <div key={section.key} role="rowgroup" aria-label={section.label}>
          {sections.length > 1 ? (
            <p
              role="presentation"
              className={cn(ITEM_GRID_SECTION_LABEL_CLASS, 'px-(--rail-page-gutter) pt-3')}
            >
              {section.label}
            </p>
          ) : null}
          <div
            role="presentation"
            className={cn(ITEM_GRID_CLASS, sections.length > 1 && 'pt-2.5 pb-3')}
          >
            {section.items.map((item) => {
              const Card = item.kind === 'file' ? KnowledgeFileCard : KnowledgeFolderCard
              return (
                <Card
                  key={item.id}
                  item={item}
                  personal={personal}
                  trashed={trashed}
                  highlighted={item.id === highlightId}
                  tabStop={item.id === tabStopId}
                  onAction={onAction}
                />
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
