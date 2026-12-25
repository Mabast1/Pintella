import { LayoutGrid, List } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { ItemLayout } from './use-item-layout'

export function ItemLayoutSwitch({
  layout,
  onChange
}: {
  layout: ItemLayout
  onChange: (layout: ItemLayout) => void
}): React.JSX.Element {
  const t = useTranslate()
  const options = [
    { value: 'grid', label: t('octotek.itemLayout.grid', 'Grid view'), Icon: LayoutGrid },
    { value: 'list', label: t('octotek.itemLayout.list', 'List view'), Icon: List }
  ] as const
  return (
    <ToggleGroup
      type="single"
      variant="segmented-pill"
      size="xs"
      value={layout}
      aria-label={t('octotek.itemLayout.label', 'Layout')}
      onValueChange={(value) => {
        if (value === 'grid' || value === 'list') {
          onChange(value)
        }
      }}
    >
      {options.map(({ value, label, Icon }) => (
        <Tooltip key={value}>
          {/* A span, so the tooltip's own data-state never replaces the pressed one. */}
          <TooltipTrigger asChild>
            <span className="flex">
              <ToggleGroupItem value={value} aria-label={label} className="h-6 px-1.5">
                <Icon className="size-3.5" />
              </ToggleGroupItem>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {label}
          </TooltipContent>
        </Tooltip>
      ))}
    </ToggleGroup>
  )
}
