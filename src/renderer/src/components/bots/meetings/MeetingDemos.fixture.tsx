// The Live demos section: the app's own browser and Chrome, two prepared demos; and one demo being edited.
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { mascotAvatar } from '../../../../../shared/bot-avatar'
import type { Bot } from '../../../../../shared/bot-types'
import type { DemoPlan } from '../../../../../shared/octotek/meeting-demos'
import { MeetingDemos } from './MeetingDemos'

const now = Date.now()
const nova: Bot = { ...fixtureCos, id: 'bot-nova', name: 'Nova', avatar: mascotAvatar('D1') }

const plans: DemoPlan[] = [
  {
    id: 'dashboard-tour',
    title: 'Dashboard tour',
    summary: 'When someone asks how the reporting dashboard works',
    url: 'https://app.acme.dev/dashboard',
    allow: ['docs.acme.dev'],
    scenes: [
      { kind: 'title', title: 'Acme reporting', subtitle: 'From raw data to a shared report' }
    ],
    talkingPoints:
      'Start on the overview, open the sales report, filter it to Europe, then show how to share it. Do not open billing.',
    updatedAt: now
  },
  {
    id: 'api-keys',
    title: 'Creating an API key',
    summary: 'For developers asking how to get started with the API',
    url: 'https://app.acme.dev/settings/api',
    scenes: [],
    talkingPoints: 'Never create a real key. Show where keys live and how scopes work.',
    updatedAt: now
  }
]

function setup(): void {
  Reflect.set(window.api, 'orcaProfiles', {
    ...window.api.orcaProfiles,
    meetingBrowsers: async () => ({
      ok: true,
      value: [
        {
          device: 'd0',
          name: 'Pintella™ on Mac',
          addedAt: now,
          online: true,
          app: true,
          here: true
        },
        { device: 'd1', name: 'Chrome on Mac', addedAt: now, online: false }
      ]
    }),
    appMeetingBrowser: async () => ({ ok: true, value: { on: true, profileId: 'default' } }),
    demoPlans: async () => ({ ok: true, value: plans })
  })
}

const render = (): React.JSX.Element => (
  <div className="bg-sidebar p-3">
    <MeetingDemos bot={nova} onRehearse={() => undefined} />
  </div>
)

export const list = defineFixture({ width: 340, setup, render })

export const editor = defineFixture({
  width: 340,
  setup,
  render,
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    frame.querySelector<HTMLButtonElement>('button[aria-label="Edit demo"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
})
