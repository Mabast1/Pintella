import { ArrowUpDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { RAIL_PAGE_HIDE_NARROW } from '@/components/rail-page/RailPageHeader'
import { useTranslate } from '@/i18n/use-translate'
import type { ArtifactListSort, ArtifactListSortField } from './artifact-list-view'
import { ARTIFACT_LIST_COLUMNS } from './ArtifactListTableHeader'

/** Where a field starts when first picked: newest and largest first, names from A. */
const FIRST_DIRECTION: Record<ArtifactListSortField, ArtifactListSort['direction']> = {
  name: 'asc',
  type: 'asc',
  size: 'desc',
  updated: 'desc',
  expires: 'asc'
}

/** The grid has no column headers to sort by, so sorting is a menu there. */
export function ArtifactSortMenu({
  sort,
  onSort
}: {
  sort: ArtifactListSort
  onSort: (sort: ArtifactListSort) => void
}): React.JSX.Element {
  const t = useTranslate()
  const current = ARTIFACT_LIST_COLUMNS.find((column) => column.field === sort.field)
  const label = t('auto.components.artifacts.ArtifactSortMenu.sort', 'Sort')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost-muted" size="toolbar" aria-label={label}>
          <ArrowUpDown className="size-3.5" />
          <span className={RAIL_PAGE_HIDE_NARROW}>
            {current ? t(current.key, current.fallback) : label}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuRadioGroup
          value={sort.field}
          onValueChange={(value) => {
            const column = ARTIFACT_LIST_COLUMNS.find(({ field }) => field === value)
            if (column) {
              onSort({ field: column.field, direction: FIRST_DIRECTION[column.field] })
            }
          }}
        >
          {ARTIFACT_LIST_COLUMNS.map((column) => (
            <DropdownMenuRadioItem key={column.field} value={column.field}>
              {t(column.key, column.fallback)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={sort.direction}
          onValueChange={(value) => {
            if (value === 'asc' || value === 'desc') {
              onSort({ ...sort, direction: value })
            }
          }}
        >
          <DropdownMenuRadioItem value="asc">
            {t('auto.components.artifacts.ArtifactSortMenu.ascending', 'Ascending')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="desc">
            {t('auto.components.artifacts.ArtifactSortMenu.descending', 'Descending')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
