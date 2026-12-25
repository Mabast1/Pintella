import React from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import KnowledgePage from './KnowledgePage'
import { KnowledgeShareDialog } from './KnowledgeShareDialog'
import { DEPARTMENTS, OPERATIONS_ROWS, ORG_STATUS } from './knowledge-fixture-data'
import {
  IN_OPERATIONS_START,
  SIGNED_IN,
  never,
  ok,
  refuse,
  settle,
  stub
} from './knowledge-fixture-stub'

function Frame({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex h-[640px] bg-worktree-sidebar">
      <div className="w-10 shrink-0 border-r border-worktree-sidebar-border" />
      {children}
    </div>
  )
}

const IN_OPERATIONS = IN_OPERATIONS_START

export const browse = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS} />
    </Frame>
  )
})

export const topLevel = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage />
    </Frame>
  )
})

export const narrow = defineFixture({
  width: 560,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS} />
    </Frame>
  )
})

export const gridFolder = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS, layout: 'grid' }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS} />
    </Frame>
  )
})

export const gridTop = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS, layout: 'grid' }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage />
    </Frame>
  )
})

export const gridNarrow = defineFixture({
  width: 560,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS, layout: 'grid' }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS} />
    </Frame>
  )
})

export const gridLoading = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS, layout: 'grid', overrides: { list: () => never() } }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage />
    </Frame>
  )
})

export const rowMenu = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: async (frame) => {
    await settle()
    frame
      .querySelectorAll<HTMLElement>('[data-knowledge-row] button')[2]
      ?.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
      )
    await settle()
  },
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS} />
    </Frame>
  )
})

export const emptyFolder = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS, rows: (parentId) => (parentId === null ? DEPARTMENTS : []) }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS} />
    </Frame>
  )
})

export const trash = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({
    status: ORG_STATUS,
    rows: () =>
      OPERATIONS_ROWS.slice(1, 4).map((row) => ({ ...row, trashedAt: '2026-12-20T10:00:00Z' }))
  }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={{ trashed: true }} />
    </Frame>
  )
})

export const trashEmpty = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS, rows: () => [] }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={{ trashed: true }} />
    </Frame>
  )
})

export const searchResults = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: async () => {
    await settle()
    await settle()
  },
  render: () => (
    <Frame>
      <KnowledgePage start={{ query: 'parental leave' }} />
    </Frame>
  )
})

export const searchEmpty = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({
    status: ORG_STATUS,
    overrides: { search: () => ok({ results: [], keywordsOnly: false }) }
  }),
  interact: async () => {
    await settle()
    await settle()
  },
  render: () => (
    <Frame>
      <KnowledgePage start={{ query: 'sabbatical' }} />
    </Frame>
  )
})

export const shareDialog = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <div className="h-[620px] bg-background">
      <KnowledgeShareDialog
        scope="organization"
        item={OPERATIONS_ROWS[1]}
        orgName="Harbor Dental Group"
        onChanged={() => {}}
        onClose={() => {}}
      />
    </div>
  )
})

const MB = 1024 * 1024
const PICKED = [
  {
    path: '/files/Infection control policy.pdf',
    name: 'Infection control policy.pdf',
    bytes: 3 * MB
  },
  {
    path: '/files/Employee handbook 2026.pdf',
    name: 'Employee handbook 2026.pdf',
    bytes: 2.4 * MB
  },
  {
    path: '/files/Hygiene recall script.docx',
    name: 'Hygiene recall script.docx',
    bytes: 0.3 * MB
  },
  { path: '/files/Fee schedule 2027.xlsx', name: 'Fee schedule 2027.xlsx', bytes: 0.2 * MB },
  { path: '/files/Team photo.png', name: 'Team photo.png', bytes: 4 * MB },
  { path: '/files/Training video notes.pdf', name: 'Training video notes.pdf', bytes: 31 * MB },
  { path: '/files/Lab price list.csv', name: 'Lab price list.csv', bytes: 0.1 * MB }
]

export const uploadInProgress = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({
    status: ORG_STATUS,
    overrides: {
      chooseFiles: async () => PICKED,
      upload: (_scope, _target, path) =>
        path.includes('Infection')
          ? ok({
              item: OPERATIONS_ROWS[3],
              version: { ...OPERATIONS_ROWS[3].file!, status: 'queued' as const }
            })
          : path.includes('handbook')
            ? refuse('duplicate_file')()
            : never()
    }
  }),
  interact: async (frame) => {
    await settle()
    frame.querySelector<HTMLElement>('[data-rail-page-primary]')?.click()
    await settle()
  },
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS} />
    </Frame>
  )
})

export const privateLibrary = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage startScope="private" />
    </Frame>
  )
})

export const signedOut = defineFixture({
  width: 1180,
  setup: stub({ status: { ...ORG_STATUS, available: false, signedIn: false } }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage />
    </Frame>
  )
})

export const notAvailable = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: { ...ORG_STATUS, available: false } }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage />
    </Frame>
  )
})

export const offline = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS, listError: 'network_error' }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage />
    </Frame>
  )
})

export const suspended = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS, listError: 'org_suspended' }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage />
    </Frame>
  )
})
