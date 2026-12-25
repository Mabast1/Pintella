import React from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import KnowledgePage from './KnowledgePage'
import { KnowledgeDriveDialog } from './KnowledgeDriveDialog'
import { KnowledgeWatchDialog } from './KnowledgeWatchDialog'
import { KnowledgeWatchedDialog } from './KnowledgeWatchedDialog'
import { crumbOf } from './knowledge-client'
import { saveDriveLiveSearch } from './knowledge-drive-preference'
import { OPERATIONS, ORG_STATUS } from './knowledge-fixture-data'
import { IN_OPERATIONS_START, ok, settle, SIGNED_IN, stub } from './knowledge-fixture-stub'
import { DRIVE_ANSWER, DRIVE_FOLDERS, WATCHED_FOLDERS } from './knowledge-watch-fixture-data'

const nothing = (): void => {}
const DRIVE_SOURCE = {
  kind: 'drive' as const,
  folderId: 'folder-Policies-2026',
  account: 'sam@example.com',
  trail: []
}
const base = { width: 900, store: SIGNED_IN, interact: settle }

const Backdrop = ({ children }: { children: React.ReactNode }): React.JSX.Element => (
  <div className="h-[760px] bg-background">{children}</div>
)
const Page = ({ query }: { query?: string }): React.JSX.Element => (
  <div className="flex h-[760px] flex-col bg-background">
    <KnowledgePage start={query ? { query } : IN_OPERATIONS_START} />
  </div>
)

const picker = (
  <Backdrop>
    <KnowledgeDriveDialog
      target={crumbOf(OPERATIONS)}
      liveSearch
      onLiveSearch={nothing}
      onPick={nothing}
      onClose={nothing}
    />
  </Backdrop>
)

export const drivePicker = defineFixture({
  ...base,
  setup: stub({ status: ORG_STATUS, overrides: { driveFolders: () => ok(DRIVE_FOLDERS) } }),
  interact: async () => {
    await settle()
    document.querySelectorAll<HTMLElement>('[role="dialog"] ul button')[3]?.click()
    await settle()
  },
  render: () => picker
})

export const driveNotConnected = defineFixture({
  ...base,
  setup: stub({ status: ORG_STATUS }),
  render: () => picker
})

export const driveGatewayOff = defineFixture({
  ...base,
  setup: stub({
    status: ORG_STATUS,
    overrides: {
      driveFolders: () =>
        ok({ state: 'gateway_off', account: 'sam@example.com', enableUrl: 'https://example.com' })
    }
  }),
  render: () => picker
})

export const watchPreviewDrive = defineFixture({
  ...base,
  setup: stub({ status: ORG_STATUS }),
  render: () => (
    <Backdrop>
      <KnowledgeWatchDialog
        scope="organization"
        source={DRIVE_SOURCE}
        name="Policies 2026"
        target={crumbOf(OPERATIONS)}
        orgName="Harbor Dental"
        personal={false}
        onAdded={nothing}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const watchedFolders = defineFixture({
  ...base,
  setup: stub({ status: ORG_STATUS }),
  render: () => (
    <Backdrop>
      <KnowledgeWatchedDialog
        folders={WATCHED_FOLDERS}
        actions={{ check: nothing, pause: nothing, stop: nothing }}
        onClose={nothing}
      />
    </Backdrop>
  )
})

export const pageWithWaitingFolder = defineFixture({
  ...base,
  width: 1180,
  setup: stub({ status: ORG_STATUS, overrides: { watchedFolders: async () => WATCHED_FOLDERS } }),
  render: () => <Page />
})

export const searchWithDrive = defineFixture({
  ...base,
  width: 1180,
  setup: () => {
    saveDriveLiveSearch(true)
    stub({ status: ORG_STATUS, overrides: { driveSearch: () => ok(DRIVE_ANSWER) } })()
  },
  interact: () => new Promise((resolve) => setTimeout(resolve, 1300)),
  render: () => <Page query="sterilization" />
})
