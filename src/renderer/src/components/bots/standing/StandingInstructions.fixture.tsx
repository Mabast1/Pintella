import { defineFixture } from '../../../component-fixtures/component-fixture'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import type { StandingInstruction } from '../../../../../shared/bots/standing-instruction'
import type { StandingLogEntry } from '../../../../../shared/bots/standing-instruction-log-entry'
import type { StandingProposalView } from '../../../../../shared/bots/standing-instruction-proposal'
import type { StandingListView } from '../../../../../shared/bots/standing-instruction-view'
import { BotStandingSettingsView } from '../../settings/bots/BotStandingSettings'
import { StandingInstructionDialog } from './StandingInstructionDialog'
import { StandingInstructionCardView } from './StandingInstructionCard'
import { StandingSectionView } from './StandingSection'
import { StandingWaitingSectionView } from './StandingWaitingSection'

const now = Date.now()

const TERMS: Pick<StandingInstruction, 'name' | 'words' | 'watch' | 'reads' | 'steps'> = {
  name: 'Customer questions to Notion',
  words:
    'When a customer emails me a question, add it to our Questions list in Notion and draft a reply.',
  watch: {
    kind: 'event',
    triggers: [
      {
        id: 't1',
        source: 'gmail',
        event: 'new_email',
        account: 'sam@example.com',
        from: ['@acme.com'],
        subjectContains: 'question'
      }
    ]
  },
  reads: [
    {
      id: 'r1',
      label: 'Read the email',
      target: { via: 'google', operation: 'gmail.read' },
      pinned: { id: '{{event}}' },
      open: []
    }
  ],
  steps: [
    {
      id: 's1',
      label: 'Add a row to the Questions list',
      target: { via: 'mcp', serverId: 'notion', tool: 'create-page', definitionHash: 'h' },
      pinned: { parent: 'Questions' },
      open: ['title', 'content'],
      permission: 'do'
    },
    {
      id: 's2',
      label: 'Reply to the customer',
      target: { via: 'google', operation: 'gmail.send' },
      pinned: {},
      open: ['to', 'subject', 'body'],
      permission: 'do',
      people: ['dana@acme.com']
    }
  ]
}

const proposal = (over: Partial<StandingProposalView['proposal']>): StandingProposalView => ({
  proposal: {
    id: 'p1',
    botId: fixtureCos.id,
    sessionId: 'chat',
    terms: TERMS,
    status: 'open',
    createdAt: now,
    ...over
  },
  keys: over.status ? [] : [{ ref: 'k1', host: 'api.acme.com' }]
})

const entry = (over: Partial<StandingLogEntry>): StandingLogEntry => ({
  at: now - 60_000,
  instructionId: 'i1',
  revision: 1,
  runId: 'run',
  key: 'k1',
  label: 'Reply to the customer',
  by: 'colleague',
  result: 'waiting',
  ...over
})

const LIST: StandingListView = {
  paused: false,
  readable: true,
  instructions: [
    {
      ...TERMS,
      id: 'i1',
      botId: fixtureCos.id,
      automationId: 'a1',
      revision: 1,
      enabled: true,
      trialLeft: 2,
      confirmedAt: now,
      canTry: true
    }
  ],
  waiting: [
    entry({
      cause: 'Email from Dana Reed: Question about the March invoice',
      step: TERMS.steps[1],
      input: {
        to: ['dana@acme.com'],
        subject: 'Re: Question about the March invoice',
        body: 'Hi Dana,\n\nThe March invoice covers the 1st to the 31st. I attached the breakdown.\n\nSam'
      },
      draftRef: 'draft',
      link: 'https://mail.google.com/mail/u/0/#drafts'
    }),
    entry({
      key: 'k2',
      label: 'Add a row to the Questions list',
      cause: 'Email from Dana Reed: Question about the March invoice',
      step: TERMS.steps[0],
      input: { parent: 'Questions', title: 'March invoice dates', content: 'Which days it covers.' }
    })
  ],
  news: [
    entry({
      key: 'n1',
      label: 'Told you',
      result: 'told',
      cause: 'Email from Lee Park',
      summary: 'Lee Park says the checkout page is down and customers can’t pay.'
    }),
    entry({
      key: 'n2',
      stepId: 's1',
      label: 'Add a row to the Questions list',
      input: { parent: 'Questions', title: 'Refund timing' },
      result: 'unknown'
    })
  ],
  recent: [
    entry({
      key: 'k3',
      label: 'Add a row to the Questions list',
      stepId: 's1',
      cause: 'Email from Dana Reed',
      input: { parent: 'Questions', title: 'Refund timing' },
      result: 'done',
      summary: 'Added “Refund timing”.',
      link: 'https://notion.so/x'
    }),
    entry({
      key: 'k4',
      stepId: 's2',
      cause: 'Email from Lee Park',
      input: { to: ['dana@acme.com'], subject: 'Re: Refund timing' },
      result: 'unknown',
      summary: 'There was no clear answer, so it isn’t tried again.'
    })
  ]
}

const done = (): Promise<undefined> => Promise.resolve(undefined)
const cardActions = { onConfirm: done, onDecline: done }

export const card = defineFixture({
  width: 560,
  render: () => (
    <StandingInstructionCardView bot={fixtureCos} view={proposal({})} {...cardActions} />
  )
})

export const cardOnlyTells = defineFixture({
  width: 560,
  render: () => (
    <StandingInstructionCardView
      bot={fixtureCos}
      view={{ ...proposal({ terms: { ...TERMS, steps: [] } }), keys: [] }}
      {...cardActions}
    />
  )
})

export const cardNarrow = defineFixture({
  width: 320,
  render: () => (
    <StandingInstructionCardView bot={fixtureCos} view={proposal({})} {...cardActions} />
  )
})

export const cardConfirmed = defineFixture({
  width: 560,
  render: () => (
    <StandingInstructionCardView
      bot={fixtureCos}
      view={proposal({ status: 'confirmed' })}
      {...cardActions}
    />
  )
})

export const panel = defineFixture({
  width: 340,
  render: () => (
    <div className="bg-sidebar px-2 py-3">
      <StandingWaitingSectionView
        list={LIST}
        onAnswer={() => Promise.resolve({ result: { status: 'done' } })}
        onOpenLink={() => {}}
      />
      <StandingSectionView
        bot={fixtureCos}
        list={LIST}
        actions={{
          choose: done,
          setEnabled: done,
          resumeAll: done,
          tryNow: done,
          remove: done,
          openLink: () => {}
        }}
      />
    </div>
  )
})

export const detail = defineFixture({
  width: 720,
  render: () => (
    <div className="h-[860px]">
      <StandingInstructionDialog
        bot={fixtureCos}
        instruction={LIST.instructions[0]}
        recent={LIST.recent}
        onClose={() => {}}
        onChoose={done}
        onTry={done}
        onRemove={done}
        onOpenLink={() => {}}
      />
    </div>
  )
})

export const settings = defineFixture({
  width: 560,
  render: () => (
    <BotStandingSettingsView bot={fixtureCos} paused={false} hasAny onSetPaused={() => {}} />
  )
})
