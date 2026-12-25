import { useRef } from 'react'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { RailPage } from '@/components/rail-page/RailPage'
import { RailPageHeader } from '@/components/rail-page/RailPageHeader'
import { saveItemLayout, type ItemLayout } from '@/components/item-grid/use-item-layout'
import { ArtifactCollection } from './ArtifactCollection'
import { stubArtifactPictures } from './artifact-picture-fixture'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

function artifact(
  slug: string,
  fileName: string,
  type: 'text/html' | 'text/markdown',
  byteSize: number,
  updatedAgoMs: number,
  expiresInMs: number
): ArtifactListItem {
  const now = Date.now()
  return {
    shareUrl: `https://example.com/a/${slug}`,
    artifact: {
      version: 1,
      slug,
      title: null,
      originalFileName: fileName,
      sourceContentType: type,
      renderedContentType: 'text/html',
      createdAt: new Date(now - updatedAgoMs - DAY_MS).toISOString(),
      updatedAt: new Date(now - updatedAgoMs).toISOString(),
      expiresAt: new Date(now + expiresInMs).toISOString(),
      byteSize,
      deletedAt: null
    }
  }
}

const ARTIFACTS: readonly ArtifactListItem[] = [
  artifact('a1', 'product-roadmap_2027.md', 'text/markdown', 4_812, 2 * HOUR_MS, 29 * DAY_MS),
  artifact('a2', 'pricing-page-v3.html', 'text/html', 18_406, 5 * HOUR_MS, 4 * DAY_MS),
  artifact('a3', 'onboarding-checklist.md', 'text/markdown', 2_190, 2 * DAY_MS, 25 * DAY_MS),
  artifact('a4', 'release-notes-1.4.2.md', 'text/markdown', 7_604, 4 * DAY_MS, 6 * DAY_MS),
  artifact('a5', 'q4-sales_dashboard.html', 'text/html', 96_120, 12 * DAY_MS, 18 * DAY_MS),
  artifact('a6', 'kickoff-agenda.md', 'text/markdown', 1_024, 40 * DAY_MS, -DAY_MS)
]

const NO_SLUGS: ReadonlySet<string> = new Set()
/** The rows a running fixture delete is working through. */
const BUSY_SLUGS: ReadonlySet<string> = new Set(['a2', 'a3', 'a4'])

function Scene({
  deleteBusy = false,
  height = 460
}: {
  deleteBusy?: boolean
  height?: number
}): React.JSX.Element {
  const clearSelectionRef = useRef<(() => boolean) | null>(null)
  const filterButtonRef = useRef<HTMLButtonElement>(null)
  return (
    <div style={{ height }} className="flex">
      <RailPage as="main">
        <RailPageHeader title="Artifacts" count={ARTIFACTS.length} />
        <ArtifactCollection
          artifacts={ARTIFACTS}
          deleteBusy={deleteBusy}
          deletingSlugs={deleteBusy ? BUSY_SLUGS : NO_SLUGS}
          filterButtonRef={filterButtonRef}
          restoreFocus={() => {}}
          selectedSlug={null}
          selectArtifact={() => {}}
          deleteArtifacts={async () => false}
          clearSelectionRef={clearSelectionRef}
          hasMore={false}
          loading={false}
          loadingMore={false}
          loadMore={() => {}}
        />
      </RailPage>
    </div>
  )
}

/** The layout is kept in the browser, so each fixture sets its own. */
const inLayout = (layout: ItemLayout) => (): void => {
  saveItemLayout('artifacts', layout)
  stubArtifactPictures()
}

const settle = (ms = 250): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function pointerDown(element: Element | null | undefined): void {
  element?.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
  )
}

function menuItem(label: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>('[role^="menuitem"]')).find((item) =>
    item.textContent?.trim().startsWith(label)
  )
}

async function openFilterSubmenu(frame: HTMLElement, label: string): Promise<void> {
  pointerDown(frame.querySelector('[data-rail-page-filter]'))
  await settle()
  const trigger = menuItem(label)
  trigger?.focus()
  trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  await settle()
}

async function checkType(frame: HTMLElement, typeLabel: string): Promise<void> {
  await openFilterSubmenu(frame, 'Type')
  menuItem(typeLabel)?.click()
  await settle()
}

function closeMenus(): void {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  )
}

function rowCheckbox(frame: HTMLElement, index: number): HTMLElement | undefined {
  // The header's Select all is the first checkbox.
  return Array.from(frame.querySelectorAll<HTMLElement>('[data-slot="checkbox"]'))[index + 1]
}

export const wide = defineFixture({ width: 960, setup: inLayout('list'), render: () => <Scene /> })

export const narrow = defineFixture({
  width: 420,
  setup: inLayout('list'),
  render: () => <Scene />
})

export const filterMenuOpen = defineFixture({
  width: 960,
  setup: inLayout('list'),
  render: () => <Scene />,
  interact: (frame) => openFilterSubmenu(frame, 'Type')
})

export const filterChips = defineFixture({
  width: 960,
  setup: inLayout('list'),
  render: () => <Scene />,
  interact: async (frame) => {
    await checkType(frame, 'Markdown')
    closeMenus()
    await settle()
    await openFilterSubmenu(frame, 'Updated')
    menuItem('Past 30 days')?.click()
    await settle()
  }
})

export const filterChipsNarrow = defineFixture({
  width: 420,
  setup: inLayout('list'),
  render: () => <Scene />,
  interact: async (frame) => {
    await checkType(frame, 'Markdown')
    closeMenus()
    await settle()
  }
})

export const sortedByName = defineFixture({
  width: 960,
  setup: inLayout('list'),
  render: () => <Scene />,
  interact: async (frame) => {
    Array.from(frame.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'Name')
      ?.click()
    await settle()
  }
})

export const selection = defineFixture({
  width: 960,
  setup: inLayout('list'),
  render: () => <Scene />,
  interact: async (frame) => {
    rowCheckbox(frame, 1)?.click()
    await settle(50)
    rowCheckbox(frame, 3)?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    await settle()
  }
})

export const selectionNarrow = defineFixture({
  width: 420,
  setup: inLayout('list'),
  render: () => <Scene />,
  interact: async (frame) => {
    rowCheckbox(frame, 0)?.click()
    await settle(50)
    rowCheckbox(frame, 2)?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    await settle()
  }
})

/** A delete is running: the bar's Delete is dimmed (aria-disabled, keeps focus) until it settles. */
export const selectionDeleteBusy = defineFixture({
  width: 960,
  setup: inLayout('list'),
  render: () => <Scene deleteBusy />,
  interact: async (frame) => {
    rowCheckbox(frame, 1)?.click()
    await settle(50)
    rowCheckbox(frame, 3)?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    await settle()
  }
})

/** While a delete runs, a row's menu offers Delete disabled: one delete operation at a time. */
export const rowMenuDeleteBusy = defineFixture({
  width: 960,
  setup: inLayout('list'),
  render: () => <Scene deleteBusy />,
  interact: async (frame) => {
    pointerDown(frame.querySelector('[aria-label="Artifact actions"]'))
    await settle()
  }
})

/** HTML that has expired: no sample matches, so the empty line and its Clear filters show. */
export const emptyResult = defineFixture({
  width: 960,
  setup: inLayout('list'),
  render: () => <Scene />,
  interact: async (frame) => {
    await openFilterSubmenu(frame, 'Expires')
    menuItem('Expired')?.click()
    await settle()
    closeMenus()
    await settle()
    await checkType(frame, 'HTML')
    closeMenus()
    await settle()
  }
})

export const grid = defineFixture({
  width: 1180,
  setup: inLayout('grid'),
  render: () => <Scene height={640} />,
  interact: () => settle()
})

export const gridNarrow = defineFixture({
  width: 420,
  setup: inLayout('grid'),
  render: () => <Scene height={640} />,
  interact: () => settle()
})

export const gridSelection = defineFixture({
  width: 1180,
  setup: inLayout('grid'),
  render: () => <Scene height={640} />,
  interact: async (frame) => {
    const boxes = frame.querySelectorAll<HTMLElement>('[data-artifact-card] [data-slot="checkbox"]')
    boxes[0]?.click()
    await settle(50)
    boxes[2]?.click()
    await settle()
  }
})

export const gridSortMenu = defineFixture({
  width: 1180,
  setup: inLayout('grid'),
  render: () => <Scene height={640} />,
  interact: async (frame) => {
    pointerDown(frame.querySelector('[aria-label="Sort"]'))
    await settle()
  }
})
