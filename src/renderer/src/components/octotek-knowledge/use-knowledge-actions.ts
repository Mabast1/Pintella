// OctoTEK: what happens when a person picks an action on a row.
import { useCallback } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { KbItem } from '../../../../shared/octotek/knowledge'
import type {
  KbLocalFile,
  KbScope,
  KbUploadTarget
} from '../../../../shared/octotek/knowledge-bridge'
import { kb } from './knowledge-client'
import type { KbItemActionHandler, KbItemActionId } from './knowledge-item-actions'
import { kbErrorText } from './knowledge-labels'
import { openKnowledgePreview } from './preview/knowledge-preview-state'

/** A question or form that an action opens before it runs. */
export type KbDialog =
  | { kind: Extract<KbItemActionId, 'rename' | 'move' | 'share' | 'deleteForever'>; item: KbItem }
  | { kind: 'newFolder' }

export function useKnowledgeActions(options: {
  scope: KbScope
  openFolder: (item: KbItem) => void
  openDialog: (dialog: KbDialog) => void
  addUploads: (files: readonly KbLocalFile[], target: KbUploadTarget) => void
  changed: () => void
}): { onAction: KbItemActionHandler; download: (itemId: string, name: string) => void } {
  const t = useTranslate()
  const { scope, openFolder, openDialog, addUploads, changed } = options

  const download = useCallback(
    (itemId: string, name: string) => {
      void kb()
        .download(scope, itemId, name)
        .then((saved) => {
          if (saved.ok) {
            toast.success(
              t('octotek.knowledge.toast.downloaded', 'Downloaded "{{name}}"', { name })
            )
          } else if (saved.error !== 'canceled') {
            toast.error(kbErrorText(saved.error, t))
          }
        })
    },
    [scope, t]
  )

  const onAction = useCallback<KbItemActionHandler>(
    (action, item) => {
      switch (action) {
        case 'open':
          openFolder(item)
          return
        case 'preview':
          openKnowledgePreview({
            scope,
            orgId: item.orgId,
            itemId: item.id,
            title: item.name,
            inFolder: true
          })
          return
        case 'download':
          download(item.id, item.name)
          return
        case 'uploadVersion':
          void kb()
            .chooseFiles(true)
            .then((files) => {
              if (files.length > 0) {
                addUploads(files.slice(0, 1), { itemId: item.id })
              }
            })
          return
        case 'trash':
        case 'restore':
          void (
            action === 'trash' ? kb().trash(scope, item.id) : kb().restore(scope, item.id)
          ).then((result) => {
            if (!result.ok) {
              toast.error(kbErrorText(result.error, t))
              return
            }
            toast.success(
              action === 'trash'
                ? t('octotek.knowledge.toast.trashed', 'Moved "{{name}}" to the trash', {
                    name: item.name
                  })
                : t('octotek.knowledge.toast.restored', 'Restored "{{name}}"', {
                    name: item.name
                  })
            )
            changed()
          })
          return
        case 'rename':
        case 'move':
        case 'share':
        case 'deleteForever':
          openDialog({ kind: action, item })
      }
    },
    [addUploads, changed, download, openDialog, openFolder, scope, t]
  )
  return { onAction, download }
}
