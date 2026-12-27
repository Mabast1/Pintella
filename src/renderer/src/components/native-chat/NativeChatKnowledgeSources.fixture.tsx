import { structuredAgentSessionStatusBlock } from '../../../../shared/agent-session/view/structured-agent-session-status-block'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../shared/native-chat/native-chat-types'
import {
  knowledgeSourcesNoteBody,
  type KbSourceDocument
} from '../../../../shared/octotek/knowledge-sources'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { buildNativeChatTranscriptSlots } from './conversation/slots/native-chat-transcript-slots'
import { NativeChatKnowledgeSources } from './NativeChatKnowledgeSources'
import { NativeChatTranscriptRowStack } from './viewport/virtualization/NativeChatTranscriptItems'

const source = (
  title: string,
  path: string[],
  places: [heading: string | null, from: number | null, to?: number][] = []
): KbSourceDocument => ({
  orgId: 'fixture',
  scope: 'organization',
  itemId: title,
  title,
  path,
  passages: places.map(([heading, pageFrom, to], chunkIndex) => ({
    chunkIndex,
    heading,
    pageFrom,
    pageTo: to ?? pageFrom
  }))
})

const LEAVE = source('Leave policy.pdf', ['HR', 'Policies'], [['Parental leave', 4]])
const MANY = [
  source(
    'Leave policy.pdf',
    ['HR', 'Policies'],
    [
      ['Parental leave', 4],
      ['Part-time staff', 6, 7]
    ]
  ),
  source('Headcount 2026.xlsx', ['HR', 'Planning']),
  source('Benefits overview.pptx', ['HR'], [['Family benefits', 9]]),
  source('Onboarding checklist.docx', ['HR', 'Onboarding']),
  source('Remote work.md', ['HR', 'Policies']),
  source('Holiday calendar.csv', ['HR']),
  source('Travel rules.html', ['Operations'])
]
const LONG = [
  source(
    'Northwind Traders master services agreement, second amendment, signed copy (final).pdf',
    ['Clients', 'Northwind Traders', 'Contracts and amendments', '2026'],
    [
      ['Termination for convenience and the notice periods that apply to each party', 12, 14],
      ['Fees after termination', 21],
      [null, 22],
      ['Schedule B', 30],
      ['Schedule B', 30]
    ]
  ),
  source('Statement of work for the warehouse migration and rollout.docx', ['Clients'])
]

const Answer = ({
  documents,
  cited = true
}: {
  documents: KbSourceDocument[]
  cited?: boolean
}): React.JSX.Element => (
  <div className="native-chat-appearance bg-chat-canvas p-4">
    <p className="mb-3 text-sm text-chat-foreground">
      {cited
        ? 'Part-time staff get 12 weeks of parental leave after one year of service (HR / Policies / Leave policy.pdf, page 4, "Parental leave").'
        : 'I searched the organization’s knowledge for a sabbatical rule and found nothing about it.'}
    </p>
    <NativeChatKnowledgeSources note={{ cited, usedAt: 0, documents }} />
  </div>
)

const focusFirst = async (frame: HTMLElement): Promise<void> => {
  frame.querySelector<HTMLButtonElement>('button')?.focus()
  await new Promise((resolve) => setTimeout(resolve, 700))
}

export const one = defineFixture({
  width: 640,
  render: () => <Answer documents={[LEAVE]} />
})
export const many = defineFixture({ width: 640, render: () => <Answer documents={MANY} /> })
export const manyOpen = defineFixture({
  width: 640,
  render: () => <Answer documents={MANY} />,
  interact: (frame) => frame.querySelector<HTMLButtonElement>('li:last-child button')?.click()
})
export const longNames = defineFixture({ width: 640, render: () => <Answer documents={LONG} /> })
export const narrow = defineFixture({ width: 320, render: () => <Answer documents={LONG} /> })
export const onlyFound = defineFixture({
  width: 640,
  render: () => <Answer documents={[LEAVE, MANY[4]!]} cited={false} />
})
export const details = defineFixture({
  width: 640,
  render: () => (
    <div className="pt-48">
      <Answer documents={LONG} />
    </div>
  ),
  interact: focusFirst
})

const start = Date.parse('2026-12-04T15:14:00Z')
const row = (
  id: string,
  role: NativeChatMessage['role'],
  blocks: NativeChatBlock[]
): NativeChatMessage => ({ id, role, timestamp: start, source: 'transcript', blocks })
const text = (value: string): NativeChatBlock => ({ type: 'text', text: value })
const transcript = [
  row('ask', 'user', [text('How much parental leave do part-time staff get?')]),
  row('work', 'assistant', [
    { type: 'tool-call', name: 'Bash', input: { command: 'pintella knowledge search "leave"' } }
  ]),
  row('reply', 'assistant', [
    text('Part-time staff get **12 weeks** after one year of service (Leave policy.pdf, page 4).')
  ]),
  row('sources', 'system', [
    structuredAgentSessionStatusBlock(
      knowledgeSourcesNoteBody({ cited: true, usedAt: start, documents: MANY.slice(0, 2) })
    )
  ]),
  row('next', 'user', [text('And full-time staff?')]),
  row('next-reply', 'assistant', [text('Sixteen weeks, from the first day.')])
]

/** Under its reply in a settled turn, whose work is folded, with another question after it. */
export const underAnswer = defineFixture({
  width: 725,
  render: () => (
    <div className="native-chat-appearance bg-chat-pane p-4">
      <NativeChatTranscriptRowStack
        slots={buildNativeChatTranscriptSlots({
          messages: transcript,
          turnKeys: ['ask', 'ask', 'ask', 'ask', 'next', 'next'],
          liveTurnKey: undefined,
          receipts: new Map(),
          turnStatuses: {
            active: null,
            completedByTurn: {
              ask: { startedAt: start, thinking: false, workedSeconds: 21 },
              next: { startedAt: start, thinking: false, workedSeconds: 8 }
            }
          },
          turnDiffs: new Map(),
          expandedTurnKeys: new Set(),
          isWorking: false,
          lifecycleWorking: false
        })}
        context={{
          expandSignal: false,
          revealedDiff: null,
          taskListPredecessors: new Map(),
          expandedTurnIds: new Set(),
          onToggleExpandedTurn: () => {},
          onScrollMessageToTop: () => {},
          onRevealDiff: () => {}
        }}
      />
    </div>
  ),
  // The card surface loads on demand.
  interact: () => new Promise((resolve) => setTimeout(resolve, 1500))
})
