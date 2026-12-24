import { defineFixture } from '../../component-fixtures/component-fixture'
import type {
  OctotekWorkspace,
  OctotekWorkspacesStatus
} from '../../../../shared/octotek/workspaces'
import { OctotekWorkspaceSection } from '../settings/accounts/orca/OctotekWorkspaceSection'
import { OctotekWorkspacePill } from './OctotekWorkspacePill'

const PERSONAL: OctotekWorkspace = {
  id: 'usr_1',
  kind: 'personal',
  name: 'Personal',
  slug: null,
  role: 'owner',
  status: 'active',
  planName: 'Individual'
}
const HARBOR: OctotekWorkspace = {
  id: 'org_harbor',
  kind: 'team',
  name: 'Harbor Dental Group',
  slug: 'harbor-dental',
  role: 'admin',
  status: 'active',
  planName: 'Team'
}
const PAUSED: OctotekWorkspace = {
  id: 'org_paused',
  kind: 'team',
  name: 'Northside Clinics',
  slug: 'northside',
  role: 'member',
  status: 'suspended',
  planName: 'Team'
}

function stub(workspaces: OctotekWorkspace[], activeId: string): () => void {
  return () => {
    let status: OctotekWorkspacesStatus = {
      available: true,
      signedIn: true,
      loading: false,
      outcome: 'loaded',
      workspaces,
      activeWorkspaceId: activeId,
      activeWorkspace: workspaces.find((workspace) => workspace.id === activeId) ?? null,
      lastLoadedAt: 1
    }
    const api = window.api.orcaProfiles
    Reflect.set(api, 'octotekWorkspacesStatus', async () => status)
    Reflect.set(api, 'octotekWorkspacesRefresh', async () => status)
    Reflect.set(api, 'octotekWorkspacesOpenConsole', async () => status)
    Reflect.set(api, 'octotekWorkspacesSelect', async (id: string) => {
      status = {
        ...status,
        activeWorkspaceId: id,
        activeWorkspace: workspaces.find((workspace) => workspace.id === id) ?? null
      }
      return status
    })
    Reflect.set(api, 'onOctotekWorkspacesStatusChanged', () => () => {})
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

export const settingsWithCompanies = defineFixture({
  width: 720,
  store: SIGNED_IN,
  setup: stub([PERSONAL, HARBOR, PAUSED], 'org_harbor'),
  render: () => (
    <div className="bg-background p-6">
      <OctotekWorkspaceSection />
    </div>
  )
})

export const settingsPersonalOnly = defineFixture({
  width: 720,
  store: SIGNED_IN,
  setup: stub([PERSONAL], 'usr_1'),
  render: () => (
    <div className="bg-background p-6">
      <OctotekWorkspaceSection />
    </div>
  )
})

export const sidebarPillOpen = defineFixture({
  width: 320,
  store: SIGNED_IN,
  setup: stub([PERSONAL, HARBOR, PAUSED], 'org_harbor'),
  interact: async (frame) => {
    frame
      .querySelector('button')
      ?.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
      )
    await new Promise((resolve) => setTimeout(resolve, 300))
  },
  render: () => (
    <div className="flex h-72 items-end bg-background p-3">
      <OctotekWorkspacePill />
    </div>
  )
})
