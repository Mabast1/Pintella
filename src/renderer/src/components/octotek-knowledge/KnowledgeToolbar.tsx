import React, { useRef } from 'react'
import { ChevronRight, Search, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ItemLayoutSwitch } from '@/components/item-grid/ItemLayoutSwitch'
import type { ItemLayout } from '@/components/item-grid/use-item-layout'
import { RailPageSearch } from '@/components/rail-page/RailPageSearch'
import { RailPageToolbar } from '@/components/rail-page/RailPageToolbar'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { KB_QUERY_MAX_LENGTH } from '../../../../shared/octotek/knowledge-bridge'
import type { KbCrumb } from './knowledge-client'

const CRUMB_CLASS =
  'max-w-48 truncate rounded-sm px-1 py-0.5 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'

/** The path to the open folder on the left; Trash and search on the right. */
export function KnowledgeToolbar({
  rootName,
  trail,
  place,
  layout,
  onLayout,
  query,
  onQuery,
  onNavigate,
  onToggleTrash
}: {
  rootName: string
  trail: readonly KbCrumb[]
  place: 'browse' | 'trash' | 'search'
  layout: ItemLayout
  onLayout: (layout: ItemLayout) => void
  query: string
  onQuery: (text: string) => void
  /** Goes to a step of the path; -1 is the top level. */
  onNavigate: (index: number) => void
  onToggleTrash: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const tail =
    place === 'trash'
      ? [{ key: 'place:trash', name: t('octotek.knowledge.trash', 'Trash') }]
      : place === 'search'
        ? [
            {
              key: 'place:search',
              name: t('octotek.knowledge.search.resultsLabel', 'Search results')
            }
          ]
        : trail.map((crumb) => ({ key: `folder:${crumb.id}`, name: crumb.name }))
  const steps = [{ key: 'root', name: rootName }, ...tail]
  return (
    <RailPageToolbar
      start={
        <nav
          aria-label={t('octotek.knowledge.path', 'Path')}
          className="-ml-1 flex min-w-0 items-center"
        >
          <ol className="flex min-w-0 items-center gap-0.5">
            {steps.map(({ key, name }, index) => {
              const last = index === steps.length - 1
              return (
                <li key={key} className="flex min-w-0 items-center gap-0.5">
                  {index > 0 ? (
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  ) : null}
                  {last ? (
                    <span aria-current="page" className={cn(CRUMB_CLASS, 'font-medium')}>
                      {name}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={cn(CRUMB_CLASS, 'text-muted-foreground hover:text-foreground')}
                      onClick={() => onNavigate(index - 1)}
                    >
                      {name}
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
        </nav>
      }
      end={
        <>
          {/* Search results are passages of text, which only read well as a list. */}
          {place === 'search' ? null : <ItemLayoutSwitch layout={layout} onChange={onLayout} />}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant={place === 'trash' ? 'secondary' : 'ghost'}
                size="icon-toolbar"
                aria-pressed={place === 'trash'}
                aria-label={t('octotek.knowledge.trash', 'Trash')}
                onClick={onToggleTrash}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {t('octotek.knowledge.trash', 'Trash')}
            </TooltipContent>
          </Tooltip>
          <RailPageSearch inputRef={inputRef} hasValue={query !== ''}>
            <div className="relative w-full">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={inputRef}
                type="search"
                value={query}
                maxLength={KB_QUERY_MAX_LENGTH}
                data-escape-clears-value="true"
                onChange={(event) => onQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && query !== '') {
                    event.preventDefault()
                    event.stopPropagation()
                    onQuery('')
                  }
                }}
                placeholder={t('octotek.knowledge.search.short', 'Search')}
                aria-label={t('octotek.knowledge.search.placeholder', 'Search in {{place}}', {
                  place: rootName
                })}
                density="compact"
                inset="leadingIcon"
                adornment="trailing"
              />
            </div>
          </RailPageSearch>
        </>
      }
    />
  )
}
