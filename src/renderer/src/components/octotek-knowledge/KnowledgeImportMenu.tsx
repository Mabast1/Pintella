import React from 'react'
import { FileArchive, FolderUp, History } from 'lucide-react'
import { RailPageSecondaryButton } from '@/components/rail-page/RailPageHeader'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { KbImportSourceKind } from '../../../../shared/octotek/knowledge-imports'

/** Next to Upload: bring in a whole folder or ZIP file, or look at earlier imports. */
export function KnowledgeImportMenu({
  disabled,
  onChoose,
  onRecent
}: {
  /** True where the person cannot add files: no folder is open, or they can only view it. */
  disabled: boolean
  onChoose: (kind: KbImportSourceKind) => void
  onRecent: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <RailPageSecondaryButton
          icon={<FolderUp className="size-3.5" />}
          label={t('octotek.knowledge.import.action', 'Import')}
          aria-label={t('octotek.knowledge.import.action', 'Import')}
          data-knowledge-import=""
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={disabled} onSelect={() => onChoose('folder')}>
          <FolderUp />
          {t('octotek.knowledge.import.folder', 'Import folder')}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled} onSelect={() => onChoose('zip')}>
          <FileArchive />
          {t('octotek.knowledge.import.zip', 'Import ZIP')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onRecent}>
          <History />
          {t('octotek.knowledge.import.recent', 'Recent imports')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
