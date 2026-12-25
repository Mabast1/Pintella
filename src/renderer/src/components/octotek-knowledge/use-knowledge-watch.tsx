// OctoTEK: folders the Knowledge page keeps up to date: pick one here or in Google Drive, follow and
// manage them, and choose whether searches also ask Google Drive.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { KbScope } from '#shared/octotek/knowledge-bridge'
import {
  kbWatchNeedsPerson,
  type KbWatchedFolder,
  type KbWatchSource
} from '#shared/octotek/knowledge-watch'
import { KnowledgeDriveDialog } from './KnowledgeDriveDialog'
import { KnowledgeWatchDialog } from './KnowledgeWatchDialog'
import { KnowledgeWatchedDialog } from './KnowledgeWatchedDialog'
import { kb, type KbCrumb } from './knowledge-client'
import { readDriveLiveSearch, saveDriveLiveSearch } from './knowledge-drive-preference'
import { kbErrorText } from './knowledge-labels'
import { kbWatchStateText } from './knowledge-watch-labels'

const BUSY_POLL_MS = 2000
const QUIET_POLL_MS = 10_000

type Open =
  | { kind: 'drive'; target: KbCrumb | null }
  | { kind: 'add'; source: KbWatchSource; name: string; target: KbCrumb }
  | { kind: 'list' }

export type KbWatchFlow = {
  chooseFolder: (target: KbCrumb) => void
  openDrive: (target: KbCrumb | null) => void
  openList: () => void
  driveLiveSearch: boolean
  /** A line above the list when a folder waits for the person. */
  row: React.ReactNode
  dialogs: React.ReactNode
}

export function useKnowledgeWatch(options: {
  scope: KbScope
  enabled: boolean
  orgName: string
  personal: boolean
  /** Runs when a folder brought something in or took something out. */
  onChanged: () => void
}): KbWatchFlow {
  const { scope, enabled, orgName, personal, onChanged } = options
  const t = useTranslate()
  const [folders, setFolders] = useState<KbWatchedFolder[]>([])
  const [open, setOpen] = useState<Open | null>(null)
  const userId = useAppStoreKey('orcaProfileAuthStatus', (auth) => auth?.cloud?.userId ?? '')
  const [chosen, setChosen] = useState<{ userId: string; on: boolean } | null>(null)
  const driveLiveSearch = chosen?.userId === userId ? chosen.on : readDriveLiveSearch(userId)
  const changed = useRef(onChanged)
  const seen = useRef<string | null>(null)
  useEffect(() => {
    changed.current = onChanged
  }, [onChanged])

  const refresh = useCallback((): Promise<void> => {
    return kb()
      .watchedFolders()
      .then((next) => {
        setFolders(next)
        const mark = next.map((folder) => `${folder.id}:${folder.lastChangedAt}`).join(',')
        if (seen.current !== null && seen.current !== mark) {
          changed.current()
        }
        seen.current = mark
      })
      .catch(() => {})
  }, [])

  const busy = folders.some((folder) => ['pending', 'checking', 'ending'].includes(folder.state))
  const watching = folders.length > 0
  useEffect(() => {
    if (enabled) {
      void refresh()
    }
  }, [enabled, refresh])
  useEffect(() => {
    if (!enabled || !watching) {
      return
    }
    const run = (): void => void refresh()
    return installWindowVisibilityInterval({
      intervalMs: busy ? BUSY_POLL_MS : QUIET_POLL_MS,
      runOnVisible: run,
      run
    })
  }, [busy, enabled, refresh, watching])

  const waiting = folders.filter(kbWatchNeedsPerson)
  const close = (): void => setOpen(null)
  const act = (change: Promise<void>): void =>
    void change.catch(() => toast.error(kbErrorText('server_error', t))).then(refresh)
  return {
    chooseFolder: useCallback((target) => {
      void kb()
        .chooseImportSource('folder')
        .then((picked) => {
          if (picked) {
            const source: KbWatchSource = { kind: 'folder', path: picked.path }
            setOpen({ kind: 'add', source, name: picked.name, target })
          }
        })
    }, []),
    openDrive: useCallback((target) => setOpen({ kind: 'drive', target }), []),
    openList: useCallback(() => {
      setOpen({ kind: 'list' })
      void refresh()
    }, [refresh]),
    driveLiveSearch: enabled && driveLiveSearch,
    row:
      waiting.length === 0 ? null : (
        <div
          role="status"
          className="flex min-h-9 shrink-0 items-center gap-3 border-b border-border px-(--rail-page-gutter) py-1.5 text-xs"
        >
          <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
          <span className="max-w-48 shrink-0 truncate font-medium">{waiting[0].name}</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {kbWatchStateText(waiting[0], t)}
          </span>
          <Button type="button" variant="ghost" size="xs" onClick={() => setOpen({ kind: 'list' })}>
            {t('octotek.knowledge.watch.review', 'Review')}
          </Button>
        </div>
      ),
    dialogs:
      open?.kind === 'drive' ? (
        <KnowledgeDriveDialog
          target={open.target}
          liveSearch={driveLiveSearch}
          onLiveSearch={(on) => {
            setChosen({ userId, on })
            saveDriveLiveSearch(userId, on)
          }}
          onPick={(source, name) =>
            open.target && setOpen({ kind: 'add', source, name, target: open.target })
          }
          onClose={close}
        />
      ) : open?.kind === 'add' ? (
        <KnowledgeWatchDialog
          scope={scope}
          source={open.source}
          name={open.name}
          target={open.target}
          orgName={orgName}
          personal={personal}
          onAdded={() => {
            setOpen({ kind: 'list' })
            void refresh()
          }}
          onClose={close}
        />
      ) : open?.kind === 'list' ? (
        <KnowledgeWatchedDialog
          folders={folders}
          actions={{
            check: (id, removal) => act(kb().watchCheck(id, removal)),
            pause: (id, paused) => act(kb().watchPause(id, paused)),
            stop: (id) => act(kb().watchRemove(id))
          }}
          onClose={close}
        />
      ) : null
  }
}
