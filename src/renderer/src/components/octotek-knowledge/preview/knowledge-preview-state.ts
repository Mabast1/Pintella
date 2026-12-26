import { useSyncExternalStore } from 'react'
import type { KbSourcePassage } from '../../../../../shared/octotek/knowledge-sources'
import type { KbScope } from '../../../../../shared/octotek/knowledge-bridge'

/** `content` is set when the caller already holds the passage, so opening it reads nothing more. */
export type KnowledgePreviewPassage = KbSourcePassage & { content?: string }

export type KnowledgePreviewTarget = {
  scope: KbScope
  /** Set to open from one organization whichever is active; null for the one being worked in. */
  orgId: string | null
  itemId: string
  title: string
  path?: readonly string[]
  /** The passages to step through; the first one is shown. */
  passages?: readonly KnowledgePreviewPassage[]
  /** When an answer used it, so the preview can say that the document changed since. */
  usedAt?: number
  /** Opened from its own folder, so there is no folder to go to. */
  inFolder?: boolean
}

let target: KnowledgePreviewTarget | null = null
const listeners = new Set<() => void>()

function set(next: KnowledgePreviewTarget | null): void {
  target = next
  for (const listener of listeners) {
    listener()
  }
}

/** Shows a document over whatever is open; the chat or page behind it stays as it is. */
export const openKnowledgePreview = (next: KnowledgePreviewTarget): void => set(next)
export const closeKnowledgePreview = (): void => set(null)

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useKnowledgePreviewTarget = (): KnowledgePreviewTarget | null =>
  useSyncExternalStore(subscribe, () => target)

/** A file to find in its folder on the Knowledge page. */
export type KnowledgeReveal = Pick<KnowledgePreviewTarget, 'scope' | 'itemId'>

let reveal: KnowledgeReveal | null = null
const revealListeners = new Set<() => void>()

export function requestKnowledgeReveal(next: KnowledgeReveal | null): void {
  reveal = next
  for (const listener of revealListeners) {
    listener()
  }
}

function subscribeReveal(listener: () => void): () => void {
  revealListeners.add(listener)
  return () => revealListeners.delete(listener)
}

export const useKnowledgeRevealRequest = (): KnowledgeReveal | null =>
  useSyncExternalStore(subscribeReveal, () => reveal)
