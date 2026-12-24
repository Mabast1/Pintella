import type React from 'react'
import { Blocks, BookOpen, CalendarClock, Files, LibraryBig, List, Smartphone } from 'lucide-react'
import type { AppRailDestinationId } from './app-rail-destinations'

/** The icon each rail destination shows, in the rail and in its menus. */
export function destinationIcon(
  id: AppRailDestinationId,
  size: number,
  strokeWidth?: number,
  className?: string
): React.ReactNode {
  const props = { size, strokeWidth, className, 'aria-hidden': true }
  switch (id) {
    case 'tasks':
      return <List {...props} />
    case 'automations':
      return <CalendarClock {...props} />
    case 'artifacts':
      return <Files {...props} />
    case 'knowledge':
      return <LibraryBig {...props} />
    case 'skills':
      return <BookOpen {...props} />
    case 'plugins':
      return <Blocks {...props} />
    case 'mobile':
      return <Smartphone {...props} />
  }
}
