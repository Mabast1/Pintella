// OctoTEK: the rows of one folder (or the trash), kept fresh while files are still being read.
import { useCallback, useEffect, useRef, useState } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { KbItem } from '../../../../shared/octotek/knowledge'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import { kb } from './knowledge-client'
import { isBeingRead } from './knowledge-labels'

const POLL_MS = 3000

export type KbFolderState = {
  items: KbItem[]
  /** Items shared with the person whose folder they cannot open; top level only. */
  shared: KbItem[]
  loading: boolean
  /** A refusal code from the last load, e.g. forbidden or network_error. */
  error: string | null
  reload: () => void
}

type Loaded = { key: string; items: KbItem[]; shared: KbItem[]; error: string | null }

export function useKnowledgeFolder(
  scope: KbScope,
  parentId: string | null,
  trashed: boolean
): KbFolderState {
  const key = `${scope}:${parentId ?? ''}:${trashed ? 'trash' : ''}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const latest = useRef(0)

  const load = useCallback(
    async (quiet: boolean) => {
      const turn = ++latest.current
      const top = parentId === null && !trashed
      const [list, shared] = await Promise.all([
        kb().list(scope, { parentId, trashed }),
        top ? kb().sharedWithMe(scope) : null
      ])
      if (turn !== latest.current) {
        return
      }
      if (!list.ok) {
        // A quiet refresh that fails keeps the rows on screen; the next one tries again.
        if (!quiet) {
          setLoaded({ key, items: [], shared: [], error: list.error })
        }
        return
      }
      setLoaded({ key, items: list.value, shared: shared?.ok ? shared.value : [], error: null })
    },
    [key, parentId, scope, trashed]
  )

  useEffect(() => {
    void load(false)
  }, [load])

  const current = loaded?.key === key ? loaded : null
  const reading = current?.items.some(isBeingRead) === true
  useEffect(() => {
    if (!reading) {
      return
    }
    // A hidden page asks nothing; the next tick after it shows again catches up.
    return installWindowVisibilityInterval({
      intervalMs: POLL_MS,
      runOnVisible: () => {},
      run: () => void load(true)
    })
  }, [load, reading])

  const reload = useCallback(() => void load(true), [load])
  return {
    items: current?.items ?? [],
    shared: current?.shared ?? [],
    loading: current === null,
    error: current?.error ?? null,
    reload
  }
}
