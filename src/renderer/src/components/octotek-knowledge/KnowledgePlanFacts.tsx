import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { KbImportPreview } from '../../../../shared/octotek/knowledge-imports'
import { formatFileSize } from '../../../../shared/text/format-bytes'
import { KnowledgeAudienceList } from './KnowledgeAudienceList'
import { kbImportReasonText } from './knowledge-import-labels'
import { kbCount } from './knowledge-import-numbers'

const FOLDERS_SHOWN = 5

function Fact({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="min-w-0 rounded-md border border-border px-3 py-2">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-medium tabular-nums">{value}</dd>
    </div>
  )
}

/** What would be uploaded, what is left out and why, and who will see it. */
export function KnowledgePlanFacts({
  preview,
  folderName,
  orgName,
  personal
}: {
  preview: KbImportPreview
  /** The folder in Knowledge the files go into. */
  folderName: string
  orgName: string
  personal: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const shownFolders = Math.min(preview.folderExamples.length, FOLDERS_SHOWN)
  return (
    <>
      <dl className="grid grid-cols-3 gap-2">
        <Fact
          label={t('octotek.knowledge.import.filesToUpload', 'Files to upload')}
          value={`${kbCount(preview.filesToUpload)} · ${formatFileSize(preview.bytesToUpload)}`}
        />
        <Fact
          label={t('octotek.knowledge.import.foldersToCreate', 'Folders to create')}
          value={kbCount(preview.foldersToCreate)}
        />
        <Fact
          label={t('octotek.knowledge.import.filesSkipped', 'Files skipped')}
          value={kbCount(preview.filesSkipped)}
        />
      </dl>
      {preview.folderExamples.length > 0 ? (
        <div className="min-w-0">
          <h3 className="text-xs font-semibold">
            {t('octotek.knowledge.import.foldersToCreate', 'Folders to create')}
          </h3>
          <ul className="mt-1 text-[13px] text-muted-foreground">
            {preview.folderExamples.slice(0, FOLDERS_SHOWN).map((folder) => (
              <li key={folder} className="truncate" title={folder}>
                {folder}
              </li>
            ))}
          </ul>
          {preview.foldersToCreate > shownFolders ? (
            <p className="text-xs text-muted-foreground">
              {t('octotek.knowledge.import.moreOf', 'and {{more}} more', {
                more: kbCount(preview.foldersToCreate - shownFolders)
              })}
            </p>
          ) : null}
        </div>
      ) : null}
      {preview.skipped.length > 0 ? (
        <div className="min-w-0">
          <h3 className="text-xs font-semibold">
            {t('octotek.knowledge.import.skippedWhy', 'Skipped, and why')}
          </h3>
          <ul className="mt-1 space-y-1.5 text-[13px]">
            {preview.skipped.map((group) => (
              <li key={group.reason} className="min-w-0">
                <div className="flex gap-2">
                  <span className="min-w-0 flex-1">{kbImportReasonText(group.reason, t)}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {kbCount(group.count)}
                  </span>
                </div>
                <p
                  className="truncate text-xs text-muted-foreground"
                  title={group.examples.join('\n')}
                >
                  {group.examples.slice(0, 3).join(', ')}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {personal ? (
        <p className="text-[13px] text-muted-foreground">
          {t('octotek.knowledge.import.onlyYou', 'Only you will see these files.')}
        </p>
      ) : preview.audience ? (
        <KnowledgeAudienceList
          title={t('octotek.knowledge.import.audience', 'Who will see these files')}
          entries={preview.audience}
          orgName={orgName}
        />
      ) : (
        <p className="text-[13px] text-muted-foreground">
          {t(
            'octotek.knowledge.import.audienceOfFolder',
            'Everyone who can open "{{folder}}" will see these files.',
            { folder: folderName }
          )}
        </p>
      )}
    </>
  )
}
