import { defineFixture } from '../../component-fixtures/component-fixture'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import { BotRow } from './sidebar/rows/BotRow'
import { BotRoleInlineEdit } from './BotRoleBadge'

function bot(id: string, name: string, avatar: string, fields: Partial<Bot> = {}): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    avatar: `mascot:${avatar}`,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `chat-${id}`,
    createdAt: 1,
    updatedAt: 1,
    ...fields
  }
}

const SOULS: Record<string, string> = {
  crm: 'Plans how OctoCRM grows: positioning, pricing and the roadmap for the next quarter.',
  enroll: 'Builds and fixes the OctoEnroll app: reviews pull requests, fixes bugs and deploys.',
  desk: 'Resets passwords, sets up laptops and VPN access for new staff.',
  leads: 'Finds new leads, writes outreach and keeps the CRM pipeline clean.',
  inbox: 'Keeps my calendar and inbox in order and sends meeting reminders.',
  blog: 'Writes blog posts and social content in our brand voice.',
  books: 'Sends invoices, tracks expenses and runs payroll.',
  design: 'Makes mockups in Figma and keeps the UI consistent.'
}

const BOTS = [
  bot('crm', 'OctoCRM Strategist', 'A1'),
  bot('enroll', 'OctoEnroll Engineer', 'B1'),
  bot('desk', 'IT Help Desk', 'G1'),
  bot('leads', 'Nova', 'D1'),
  bot('inbox', 'Mochi', 'Q1'),
  bot('blog', 'Echo', 'T1', { role: 'Content Lead' }),
  bot('books', 'Miso', 'H1'),
  bot('design', 'Kiki', 'J1', { roleColor: 'pink' })
]

function stubSoulFiles(): void {
  const fs = window.api.fs
  const soul = (path: string) => SOULS[path.split('/').at(-2) ?? '']
  Reflect.set(window.api, 'fs', {
    ...fs,
    readFile: (args: Parameters<typeof fs.readFile>[0]) =>
      soul(args.filePath)
        ? Promise.resolve({ content: `# Bot\n\n${soul(args.filePath)}\n`, isBinary: false })
        : fs.readFile(args)
  })
}

export const sidebar = defineFixture({
  width: 300,
  setup: () => {
    publishBots(BOTS, { threadReplies: false, webhooks: undefined, waits: {} })
    stubSoulFiles()
  },
  render: () => (
    <ConfirmationDialogProvider>
      <div className="bg-background p-3">
        <div className="flex flex-col rounded-lg border border-border bg-worktree-sidebar py-1 pr-1.5 text-worktree-sidebar-foreground">
          {BOTS.map((owner) => (
            <BotRow
              key={owner.id}
              bot={owner}
              home={makeFolderWorkspace({
                id: owner.folderWorkspaceId,
                name: owner.name,
                folderPath: `/bots/${owner.folder}`
              })}
              isActive={owner.id === 'leads'}
              onOpen={() => {}}
            />
          ))}
        </div>
      </div>
    </ConfirmationDialogProvider>
  )
})

export const colorPicker = defineFixture({
  width: 360,
  setup: () => {
    publishBots(BOTS, { threadReplies: false, webhooks: undefined, waits: {} })
    stubSoulFiles()
  },
  render: () => (
    <div className="bg-background p-3 pb-28">
      <div className="flex items-center gap-1.5 rounded-[10px] bg-foreground/[0.035] p-3">
        <span className="text-sm font-semibold">Echo</span>
        <BotRoleInlineEdit bot={BOTS[5]} update={async () => null} />
      </div>
    </div>
  ),
  interact: async (frame) => {
    frame.querySelector<HTMLButtonElement>('button[aria-label="Badge color"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
})
