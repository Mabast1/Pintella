import React from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { KbItem, KbStatus } from '../../../../shared/octotek/knowledge'
import type { OctotekKnowledgeApi } from '../../../../shared/octotek/knowledge-bridge'
import KnowledgePage from './KnowledgePage'
import { KnowledgeShareDialog } from './KnowledgeShareDialog'
import { crumbOf } from './knowledge-client'
import {
  ACCESS,
  DEPARTMENTS,
  LIBRARY_ROWS,
  OPERATIONS,
  OPERATIONS_ROWS,
  ORG_STATUS,
  PEOPLE,
  PERSONAL_STATUS,
  SEARCH_RESULTS,
  SHARED_WITH_ME,
  USAGE
} from './knowledge-fixture-data'

const ok = <T,>(value: T): Promise<{ ok: true; value: T }> => Promise.resolve({ ok: true, value })
const refuse = (error: string) => (): Promise<{ ok: false; error: string }> =>
  Promise.resolve({ ok: false, error })
const never = <T,>(): Promise<T> => new Promise<T>(() => {})

type Canned = {
  status: KbStatus
  rows?: (parentId: string | null, trashed: boolean) => KbItem[]
  listError?: string
  overrides?: Partial<OctotekKnowledgeApi>
}

function stub({ status, rows, listError, overrides }: Canned): () => void {
  return () => {
    const answer = (parentId: string | null, trashed: boolean): KbItem[] =>
      rows ? rows(parentId, trashed) : parentId === null ? DEPARTMENTS : OPERATIONS_ROWS
    const api: OctotekKnowledgeApi = {
      status: async (scope) => (scope === 'private' ? PERSONAL_STATUS : status),
      list: (scope, options) =>
        listError
          ? refuse(listError)()
          : ok(
              scope === 'private' || status.personal
                ? options.parentId === null && !options.trashed
                  ? LIBRARY_ROWS
                  : []
                : answer(options.parentId, options.trashed === true)
            ),
      sharedWithMe: (scope) => ok(scope === 'private' || status.personal ? [] : SHARED_WITH_ME),
      usage: () => ok(USAGE),
      get: (_scope, itemId) => {
        const found = [...DEPARTMENTS, ...OPERATIONS_ROWS].find((row) => row.id === itemId)
        return found ? ok(found) : refuse('item_not_found')()
      },
      createFolder: refuse('forbidden'),
      rename: refuse('forbidden'),
      previewMove: refuse('forbidden'),
      move: refuse('forbidden'),
      trash: refuse('forbidden'),
      restore: refuse('forbidden'),
      remove: refuse('forbidden'),
      access: () => ok(ACCESS),
      share: () => ok(ACCESS),
      unshare: () => ok(ACCESS),
      restrict: () => ok(ACCESS),
      inherit: () => ok(ACCESS),
      people: () => ok(PEOPLE),
      search: () => ok({ results: SEARCH_RESULTS, keywordsOnly: true }),
      chooseFiles: async () => [],
      upload: refuse('forbidden'),
      download: refuse('canceled'),
      ...overrides
    }
    Reflect.set(window.api.orcaProfiles, 'octotekKnowledge', api)
    Reflect.set(window.api.orcaProfiles, 'onOctotekWorkspacesStatusChanged', () => () => {})
  }
}

const SIGNED_IN = {
  orcaProfileAuthStatus: {
    activeProfileId: 'local-default',
    configured: true,
    state: 'connected' as const,
    persistence: 'encrypted' as const,
    cloud: { cloudProfileId: 'usr_1', userId: 'usr_1', email: 'sam@example.com', linkedAt: 1 }
  }
}

function Frame({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex h-[640px] bg-worktree-sidebar">
      <div className="w-10 shrink-0 border-r border-worktree-sidebar-border" />
      {children}
    </div>
  )
}

const IN_OPERATIONS = { trail: [crumbOf(OPERATIONS)] }
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400))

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
