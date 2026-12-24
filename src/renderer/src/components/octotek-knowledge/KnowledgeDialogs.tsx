import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import { KnowledgeConfirmDialog } from './KnowledgeConfirmDialog'
import { KnowledgeMoveDialog } from './KnowledgeMoveDialog'
import { KnowledgeNameDialog } from './KnowledgeNameDialog'
import { KnowledgeShareDialog } from './KnowledgeShareDialog'
import { kb } from './knowledge-client'
import type { KbDialog } from './use-knowledge-actions'

/** The one dialog an action has open, if any. */
export function KnowledgeDialogs({
  dialog,
  scope,
  parentId,
  orgName,
  groups,
  changed,
  onClose
}: {
  dialog: KbDialog | null
  scope: KbScope
  /** Where a new folder goes; null is the top level. */
  parentId: string | null
  orgName: string
  /** Set where items can be shared with groups. */
  groups?: { canManage: boolean }
  changed: () => void
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!dialog) {
    return null
  }
  const done = async <T extends { ok: boolean }>(call: Promise<T>): Promise<T> => {
    const result = await call
    if (result.ok) {
      changed()
    }
    return result
  }
  switch (dialog.kind) {
    case 'newFolder':
      return (
        <KnowledgeNameDialog
          title={t('octotek.knowledge.newFolder', 'New folder')}
          label={t('octotek.knowledge.folderName', 'Folder name')}
          initialName=""
          submitLabel={t('octotek.knowledge.createFolder', 'Create folder')}
          onSubmit={(name) => done(kb().createFolder(scope, parentId, name))}
          onClose={onClose}
        />
      )
    case 'rename':
      return (
        <KnowledgeNameDialog
          title={t('octotek.knowledge.renameTitle', 'Rename')}
          label={t('octotek.knowledge.nameLabel', 'Name')}
          initialName={dialog.item.name}
          submitLabel={t('octotek.knowledge.action.rename', 'Rename')}
          onSubmit={(name) => done(kb().rename(scope, dialog.item.id, name))}
          onClose={onClose}
        />
      )
    case 'move':
      return (
        <KnowledgeMoveDialog
          scope={scope}
          item={dialog.item}
          orgName={orgName}
          onMoved={() => {
            toast.success(
              t('octotek.knowledge.toast.moved', 'Moved "{{name}}"', { name: dialog.item.name })
            )
            changed()
          }}
          onClose={onClose}
        />
      )
    case 'share':
      return (
        <KnowledgeShareDialog
          scope={scope}
          item={dialog.item}
          orgName={orgName}
          groups={groups}
          onChanged={changed}
          onClose={onClose}
        />
      )
    case 'deleteForever':
      return (
        <KnowledgeConfirmDialog
          destructive
          title={t('octotek.knowledge.delete.title', 'Delete "{{name}}" forever?', {
            name: dialog.item.name
          })}
          description={
            dialog.item.kind === 'file'
              ? t(
                  'octotek.knowledge.delete.fileBody',
                  'The file and all its versions are removed for everyone. This cannot be undone.'
                )
              : t(
                  'octotek.knowledge.delete.folderBody',
                  'The folder and everything in it are removed for everyone. This cannot be undone.'
                )
          }
          confirmLabel={t('octotek.knowledge.action.deleteForever', 'Delete forever')}
          onConfirm={() => done(kb().remove(scope, dialog.item.id))}
          onClose={onClose}
        />
      )
  }
}
