import { cn } from '@/lib/class-names'
import { ITEM_GRID_CLASS } from './item-grid-classes'

const CARDS = ['w-32', 'w-40', 'w-28', 'w-36', 'w-24', 'w-44', 'w-34', 'w-30'] as const
const PULSE = 'animate-pulse rounded bg-muted/60 motion-reduce:animate-none'

export function ItemGridSkeleton(): React.JSX.Element {
  return (
    <div className={cn(ITEM_GRID_CLASS, 'min-h-0 flex-1 content-start overflow-hidden')}>
      {CARDS.map((width) => (
        <div key={width} className="overflow-hidden rounded-xl border border-border/50">
          <div className={cn(PULSE, 'aspect-16/10 rounded-none')} />
          <div className="space-y-2 p-3">
            <div className={cn(PULSE, 'h-3.5', width)} />
            <div className={cn(PULSE, 'h-3 w-24')} />
          </div>
        </div>
      ))}
    </div>
  )
}
