// OctoTEK: what a person may do with one row, decided by their own level on it.
import type { Translate } from '@/i18n/use-translate'
import type { KbItem } from '../../../../shared/octotek/knowledge'
import { canEdit, canManage } from './knowledge-labels'

export type KbItemActionId =
  | 'open'
  | 'preview'
  | 'download'
  | 'uploadVersion'
  | 'rename'
  | 'move'
  | 'share'
  | 'trash'
  | 'restore'
  | 'deleteForever'

export type KbItemAction = {
  id: KbItemActionId
  label: string
  destructive?: boolean
  separatorBefore?: boolean
}

export type KbItemActionHandler = (action: KbItemActionId, item: KbItem) => void

export function kbItemActions(
  item: KbItem,
  context: { personal: boolean; trashed: boolean },
  t: Translate
): KbItemAction[] {
  const edit = canEdit(item.level)
  const manage = canManage(item.level)
  if (context.trashed) {
    return [
      ...(edit
        ? [{ id: 'restore' as const, label: t('octotek.knowledge.action.restore', 'Restore') }]
        : []),
      ...(manage
        ? [
            {
              id: 'deleteForever' as const,
              label: t('octotek.knowledge.action.deleteForever', 'Delete forever'),
              destructive: true,
              separatorBefore: edit
            }
          ]
        : [])
    ]
  }
  const actions: KbItemAction[] = []
  if (item.kind === 'file') {
    actions.push({ id: 'preview', label: t('octotek.knowledge.action.preview', 'Preview') })
    actions.push({ id: 'download', label: t('octotek.knowledge.action.download', 'Download') })
    if (edit) {
      actions.push({
        id: 'uploadVersion',
        label: t('octotek.knowledge.action.uploadVersion', 'Upload new version')
      })
    }
  } else {
    actions.push({ id: 'open', label: t('octotek.knowledge.action.open', 'Open') })
  }
  if (edit) {
    actions.push({
      id: 'rename',
      label: t('octotek.knowledge.action.rename', 'Rename'),
      separatorBefore: true
    })
    // Departments sit at the top level and stay there.
    if (item.kind !== 'department') {
      actions.push({ id: 'move', label: t('octotek.knowledge.action.move', 'Move') })
    }
  }
  if (manage && !context.personal) {
    actions.push({ id: 'share', label: t('octotek.knowledge.action.share', 'Share') })
  }
  if (edit) {
    actions.push({
      id: 'trash',
      label: t('octotek.knowledge.action.trash', 'Move to trash'),
      destructive: true,
      separatorBefore: true
    })
  }
  return actions
}
