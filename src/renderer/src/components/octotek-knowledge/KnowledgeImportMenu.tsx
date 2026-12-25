import React from 'react'
import { CloudDownload, FileArchive, FolderSync, FolderUp, History, RefreshCw } from 'lucide-react'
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
  onWatchFolder,
  onDrive,
  onWatched,
  onRecent
}: {
  /** True where the person cannot add files: no folder is open, or they can only view it. */
  disabled: boolean
  onChoose: (kind: KbImportSourceKind) => void
  /** Pick a folder on this computer to keep up to date. */
  onWatchFolder: () => void
  onDrive: () => void
  onWatched: () => void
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
        <DropdownMenuItem disabled={disabled} onSelect={onWatchFolder}>
          <FolderSync />
          {t('octotek.knowledge.watch.menuFolder', 'Keep a folder up to date')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onDrive}>
          <CloudDownload />
          {t('octotek.knowledge.watch.menuDrive', 'Google Drive')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onWatched}>
          <RefreshCw />
          {t('octotek.knowledge.watch.menuWatched', 'Folders kept up to date')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRecent}>
          <History />
          {t('octotek.knowledge.import.recent', 'Recent imports')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
