// OctoTEK: the imports of the Knowledge page: pick or drop a source, preview, follow, read the report.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import {
  isKbImportJobOver,
  type KbImportJob,
  type KbImportSource,
  type KbImportSourceKind
} from '../../../../shared/octotek/knowledge-imports'
import { KnowledgeImportDialog } from './KnowledgeImportDialog'
import { KnowledgeImportJobDialog } from './KnowledgeImportJobDialog'
import { KnowledgeImportRow } from './KnowledgeImportRow'
import { KnowledgeRecentImportsDialog } from './KnowledgeRecentImportsDialog'
import { kb, type KbCrumb } from './knowledge-client'

const POLL_MS = 1000

type Open =
  | { kind: 'preview'; source: KbImportSource; target: KbCrumb }
  | { kind: 'job'; jobId: string }
  | { kind: 'recent' }

export type KbImportFlow = {
  /** Opens the system picker, then the preview for what the person picked. */
  choose: (kind: KbImportSourceKind, target: KbCrumb) => void
  /** Opens the preview for a folder or ZIP file that was dropped. */
  begin: (source: KbImportSource, target: KbCrumb) => void
  openRecent: () => void
  /** The progress rows, for above the list. */
  rows: React.ReactNode
  dialogs: React.ReactNode
}

export function useKnowledgeImports(options: {
  scope: KbScope
  enabled: boolean
  orgName: string
  personal: boolean
  /** Runs when an import made folders or finished, so the list can reload. */
  onChanged: () => void
}): KbImportFlow {
  const { scope, enabled, orgName, personal, onChanged } = options
  const [jobs, setJobs] = useState<KbImportJob[]>([])
  const [open, setOpen] = useState<Open | null>(null)
  const changed = useRef(onChanged)
  const seen = useRef('')
  useEffect(() => {
    changed.current = onChanged
  }, [onChanged])

  const refresh = useCallback(() => {
    void kb()
      .importJobs()
      .then((next) => {
        setJobs(next)
        // New folders and ended imports change what the open folder holds.
        const mark = next.map((job) => `${job.jobId}:${job.foldersCreated}:${job.state}`).join(',')
        if (seen.current !== '' && seen.current !== mark) {
          changed.current()
        }
        seen.current = mark
      })
      .catch(() => {})
  }, [])

  const active = jobs.some((job) => !isKbImportJobOver(job))
  useEffect(() => {
    if (enabled) {
      refresh()
    }
  }, [enabled, refresh])
  useEffect(() => {
    if (!active) {
      return
    }
    return installWindowVisibilityInterval({
      intervalMs: POLL_MS,
      runOnVisible: refresh,
      run: refresh
    })
  }, [active, refresh])

  const begin = useCallback(
    (source: KbImportSource, target: KbCrumb) => setOpen({ kind: 'preview', source, target }),
    []
  )
  const choose = useCallback(
    (kind: KbImportSourceKind, target: KbCrumb) => {
      void kb()
        .chooseImportSource(kind)
        .then((source) => {
          if (source) {
            begin(source, target)
          }
        })
    },
    [begin]
  )
  const cancel = (jobId: string): void => {
    void kb().importCancel(jobId).then(refresh)
  }
  const dismiss = (jobId: string): void => {
    setOpen((current) => (current?.kind === 'job' && current.jobId === jobId ? null : current))
    void kb().importDismiss(jobId).then(refresh)
  }

  const shown = open?.kind === 'job' ? jobs.find((job) => job.jobId === open.jobId) : undefined
  return {
    choose,
    begin,
    openRecent: useCallback(() => setOpen({ kind: 'recent' }), []),
    rows:
      jobs.length === 0
        ? null
        : jobs.map((job) => (
            <KnowledgeImportRow
              key={job.jobId}
              job={job}
              onOpen={() => setOpen({ kind: 'job', jobId: job.jobId })}
              onCancel={() => cancel(job.jobId)}
              onDismiss={() => dismiss(job.jobId)}
            />
          )),
    dialogs:
      open?.kind === 'preview' ? (
        <KnowledgeImportDialog
          scope={scope}
          source={open.source}
          target={open.target}
          orgName={orgName}
          personal={personal}
          onStarted={(job) => {
            setJobs((all) => [...all.filter((other) => other.jobId !== job.jobId), job])
            setOpen({ kind: 'job', jobId: job.jobId })
          }}
          onClose={() => setOpen(null)}
        />
      ) : open?.kind === 'recent' ? (
        <KnowledgeRecentImportsDialog scope={scope} onClose={() => setOpen(null)} />
      ) : shown ? (
        <KnowledgeImportJobDialog
          job={shown}
          onCancel={() => cancel(shown.jobId)}
          onClose={() => setOpen(null)}
        />
      ) : null
  }
}
