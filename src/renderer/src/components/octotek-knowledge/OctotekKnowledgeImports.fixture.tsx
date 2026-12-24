import React from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { KnowledgeImportDialog } from './KnowledgeImportDialog'
import { KnowledgeImportJobDialog } from './KnowledgeImportJobDialog'
import { KnowledgeMoveDialog } from './KnowledgeMoveDialog'
import KnowledgePage from './KnowledgePage'
import { KnowledgeRecentImportsDialog } from './KnowledgeRecentImportsDialog'
import { KnowledgeShareDialog } from './KnowledgeShareDialog'
import { crumbOf } from './knowledge-client'
import { OPERATIONS, OPERATIONS_ROWS, ORG_STATUS } from './knowledge-fixture-data'
import { IN_OPERATIONS_START, SIGNED_IN, ok, settle, stub } from './knowledge-fixture-stub'
import {
  ACCESS_WITH_GROUPS,
  IMPORT_JOB_DONE,
  IMPORT_JOB_RUNNING,
  IMPORT_PREVIEW_ALL_THERE,
  IMPORT_REPORT,
  MOVE_PREVIEW_WITH_GROUPS
} from './knowledge-import-fixture-data'

const ORG = 'Harbor Dental Group'
const SOURCE = { path: '/files/Policies 2026', kind: 'folder' as const, name: 'Policies 2026' }
const nothing = (): void => {}

function Backdrop({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="h-[660px] bg-background">{children}</div>
}

function Frame({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex h-[640px] bg-worktree-sidebar">
      <div className="w-10 shrink-0 border-r border-worktree-sidebar-border" />
      {children}
    </div>
  )
}

const press = (element: Element | null | undefined): void => {
  element?.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
  )
}

const withGroups = stub({
  status: ORG_STATUS,
  overrides: { access: () => ok(ACCESS_WITH_GROUPS) }
})

export const shareWithGroups = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: withGroups,
  interact: settle,
  render: () => (
    <Backdrop>
      <KnowledgeShareDialog
        scope="organization"
        item={OPERATIONS_ROWS[1]}
        orgName={ORG}
        groups={{ canManage: true }}
        onChanged={nothing}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const shareGroupPicker = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: withGroups,
  interact: async () => {
    await settle()
    document.querySelector<HTMLElement>('[role="dialog"] [role="combobox"]')?.click()
    await settle()
  },
  render: () => (
    <Backdrop>
      <KnowledgeShareDialog
        scope="organization"
        item={OPERATIONS_ROWS[1]}
        orgName={ORG}
        groups={{ canManage: false }}
        onChanged={nothing}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const movePreviewWithGroups = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({
    status: ORG_STATUS,
    overrides: { previewMove: () => ok(MOVE_PREVIEW_WITH_GROUPS) }
  }),
  interact: async () => {
    await settle()
    const dialog = document.querySelector('[role="dialog"]')
    dialog?.querySelectorAll<HTMLElement>('ul button')[1]?.click()
    await settle()
    const buttons = Array.from(dialog?.querySelectorAll<HTMLElement>('button') ?? [])
    buttons.find((button) => button.textContent === 'Move here')?.click()
    await settle()
  },
  render: () => (
    <Backdrop>
      <KnowledgeMoveDialog
        scope="organization"
        item={OPERATIONS_ROWS[2]}
        orgName={ORG}
        onMoved={nothing}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const importPreview = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <Backdrop>
      <KnowledgeImportDialog
        scope="organization"
        source={SOURCE}
        target={crumbOf(OPERATIONS)}
        orgName={ORG}
        personal={false}
        onStarted={nothing}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const importTooBig = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({
    status: ORG_STATUS,
    overrides: { importPlan: async () => ({ ok: false, error: 'import_too_many_files' }) }
  }),
  interact: settle,
  render: () => (
    <Backdrop>
      <KnowledgeImportDialog
        scope="organization"
        source={SOURCE}
        target={crumbOf(OPERATIONS)}
        orgName={ORG}
        personal={false}
        onStarted={nothing}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const importAllThere = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({
    status: ORG_STATUS,
    overrides: { importPlan: async () => ok(IMPORT_PREVIEW_ALL_THERE) }
  }),
  interact: settle,
  render: () => (
    <Backdrop>
      <KnowledgeImportDialog
        scope="organization"
        source={SOURCE}
        target={crumbOf(OPERATIONS)}
        orgName={ORG}
        personal={false}
        onStarted={nothing}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const importCanceling = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <Backdrop>
      <KnowledgeImportJobDialog
        job={{ ...IMPORT_JOB_RUNNING, canceling: true }}
        onCancel={nothing}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const importProgress = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <Backdrop>
      <KnowledgeImportJobDialog job={IMPORT_JOB_RUNNING} onCancel={nothing} onClose={nothing} />
    </Backdrop>
  )
})

export const importReport = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <Backdrop>
      <KnowledgeImportJobDialog
        job={IMPORT_JOB_DONE}
        report={IMPORT_REPORT}
        onCancel={nothing}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const recentImports = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: settle,
  render: () => (
    <Backdrop>
      <KnowledgeRecentImportsDialog scope="organization" onClose={nothing} />
    </Backdrop>
  )
})

export const recentImportReport = defineFixture({
  width: 900,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: async () => {
    await settle()
    document.querySelector<HTMLElement>('[role="dialog"] ul button')?.click()
    await settle()
  },
  render: () => (
    <Backdrop>
      <KnowledgeRecentImportsDialog scope="organization" onClose={nothing} />
    </Backdrop>
  )
})

export const pageWithRunningImport = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({
    status: ORG_STATUS,
    overrides: {
      importJobs: async () => [IMPORT_JOB_RUNNING, { ...IMPORT_JOB_DONE, jobId: 'done' }]
    }
  }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS_START} />
    </Frame>
  )
})

export const pageNarrowWithImport = defineFixture({
  width: 560,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS, overrides: { importJobs: async () => [IMPORT_JOB_RUNNING] } }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS_START} />
    </Frame>
  )
})

export const importMenu = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: ORG_STATUS }),
  interact: async (frame) => {
    await settle()
    press(frame.querySelector('[data-knowledge-import]'))
    await settle()
  },
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS_START} />
    </Frame>
  )
})

export const olderService = defineFixture({
  width: 1180,
  store: SIGNED_IN,
  setup: stub({ status: { ...ORG_STATUS, features: undefined } }),
  interact: settle,
  render: () => (
    <Frame>
      <KnowledgePage start={IN_OPERATIONS_START} />
    </Frame>
  )
})
