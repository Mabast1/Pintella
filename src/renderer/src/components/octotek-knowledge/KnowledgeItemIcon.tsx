import {
  Building2,
  File,
  FileSpreadsheet,
  FileText,
  Folder,
  Globe,
  Presentation
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { kbFileExtension, type KbItem } from '../../../../shared/octotek/knowledge'

export function KnowledgeItemIcon({
  item,
  className
}: {
  item: Pick<KbItem, 'kind' | 'name'>
  className?: string
}): React.JSX.Element {
  const props = {
    'aria-hidden': true,
    className: cn('size-4 shrink-0 text-muted-foreground', className)
  }
  if (item.kind === 'department') {
    return <Building2 {...props} />
  }
  if (item.kind === 'folder') {
    return <Folder {...props} />
  }
  switch (kbFileExtension(item.name)) {
    case 'pdf':
    case 'docx':
    case 'md':
    case 'markdown':
    case 'txt':
      return <FileText {...props} />
    case 'xlsx':
    case 'csv':
      return <FileSpreadsheet {...props} />
    case 'pptx':
      return <Presentation {...props} />
    case 'html':
    case 'htm':
      return <Globe {...props} />
    case null:
    default:
      return <File {...props} />
  }
}
