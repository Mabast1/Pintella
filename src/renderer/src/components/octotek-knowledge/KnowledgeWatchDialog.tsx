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
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { kbServerError } from '../../../../shared/octotek/knowledge'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import type { KbImportPreview } from '../../../../shared/octotek/knowledge-imports'
import type {
  KbWatchedFolder,
  KbWatchPreview,
  KbWatchSource
} from '../../../../shared/octotek/knowledge-watch'
import { KnowledgePlanFacts } from './KnowledgePlanFacts'
import { kb, type KbCrumb } from './knowledge-client'
import { kbCount } from './knowledge-import-numbers'
import { kbErrorText } from './knowledge-labels'

/** A file that is there already is updated from now on, so it is not one that is left out. */
export function splitMatched(preview: KbImportPreview): {
  preview: KbImportPreview
  matched: number
} {
  const matched = preview.skipped.find((group) => group.reason === 'duplicate')?.count ?? 0
  return {
    matched,
    preview: {
      ...preview,
      filesSkipped: preview.filesSkipped - matched,
      skipped: preview.skipped.filter((group) => group.reason !== 'duplicate')
    }
  }
}

function notes(shown: KbWatchPreview, matched: number, isDrive: boolean, t: Translate): string[] {
  return [
    matched > 0
      ? t(
          'octotek.knowledge.watch.matched',
          'Files already there under the same name are updated from now on: {{files}}',
          { files: kbCount(matched) }
        )
      : null,
    shown.linkFiles > 0
      ? t(
          'octotek.knowledge.watch.linkFiles',
          'Google Docs, Sheets and Slides are only links on a computer and are left out: {{files}}. To include them, pull the folder from Google Drive instead.',
          { files: kbCount(shown.linkFiles) }
        )
      : null,
    shown.onlineOnly > 0
      ? t(
          'octotek.knowledge.watch.onlineOnly',
          'Files that are online only are downloaded to this computer to be read: {{files}}',
          { files: kbCount(shown.onlineOnly) }
        )
      : null,
    isDrive
      ? t(
          'octotek.knowledge.watch.howDrive',
          'New, changed and deleted files are carried over about every 30 minutes while this computer is on. Google Docs, Sheets and Slides arrive as Word, Excel and PowerPoint files. If you stop, the pulled files leave Knowledge.'
        )
      : t(
          'octotek.knowledge.watch.howFolder',
          'New, changed and deleted files are carried over about every 5 minutes while this computer is on. Nothing in the folder is ever changed.'
        )
  ].filter((note) => note !== null)
}

/** What keeping a folder up to date would bring in, shown before anything is uploaded. */
export function KnowledgeWatchDialog({
  scope,
  source,
  name,
  target,
  orgName,
  personal,
  onAdded,
  onClose
}: {
  scope: KbScope
  source: KbWatchSource
  name: string
  target: KbCrumb
  orgName: string
  personal: boolean
  onAdded: (folder: KbWatchedFolder) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [shown, setShown] = useState<KbWatchPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    let stale = false
    void kb()
      .watchPreview(scope, target.id, source)
      .catch(kbServerError)
      .then((answer) => {
        if (stale) {
          return
        }
        if (answer.ok) {
          setShown(answer.value)
        } else {
          setError(answer.error)
        }
      })
    return () => {
      stale = true
    }
  }, [scope, source, target.id])

  const add = async (): Promise<void> => {
    setAdding(true)
    setError(null)
    const added = await kb().watchAdd(scope, target.id, source).catch(kbServerError)
    setAdding(false)
    if (added.ok) {
      onAdded(added.value)
    } else {
      setError(added.error)
    }
  }

  const isDrive = source.kind === 'drive'
  const split = shown ? splitMatched(shown.preview) : null
  return (
    <Dialog open onOpenChange={(open) => !open && !adding && onClose()}>
      <DialogContent size="form" scrollable busy={adding}>
        <DialogHeader>
          <DialogTitle>
            {t('octotek.knowledge.watch.title', 'Keep "{{name}}" up to date', { name })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'octotek.knowledge.watch.body',
              'Its files are copied into "{{folder}}". Nothing is uploaded until you start.',
              { folder: target.name }
            )}
          </DialogDescription>
        </DialogHeader>
        {shown && split ? (
          <div className="grid min-w-0 gap-4">
            <KnowledgePlanFacts
              preview={split.preview}
              folderName={target.name}
              orgName={orgName}
              personal={personal}
            />
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              {notes(shown, split.matched, isDrive, t).map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        ) : error ? null : (
          <div
            className="flex h-28 flex-col items-center justify-center gap-2 text-[13px] text-muted-foreground"
            role="status"
          >
            <LoadingSpinner className="size-4" />
            {isDrive
              ? t(
                  'octotek.knowledge.watch.readingDrive',
                  'Looking through the folder in Google Drive'
                )
              : t('octotek.knowledge.import.readingFolder', 'Reading the folder')}
          </div>
        )}
        {error ? <DialogError>{kbErrorText(error, t)}</DialogError> : null}
        <DialogFooter>
          <DialogCancel />
          <Button type="button" size="sm" disabled={!shown || adding} onClick={() => void add()}>
            {t('octotek.knowledge.watch.start', 'Keep up to date')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
