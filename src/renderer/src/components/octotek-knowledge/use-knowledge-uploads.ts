// OctoTEK: the upload queue. A few files travel at a time; each row tells its own story to the end.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import {
  KB_MAX_FILE_BYTES,
  kbMimeForName,
  kbServerError
} from '../../../../shared/octotek/knowledge'
import type {
  KbLocalFile,
  KbScope,
  KbUploadTarget
} from '../../../../shared/octotek/knowledge-bridge'
import { kb } from './knowledge-client'

const PARALLEL_UPLOADS = 2
const POLL_MS = 3000

export type KbUploadState = 'waiting' | 'uploading' | 'reading' | 'done' | 'failed'

export type KbUploadRow = {
  id: number
  name: string
  bytes: number
  state: KbUploadState
  /** Why it failed: a refusal code, or with `readFailure` the code kept on the file's version. */
  error?: string
  readFailure?: boolean
  itemId?: string
}

type Job = { id: number; path: string; target: KbUploadTarget }

/** Checks a person would expect before anything is sent: the type and the size. */
function refusalBeforeSending(file: KbLocalFile, maxBytes: number): string | null {
  if (!kbMimeForName(file.name)) {
    return 'unsupported_type'
  }
  if (file.bytes > maxBytes) {
    return 'file_too_large'
  }
  return file.bytes === 0 ? 'file_unreadable' : null
}

type Pump = {
  queue: RefObject<Job[]>
  running: RefObject<number>
  alive: RefObject<boolean>
  changed: RefObject<() => void>
  patch: (id: number, change: Partial<KbUploadRow>) => void
  scope: KbScope
}

/** Starts waiting uploads up to the limit; each one that ends starts the next. */
function pumpUploads(pump: Pump): void {
  const { queue, running, alive, changed, patch, scope } = pump
  while (running.current < PARALLEL_UPLOADS && queue.current.length > 0) {
    const job = queue.current.shift()
    if (!job) {
      return
    }
    running.current += 1
    patch(job.id, { state: 'uploading' })
    void kb()
      .upload(scope, job.target, job.path)
      .catch(kbServerError)
      .then((result) => {
        running.current -= 1
        if (result.ok) {
          const ready = result.value.version.status === 'ready'
          patch(job.id, { state: ready ? 'done' : 'reading', itemId: result.value.item.id })
          changed.current()
        } else {
          patch(job.id, { state: 'failed', error: result.error })
        }
        if (alive.current) {
          pumpUploads(pump)
        }
      })
  }
}

export type KbUploads = {
  rows: KbUploadRow[]
  add: (files: readonly KbLocalFile[], target: KbUploadTarget) => void
  /** Clears the rows that have ended; uploads still running stay. */
  clearFinished: () => void
}

export function useKnowledgeUploads(
  scope: KbScope,
  maxFileBytes: number | null,
  onChanged: () => void
): KbUploads {
  const [rows, setRows] = useState<KbUploadRow[]>([])
  const queue = useRef<Job[]>([])
  const running = useRef(0)
  const nextId = useRef(1)
  const alive = useRef(true)
  const changed = useRef(onChanged)
  useEffect(() => {
    changed.current = onChanged
  }, [onChanged])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const patch = useCallback((id: number, change: Partial<KbUploadRow>) => {
    if (alive.current) {
      setRows((all) => all.map((row) => (row.id === id ? { ...row, ...change } : row)))
    }
  }, [])

  const pump = useCallback(
    () => pumpUploads({ queue, running, alive, changed, patch, scope }),
    [patch, scope]
  )

  const add = useCallback(
    (files: readonly KbLocalFile[], target: KbUploadTarget) => {
      const limit = maxFileBytes ?? KB_MAX_FILE_BYTES
      const added: KbUploadRow[] = files.map((file) => {
        const id = nextId.current
        nextId.current += 1
        const error = refusalBeforeSending(file, limit)
        if (!error) {
          queue.current.push({ id, path: file.path, target })
        }
        return {
          id,
          name: file.name,
          bytes: file.bytes,
          state: error ? 'failed' : 'waiting',
          ...(error ? { error } : {})
        }
      })
      setRows((all) => [...all, ...added])
      pump()
    },
    [maxFileBytes, pump]
  )

  const reading = rows.filter((row) => row.state === 'reading' && row.itemId)
  const readingKey = reading.map((row) => `${row.id}:${row.itemId}`).join(',')
  useEffect(() => {
    if (readingKey === '') {
      return
    }
    const watched = readingKey.split(',').map((entry) => {
      const [id, itemId] = entry.split(':')
      return { id: Number(id), itemId }
    })
    // Runs only while a file is still being read, and pauses while the window is hidden.
    return installWindowVisibilityInterval({
      intervalMs: POLL_MS,
      runOnVisible: () => {},
      run: () => {
        for (const { id, itemId } of watched) {
          void kb()
            .get(scope, itemId)
            .then((answer) => {
              const file = answer.ok ? answer.value.file : null
              if (file?.status === 'ready') {
                patch(id, { state: 'done' })
              } else if (file?.status === 'failed') {
                patch(id, { state: 'failed', error: file.errorCode ?? '', readFailure: true })
              }
            })
        }
      }
    })
  }, [patch, readingKey, scope])

  const clearFinished = useCallback(
    () => setRows((all) => all.filter((row) => row.state !== 'done' && row.state !== 'failed')),
    []
  )
  return { rows, add, clearFinished }
}
