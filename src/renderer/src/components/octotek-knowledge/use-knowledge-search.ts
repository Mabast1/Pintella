// OctoTEK: search as the person types, a moment after they stop.
import { useEffect, useState } from 'react'
import type { KbSearchAnswer } from '../../../../shared/octotek/knowledge'
import type { KbScope } from '../../../../shared/octotek/knowledge-bridge'
import { kb } from './knowledge-client'

const DEBOUNCE_MS = 300

export type KbSearchState = {
  /** The words the answer below is for. */
  query: string
  loading: boolean
  answer: KbSearchAnswer | null
  error: string | null
}

type Settled = {
  query: string
  attempt: number
  answer: KbSearchAnswer | null
  error: string | null
}

export function useKnowledgeSearch(
  scope: KbScope,
  text: string
): KbSearchState & { retry: () => void } {
  const query = text.trim()
  const [settled, setSettled] = useState<Settled | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (query === '') {
      return
    }
    let stale = false
    const timer = setTimeout(() => {
      void kb()
        .search(scope, query)
        .catch(() => ({ ok: false as const, error: 'server_error' }))
        .then((result) => {
          if (!stale) {
            setSettled(
              result.ok
                ? { query, attempt, answer: result.value, error: null }
                : { query, attempt, answer: null, error: result.error }
            )
          }
        })
    }, DEBOUNCE_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [attempt, query, scope])

  const current = settled?.query === query && settled.attempt === attempt ? settled : null
  return {
    query,
    loading: query !== '' && current === null,
    answer: current?.answer ?? null,
    error: current?.error ?? null,
    retry: () => setAttempt((count) => count + 1)
  }
}
