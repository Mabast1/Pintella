import React, { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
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
import type { KbAccessEntry, KbItem, KbMovePreview } from '../../../../shared/octotek/knowledge'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import { KnowledgeItemIcon } from './KnowledgeItemIcon'
import { crumbOf, kb, type KbCrumb } from './knowledge-client'
import { canEdit, kbErrorText, kbLevelLabel } from './knowledge-labels'

const entryKey = (entry: KbAccessEntry): string =>
  `${entry.principalType}:${entry.principalId ?? ''}`

function AudienceList({
  title,
  entries,
  orgName
}: {
  title: string
  entries: readonly KbAccessEntry[]
  orgName: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (entries.length === 0) {
    return null
  }
  return (
    <div className="min-w-0">
      <h3 className="text-xs font-semibold">{title}</h3>
      <ul className="mt-1 space-y-0.5 text-[13px] text-muted-foreground">
        {entries.map((entry) => (
          <li key={entryKey(entry)} className="flex min-w-0 gap-2">
            <span className="min-w-0 flex-1 truncate">
              {entry.principalType === 'everyone'
                ? t('octotek.knowledge.share.everyoneIn', 'Everyone in {{organization}}', {
                    organization: orgName
                  })
                : (entry.email ?? t('octotek.knowledge.share.unknownPerson', 'Former member'))}
            </span>
            <span className="shrink-0">{kbLevelLabel(entry.level, t)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Pick a folder, then move. A move that changes who has access asks first, naming those people. */
export function KnowledgeMoveDialog({
  scope,
  item,
  orgName,
  onMoved,
  onClose
}: {
  scope: KbScope
  item: KbItem
  orgName: string
  onMoved: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [trail, setTrail] = useState<KbCrumb[]>([])
  const [folders, setFolders] = useState<{
    at: string
    rows: KbItem[]
    error: string | null
  } | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<KbMovePreview | null>(null)
  const destination = trail.at(-1) ?? null
  const at = destination?.id ?? ''

  useEffect(() => {
    let stale = false
    void kb()
      .list(scope, { parentId: at === '' ? null : at })
      .then((answer) => {
        if (!stale) {
          setFolders({
            at,
            rows: answer.ok
              ? answer.value.filter((row) => row.kind !== 'file' && row.id !== item.id)
              : [],
            error: answer.ok ? null : answer.error
          })
        }
      })
    return () => {
      stale = true
    }
  }, [at, item.id, scope])

  const listed = folders?.at === at ? folders : null
  const allowed =
    destination !== null && canEdit(destination.level) && destination.id !== item.parentId

  const move = async (confirmed: boolean): Promise<void> => {
    if (!destination) {
      return
    }
    setWorking(true)
    setError(null)
    if (!confirmed) {
      const asked = await kb().previewMove(scope, item.id, destination.id)
      if (!asked.ok) {
        setWorking(false)
        setError(asked.error)
        return
      }
      if (asked.value.accessChanges) {
        setWorking(false)
        setPreview(asked.value)
        return
      }
    }
    const moved = await kb().move(scope, item.id, destination.id)
    if (moved.ok) {
      onMoved()
      onClose()
      return
    }
    setWorking(false)
    setError(moved.error)
  }

  const before = new Set(preview?.before.map(entryKey))
  const after = new Set(preview?.after.map(entryKey))
  const gains = preview?.after.filter((entry) => !before.has(entryKey(entry))) ?? []
  const loses = preview?.before.filter((entry) => !after.has(entryKey(entry))) ?? []

  return (
    <Dialog open onOpenChange={(open) => !open && !working && onClose()}>
      <DialogContent size="form" busy={working}>
        <DialogHeader>
          <DialogTitle>
            {preview
              ? t('octotek.knowledge.move.confirmTitle', 'Moving changes who has access')
              : t('octotek.knowledge.move.title', 'Move "{{name}}"', { name: item.name })}
          </DialogTitle>
          <DialogDescription>
            {preview
              ? t(
                  'octotek.knowledge.move.confirmBody',
                  '"{{name}}" will follow the access of "{{folder}}".',
                  { name: item.name, folder: destination?.name ?? '' }
                )
              : t('octotek.knowledge.move.body', 'Choose the folder to move it to.')}
          </DialogDescription>
        </DialogHeader>
        {preview ? (
          <div className="grid gap-3">
            <AudienceList
              title={t('octotek.knowledge.move.gains', 'Will get access')}
              entries={gains}
              orgName={orgName}
            />
            <AudienceList
              title={t('octotek.knowledge.move.loses', 'Will lose access')}
              entries={loses}
              orgName={orgName}
            />
            {gains.length === 0 && loses.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">
                {t(
                  'octotek.knowledge.move.levelsChange',
                  'The same people keep access, but what some of them can do will change.'
                )}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="min-w-0 overflow-hidden rounded-md border border-border">
            <div className="flex h-9 items-center gap-1 border-b border-border px-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={trail.length === 0}
                aria-label={t('octotek.knowledge.move.back', 'Back')}
                onClick={() => setTrail((steps) => steps.slice(0, -1))}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <span className="min-w-0 flex-1 truncate text-xs font-medium" aria-live="polite">
                {destination?.name ?? t('octotek.knowledge.title', 'Knowledge')}
              </span>
            </div>
            <ul
              className="scrollbar-sleek h-56 overflow-y-auto py-1"
              aria-label={t('octotek.knowledge.move.folders', 'Folders')}
            >
              {listed === null ? (
                <li className="flex h-full items-center justify-center text-muted-foreground">
                  <LoadingSpinner className="size-4" />
                </li>
              ) : listed.error ? (
                <li className="px-3 py-2 text-xs text-destructive">
                  {kbErrorText(listed.error, t)}
                </li>
              ) : listed.rows.length === 0 ? (
                <li className="px-3 py-2 text-xs text-muted-foreground">
                  {t('octotek.knowledge.move.noFolders', 'No folders in here.')}
                </li>
              ) : (
                listed.rows.map((folder) => (
                  <li key={folder.id}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[13px] outline-none hover:bg-accent focus-visible:bg-accent"
                      onClick={() => setTrail((steps) => [...steps, crumbOf(folder)])}
                    >
                      <KnowledgeItemIcon item={folder} />
                      <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                      <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        )}
        {error ? <DialogError>{kbErrorText(error, t)}</DialogError> : null}
        {!preview && destination && !canEdit(destination.level) ? (
          <p className="text-xs text-muted-foreground">
            {t('octotek.knowledge.move.cannotAdd', 'You cannot add to this folder.')}
          </p>
        ) : null}
        <DialogFooter>
          {preview ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={working}
              onClick={() => setPreview(null)}
            >
              {t('octotek.knowledge.move.back', 'Back')}
            </Button>
          ) : (
            <DialogCancel />
          )}
          <Button
            type="button"
            size="sm"
            disabled={working || !allowed}
            onClick={() => void move(preview !== null)}
          >
            {preview
              ? t('octotek.knowledge.move.confirm', 'Move anyway')
              : t('octotek.knowledge.move.here', 'Move here')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
