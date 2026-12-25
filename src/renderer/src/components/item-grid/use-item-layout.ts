import { useCallback, useState } from 'react'

export type ItemLayout = 'list' | 'grid'
export type ItemLayoutPage = 'artifacts' | 'knowledge'

const keyOf = (page: ItemLayoutPage): string => `pintella.itemLayout.${page}`

export function readItemLayout(page: ItemLayoutPage): ItemLayout {
  try {
    return window.localStorage.getItem(keyOf(page)) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

export function saveItemLayout(page: ItemLayoutPage, layout: ItemLayout): void {
  try {
    window.localStorage.setItem(keyOf(page), layout)
  } catch {
    // Without storage the choice lasts until the page closes.
  }
}

/** List or grid for one page, remembered on this computer. */
export function useItemLayout(page: ItemLayoutPage): [ItemLayout, (layout: ItemLayout) => void] {
  const [layout, setLayout] = useState(() => readItemLayout(page))
  const choose = useCallback(
    (next: ItemLayout): void => {
      saveItemLayout(page, next)
      setLayout(next)
    },
    [page]
  )
  return [layout, choose]
}
