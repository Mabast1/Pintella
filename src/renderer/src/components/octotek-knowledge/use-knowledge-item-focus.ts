import React, { useEffect, useRef, useState } from 'react'
import type { KbItem } from '../../../../shared/octotek/knowledge'

export const KNOWLEDGE_ROW_ATTRIBUTE = 'data-knowledge-row'

/** The nearest item in the row above or below; the same item when there is none. */
function verticalNeighbor(items: readonly HTMLElement[], from: number, step: 1 | -1): number {
  const start = items[from].getBoundingClientRect()
  const center = start.left + start.width / 2
  let best = from
  let bestTop = 0
  let bestDistance = Infinity
  for (let index = from + step; index >= 0 && index < items.length; index += step) {
    const rect = items[index].getBoundingClientRect()
    if (step === 1 ? rect.top < start.bottom : rect.bottom > start.top) {
      continue
    }
    if (best !== from && Math.abs(rect.top - bestTop) > 1) {
      break
    }
    const distance = Math.abs(rect.left + rect.width / 2 - center)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
    bestTop = rect.top
  }
  return best
}

function nextIndex(key: string, items: readonly HTMLElement[], index: number): number | null {
  switch (key) {
    case 'ArrowDown':
      return verticalNeighbor(items, index, 1)
    case 'ArrowUp':
      return verticalNeighbor(items, index, -1)
    case 'ArrowRight':
      return Math.min(index + 1, items.length - 1)
    case 'ArrowLeft':
      return Math.max(index - 1, 0)
    case 'Home':
      return 0
    case 'End':
      return items.length - 1
    default:
      return null
  }
}

/** One tab stop for all items, arrow keys between them, and focus on the item a search opened. */
export function useKnowledgeItemFocus(
  shared: readonly KbItem[],
  items: readonly KbItem[],
  highlightId: string | null
): {
  tabStopId: string | null
  gridProps: Pick<React.ComponentProps<'div'>, 'ref' | 'onKeyDown' | 'onFocus'>
} {
  const gridRef = useRef<HTMLDivElement>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const has = (id: string): boolean => [shared, items].some((all) => all.some((x) => x.id === id))
  const tabStopId =
    (focusedId && has(focusedId) ? focusedId : null) ??
    highlightId ??
    shared[0]?.id ??
    items[0]?.id ??
    null

  useEffect(() => {
    if (!highlightId) {
      return
    }
    const element = gridRef.current?.querySelector<HTMLElement>(
      `[${KNOWLEDGE_ROW_ATTRIBUTE}="${CSS.escape(highlightId)}"]`
    )
    element?.scrollIntoView({ block: 'nearest' })
    element?.focus({ preventScroll: true })
  }, [highlightId])

  return {
    tabStopId,
    gridProps: {
      ref: gridRef,
      onKeyDown: (event) => {
        const target = event.target
        if (!(target instanceof HTMLElement) || !target.hasAttribute(KNOWLEDGE_ROW_ATTRIBUTE)) {
          return
        }
        const elements = Array.from(
          gridRef.current?.querySelectorAll<HTMLElement>(`[${KNOWLEDGE_ROW_ATTRIBUTE}]`) ?? []
        )
        const index = elements.indexOf(target)
        const next = index === -1 ? null : nextIndex(event.key, elements, index)
        if (next !== null) {
          event.preventDefault()
          elements[next]?.focus()
        }
      },
      onFocus: (event) => {
        const id =
          event.target instanceof HTMLElement
            ? event.target.getAttribute(KNOWLEDGE_ROW_ATTRIBUTE)
            : null
        if (id) {
          setFocusedId(id)
        }
      }
    }
  }
}
