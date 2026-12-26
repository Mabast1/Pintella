import { useCallback, useEffect, useMemo, useState } from 'react'
import type { KbPreview } from '../../../../../shared/octotek/knowledge-bridge'
import { kb } from '../knowledge-client'
import type { KnowledgePreviewPassage, KnowledgePreviewTarget } from './knowledge-preview-state'

export type PreviewState =
  | { phase: 'loading' }
  | { phase: 'error'; code: string }
  | { phase: 'ready'; preview: KbPreview }

const LOADING: PreviewState = { phase: 'loading' }
const UNKNOWN_ERROR = 'server_error'
const FAILED: PreviewState = { phase: 'error', code: UNKNOWN_ERROR }

export function useKnowledgePreviewFile({ scope, itemId, orgId }: KnowledgePreviewTarget): {
  state: PreviewState
  reload: () => void
} {
  const [state, setState] = useState<PreviewState>(LOADING)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    setState(LOADING)
    kb()
      .preview(scope, itemId, orgId)
      .then((result) => {
        if (current) {
          setState(
            result.ok
              ? { phase: 'ready', preview: result.value }
              : { phase: 'error', code: result.error }
          )
        }
      })
      .catch(() => {
        if (current) {
          setState(FAILED)
        }
      })
    return () => {
      current = false
    }
  }, [scope, itemId, orgId, attempt])
  return { state, reload: useCallback(() => setAttempt((count) => count + 1), []) }
}

/** The passage with its words; read only when the caller did not have them. */
export function usePassageWords(
  { scope, itemId, orgId }: KnowledgePreviewTarget,
  passage: KnowledgePreviewPassage | null,
  /** False when the document changed, because the passage number now means other words. */
  wanted: boolean
): KnowledgePreviewPassage | null {
  const [read, setRead] = useState<{ passage: KnowledgePreviewPassage; content: string } | null>(
    null
  )
  const missing = wanted && passage !== null && passage.content === undefined
  useEffect(() => {
    if (!missing || !passage) {
      return
    }
    let current = true
    kb()
      .passage(scope, itemId, orgId, passage.chunkIndex)
      .then((result) => {
        if (current && result.ok) {
          setRead({ passage, content: result.value })
        }
      })
      // Without its words the document still opens at the page.
      .catch(() => {})
    return () => {
      current = false
    }
  }, [scope, itemId, orgId, passage, missing])
  const content = wanted
    ? (passage?.content ?? (read?.passage === passage ? read?.content : undefined))
    : undefined
  return useMemo(() => (passage ? { ...passage, content } : null), [passage, content])
}
