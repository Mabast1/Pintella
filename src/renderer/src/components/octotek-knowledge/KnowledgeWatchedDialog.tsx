import React, { useState } from 'react'
import { AlertCircle, CloudDownload, FolderSync } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { useTranslate } from '@/i18n/use-translate'
import {
  kbWatchNeedsPerson,
  type KbWatchedFolder
} from '../../../../shared/octotek/knowledge-watch'
import { kbImportReasonText } from './knowledge-import-labels'
import { kbCount } from './knowledge-import-numbers'
import { kbWatchStateText } from './knowledge-watch-labels'

export type KbWatchActions = {
  check: (id: string, removal?: 'remove' | 'keep') => void
  pause: (id: string, paused: boolean) => void
  stop: (id: string) => void
}

function LeftOut({ folder }: { folder: KbWatchedFolder }): React.JSX.Element | null {
  const t = useTranslate()
  if (folder.problemCount === 0) {
    return null
  }
  const more = folder.problemCount - folder.problems.length
  return (
    <details className="mt-1.5 text-xs">
      <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
        {t('octotek.knowledge.watch.leftOut', '{{shown}} files left out', {
          count: folder.problemCount,
          shown: kbCount(folder.problemCount),
          defaultValue_one: '{{shown}} file left out'
        })}
      </summary>
      <ul className="scrollbar-sleek mt-1 max-h-36 space-y-1 overflow-y-auto">
        {folder.problems.map((problem) => (
          <li key={problem.path} className="min-w-0">
            <p className="truncate" title={problem.path}>
              {problem.path}
            </p>
            <p className="text-muted-foreground">{kbImportReasonText(problem.reason, t)}</p>
          </li>
        ))}
        {more > 0 ? (
          <li className="text-muted-foreground">
            {t('octotek.knowledge.import.moreOf', 'and {{more}} more', { more: kbCount(more) })}
          </li>
        ) : null}
      </ul>
    </details>
  )
}

function Watched({
  folder,
  actions
}: {
  folder: KbWatchedFolder
  actions: KbWatchActions
}): React.JSX.Element {
  const t = useTranslate()
  const [stopping, setStopping] = useState(false)
  const Icon = kbWatchNeedsPerson(folder) ? AlertCircle : folder.drive ? CloudDownload : FolderSync
  const busy = folder.state === 'checking' || folder.state === 'pending'
  return (
    <li className="flex gap-2.5 py-3 first:pt-0 last:pb-0">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">{folder.name}</p>
        <p className="truncate text-xs text-muted-foreground" title={folder.path}>
          {folder.path}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {t('octotek.knowledge.watch.into', 'Into "{{folder}}"', { folder: folder.targetName })}
          {folder.drive ? ` · ${folder.drive.account}` : ''}
        </p>
        <p className="mt-1 text-[13px]" role="status">
          {kbWatchStateText(folder, t)}
        </p>
        {folder.progress ? (
          <Progress
            className="mt-1.5 h-1"
            aria-label={kbWatchStateText(folder, t)}
            value={(folder.progress.done / Math.max(1, folder.progress.total)) * 100}
          />
        ) : null}
        <LeftOut folder={folder} />
        {stopping ? (
          <div className="mt-2 space-y-2">
            <p className="text-[13px]">
              {folder.drive
                ? t(
                    'octotek.knowledge.watch.stopDrive',
                    'Stop pulling this folder? Its files in Knowledge move to the Trash, because Google does not allow keeping them. Nothing changes in Google Drive.'
                  )
                : t(
                    'octotek.knowledge.watch.stopFolder',
                    'Stop updating this folder? Its files stay in Knowledge as they are now.'
                  )}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                size="xs"
                variant={folder.drive ? 'destructive' : 'default'}
                onClick={() => {
                  setStopping(false)
                  actions.stop(folder.id)
                }}
              >
                {t('octotek.knowledge.watch.stop', 'Stop')}
              </Button>
              <Button type="button" size="xs" variant="outline" onClick={() => setStopping(false)}>
                {t('octotek.knowledge.watch.goOn', 'Go on')}
              </Button>
            </div>
          </div>
        ) : folder.state === 'ending' ? null : (
          <div className="mt-2 flex flex-wrap gap-2">
            {folder.state === 'confirm_removal' ? (
              <>
                <Button
                  type="button"
                  size="xs"
                  variant="destructive"
                  onClick={() => actions.check(folder.id, 'remove')}
                >
                  {t('octotek.knowledge.watch.remove', 'Move them to the Trash')}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => actions.check(folder.id, 'keep')}
                >
                  {t('octotek.knowledge.watch.keep', 'Keep them in Knowledge')}
                </Button>
              </>
            ) : folder.state === 'paused' ? null : (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => actions.check(folder.id)}
              >
                {t('octotek.knowledge.watch.check', 'Check now')}
              </Button>
            )}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => actions.pause(folder.id, folder.state !== 'paused')}
            >
              {folder.state === 'paused'
                ? t('octotek.knowledge.watch.resume', 'Resume')
                : t('octotek.knowledge.watch.pause', 'Pause')}
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setStopping(true)}>
              {t('octotek.knowledge.watch.stop', 'Stop')}
            </Button>
          </div>
        )}
      </div>
    </li>
  )
}

/** Every folder this computer keeps up to date, and what each of them needs. */
export function KnowledgeWatchedDialog({
  folders,
  actions,
  onClose
}: {
  folders: readonly KbWatchedFolder[]
  actions: KbWatchActions
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="form" scrollable>
        <DialogHeader>
          <DialogTitle>
            {t('octotek.knowledge.watch.menuWatched', 'Folders kept up to date')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'octotek.knowledge.watch.listBody',
              'This computer carries their changes into Knowledge while the app is open.'
            )}
          </DialogDescription>
        </DialogHeader>
        {folders.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">
            {t(
              'octotek.knowledge.watch.listEmpty',
              'None yet. Open a folder in Knowledge, then choose Import and pick a folder on this computer or in Google Drive.'
            )}
          </p>
        ) : (
          <ul className="divide-y divide-border/50">
            {folders.map((folder) => (
              <Watched key={folder.id} folder={folder} actions={actions} />
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button type="button" size="sm" onClick={onClose}>
            {t('octotek.knowledge.share.done', 'Done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
