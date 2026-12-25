import React, { useEffect, useState } from 'react'
import { ChevronRight, Folder } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { kbServerError, type KbResult } from '../../../../shared/octotek/knowledge'
import { KB_QUERY_MAX_LENGTH } from '../../../../shared/octotek/knowledge-bridge'
import type { KbDriveFolder, KbDriveFolders } from '../../../../shared/octotek/knowledge-drive'
import type { KbWatchSource } from '../../../../shared/octotek/knowledge-watch'
import { KnowledgeDriveTrouble } from './KnowledgeDriveTrouble'
import { kb, type KbCrumb } from './knowledge-client'
import { kbErrorText } from './knowledge-labels'

const DEBOUNCE_MS = 400

type Step = { id: string; name: string }

/** Google Drive for Knowledge: pull a folder and keep it current, search it live, or both. */
export function KnowledgeDriveDialog({
  target,
  liveSearch,
  onLiveSearch,
  onPick,
  onClose
}: {
  /** The open folder the files would go into; null where nothing can be added. */
  target: KbCrumb | null
  liveSearch: boolean
  onLiveSearch: (on: boolean) => void
  onPick: (source: Extract<KbWatchSource, { kind: 'drive' }>, name: string) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const liveId = React.useId()
  const [trail, setTrail] = useState<Step[]>([])
  const [text, setText] = useState('')
  const [settled, setSettled] = useState<{ key: string; answer: KbResult<KbDriveFolders> } | null>(
    null
  )
  const words = text.trim()
  const parentId = trail.at(-1)?.id ?? null
  const key = words ? `text:${words}` : `in:${parentId ?? ''}`

  useEffect(() => {
    let stale = false
    const timer = setTimeout(
      () => {
        void kb()
          .driveFolders(words ? { text: words } : { parentId })
          .catch(kbServerError)
          .then((answer) => {
            if (!stale) {
              setSettled({ key, answer })
            }
          })
      },
      words ? DEBOUNCE_MS : 0
    )
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [key, parentId, words])

  const answer = settled?.key === key ? settled.answer : null
  const found = answer?.ok ? answer.value : null
  const ready = found?.state === 'ready' ? found : null
  const open = (folder: KbDriveFolder): void => {
    // A folder found by name starts its own path: the way down to it is not known.
    setTrail((steps) => [...(words ? [] : steps), { id: folder.id, name: folder.name }])
    setText('')
  }
  const picked = trail.at(-1)
  const driveName = t('octotek.knowledge.drive.myDrive', 'My Drive')

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="form" scrollable>
        <DialogHeader>
          <DialogTitle>{t('octotek.knowledge.drive.title', 'Google Drive')}</DialogTitle>
          <DialogDescription>
            {target
              ? t(
                  'octotek.knowledge.drive.body',
                  'Pull a Drive folder into "{{folder}}" and keep it up to date, search Drive live, or do both.',
                  { folder: target.name }
                )
              : t(
                  'octotek.knowledge.drive.bodyNoTarget',
                  'To pull a Drive folder into Knowledge, first open a folder here that you can add to.'
                )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-4">
          <div className="flex items-center gap-3 rounded-md border border-border px-3 py-2.5">
            <label htmlFor={liveId} className="min-w-0 flex-1 cursor-pointer">
              <span className="block text-[13px] font-medium">
                {t('octotek.knowledge.drive.live', 'Search Google Drive live')}
              </span>
              <span className="block text-xs text-muted-foreground">
                {t(
                  'octotek.knowledge.drive.liveHint',
                  'Shows matches from your Drive under Knowledge results, only to you. Your search words go to Google. Nothing is saved.'
                )}
              </span>
            </label>
            <Switch id={liveId} checked={liveSearch} onCheckedChange={onLiveSearch} />
          </div>
          {found && found.state !== 'ready' ? (
            <KnowledgeDriveTrouble trouble={found} onLeave={onClose} />
          ) : target ? (
            <section className="min-w-0 space-y-2">
              <h3 className="text-xs font-semibold">
                {t('octotek.knowledge.drive.choose', 'Folder to pull')}
              </h3>
              <Input
                value={text}
                maxLength={KB_QUERY_MAX_LENGTH}
                placeholder={t(
                  'octotek.knowledge.drive.find',
                  'Find a folder by name, or paste its link'
                )}
                aria-label={t(
                  'octotek.knowledge.drive.find',
                  'Find a folder by name, or paste its link'
                )}
                onChange={(event) => setText(event.target.value)}
              />
              {words ? null : (
                <nav
                  aria-label={t('octotek.knowledge.drive.path', 'Path in Google Drive')}
                  className="flex min-w-0 flex-wrap items-center text-xs"
                >
                  {[{ id: '', name: driveName }, ...trail].map((step, index) => (
                    <React.Fragment key={step.id}>
                      {index > 0 ? (
                        <ChevronRight className="size-3 text-muted-foreground" aria-hidden />
                      ) : null}
                      <button
                        type="button"
                        className="max-w-40 truncate rounded-sm px-1 py-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-current:text-foreground"
                        aria-current={index === trail.length ? 'location' : undefined}
                        onClick={() => setTrail(trail.slice(0, index))}
                      >
                        {step.name}
                      </button>
                    </React.Fragment>
                  ))}
                </nav>
              )}
              <div className="scrollbar-sleek h-52 overflow-y-auto rounded-md border border-border">
                {ready ? (
                  ready.folders.length === 0 ? (
                    <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">
                      {words
                        ? t('octotek.knowledge.drive.noneFound', 'No folder found.')
                        : t('octotek.knowledge.drive.noneInside', 'No folders in here.')}
                    </p>
                  ) : (
                    <ul className="py-1">
                      {ready.folders.map((folder) => (
                        <li key={folder.id}>
                          <button
                            type="button"
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] outline-none hover:bg-accent focus-visible:bg-accent"
                            onClick={() => open(folder)}
                          >
                            <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                            <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                            {words && folder.owner ? (
                              <span className="max-w-36 truncate text-xs text-muted-foreground">
                                {folder.owner}
                              </span>
                            ) : null}
                            <ChevronRight
                              className="size-3.5 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                ) : answer ? null : (
                  <div className="flex h-full items-center justify-center" role="status">
                    <LoadingSpinner className="size-4" />
                  </div>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {ready?.more
                  ? t(
                      'octotek.knowledge.drive.more',
                      'Only the first 100 folders are shown. Find others by name.'
                    )
                  : ready
                    ? t('octotek.knowledge.drive.account', 'Signed in to Google as {{account}}', {
                        account: ready.account
                      })
                    : null}
              </p>
            </section>
          ) : null}
        </div>
        {answer && !answer.ok ? <DialogError>{kbErrorText(answer.error, t)}</DialogError> : null}
        <DialogFooter>
          <DialogCancel>{t('octotek.knowledge.share.done', 'Done')}</DialogCancel>
          {target && ready ? (
            <Button
              type="button"
              size="sm"
              disabled={!picked || words !== ''}
              onClick={() =>
                picked &&
                onPick(
                  {
                    kind: 'drive',
                    folderId: picked.id,
                    account: ready.account,
                    trail: trail.slice(0, -1)
                  },
                  picked.name
                )
              }
            >
              {picked && words === ''
                ? t('octotek.knowledge.drive.pull', 'Pull "{{name}}"', { name: picked.name })
                : t('octotek.knowledge.drive.pullNone', 'Open a folder to pull it')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
