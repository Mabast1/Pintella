import React, { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { kbServerError } from '../../../../shared/octotek/knowledge'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import type {
  KbImportJob,
  KbImportPreview,
  KbImportSource
} from '../../../../shared/octotek/knowledge-imports'
import { KnowledgePlanFacts } from './KnowledgePlanFacts'
import { kb, type KbCrumb } from './knowledge-client'
import { kbErrorText } from './knowledge-labels'
import { kbCount } from './knowledge-import-numbers'

/** What importing a folder or ZIP file would do, shown before anything is uploaded. */
export function KnowledgeImportDialog({
  scope,
  source,
  target,
  orgName,
  personal,
  onStarted,
  onClose
}: {
  scope: KbScope
  source: KbImportSource
  target: KbCrumb
  orgName: string
  personal: boolean
  onStarted: (job: KbImportJob) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [preview, setPreview] = useState<KbImportPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    let stale = false
    void kb()
      .importPlan(scope, target.id, { path: source.path, kind: source.kind })
      .catch(kbServerError)
      .then((answer) => {
        if (stale) {
          return
        }
        if (answer.ok) {
          setPreview(answer.value)
        } else {
          setError(answer.error)
        }
      })
    return () => {
      stale = true
    }
  }, [scope, source.kind, source.path, target.id])

  const start = async (): Promise<void> => {
    if (!preview) {
      return
    }
    setStarting(true)
    setError(null)
    const started = await kb().importStart(scope, preview.planId).catch(kbServerError)
    setStarting(false)
    if (started.ok) {
      onStarted(started.value)
    } else {
      setError(started.error)
    }
  }

  // The disabled button gets its reason in words.
  const nothingToDo =
    !preview || preview.filesToUpload > 0
      ? null
      : !preview.skipped.every((group) => group.reason === 'duplicate')
        ? t(
            'octotek.knowledge.import.nothingToImport',
            'No file here can be imported. The reasons are listed above.'
          )
        : source.kind === 'zip'
          ? t(
              'octotek.knowledge.import.allThereZip',
              'Everything in this ZIP file is already here.'
            )
          : t('octotek.knowledge.import.allThere', 'Everything in this folder is already here.')

  return (
    <Dialog open onOpenChange={(open) => !open && !starting && onClose()}>
      <DialogContent size="form" scrollable busy={starting}>
        <DialogHeader>
          <DialogTitle>
            {t('octotek.knowledge.import.title', 'Import "{{name}}"', { name: source.name })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'octotek.knowledge.import.body',
              'Into "{{folder}}". Nothing is uploaded until you start.',
              { folder: target.name }
            )}
          </DialogDescription>
        </DialogHeader>
        {preview ? (
          <div className="grid min-w-0 gap-4">
            <KnowledgePlanFacts
              preview={preview}
              folderName={target.name}
              orgName={orgName}
              personal={personal}
            />
            {preview.filesToReplace > 0 ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  'octotek.knowledge.import.replaces',
                  'Files that could not be read last time are uploaded again: {{files}}',
                  { files: kbCount(preview.filesToReplace) }
                )}
              </p>
            ) : null}
            {nothingToDo ? (
              <p className="text-[13px] font-medium" role="status">
                {nothingToDo}
              </p>
            ) : null}
            {preview.parts > 1 ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  'octotek.knowledge.import.parts',
                  'This is a large import. It is sent in {{count}} parts and shown as one.',
                  { count: preview.parts }
                )}
              </p>
            ) : null}
          </div>
        ) : error ? null : (
          <div
            className="flex h-28 flex-col items-center justify-center gap-2 text-[13px] text-muted-foreground"
            role="status"
          >
            <LoadingSpinner className="size-4" />
            {source.kind === 'zip'
              ? t('octotek.knowledge.import.readingZip', 'Reading the ZIP file')
              : t('octotek.knowledge.import.readingFolder', 'Reading the folder')}
          </div>
        )}
        {error ? <DialogError>{kbErrorText(error, t)}</DialogError> : null}
        <DialogFooter>
          <DialogCancel />
          <Button
            type="button"
            size="sm"
            disabled={!preview || starting || preview.filesToUpload === 0}
            onClick={() => void start()}
          >
            {t('octotek.knowledge.import.start', 'Start import')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
