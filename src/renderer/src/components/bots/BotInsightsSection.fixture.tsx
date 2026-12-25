import { defineFixture } from '../../component-fixtures/component-fixture'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import type { InsightConfidence, InsightKind } from '../../../../shared/bots/bot-insight'
import type { BotUpNext, Suggestion } from '../../../../shared/bots/look-around/bot-look-around'
import { BotInsightsSection } from './BotInsightsSection'
import { BotUpNextSection } from './automations/BotUpNextSection'

const now = Date.now()

const insight = (
  id: string,
  kind: InsightKind,
  confidence: InsightConfidence,
  title: string,
  why: string,
  proof?: string
): Suggestion => ({
  id,
  kind,
  confidence,
  title,
  why,
  ask: title,
  ...(proof ? { proof } : {}),
  createdAt: id === 'f1' ? now : 1
})

const UP_NEXT: BotUpNext = {
  state: { running: false, lastLookedAt: now - 12 * 60_000, seenAt: now - 60_000 },
  items: [
    insight(
      'f1',
      'finding',
      'high',
      'Refunds are left out of the monthly total',
      'The new report adds up sales only, so months with refunds read too high.',
      'report/totals.ts line 41 sums rows where type is sale. The March sample has 3 refund rows it skips.'
    ),
    insight(
      'f2',
      'finding',
      'medium',
      'The export has no test for an empty month',
      'An empty month divides by zero in the average.',
      'report/average.ts line 12 divides by rows.length with no guard.'
    ),
    insight(
      'q1',
      'question',
      'medium',
      'Should totals follow the invoice date or the paid date?',
      'Both are used in different files, and the answer changes every number in the report.'
    ),
    insight(
      'i1',
      'idea',
      'low',
      'Flag months that move more than 20 percent before the report goes out',
      'A simple check on each run would catch data problems before a reader does.'
    ),
    {
      id: 's1',
      title: 'Review PR 12 before Friday',
      why: 'It has waited on you for three days.',
      ask: 'Review PR 12',
      link: 'https://github.com/acme/reports/pull/12',
      source: 'github',
      createdAt: 1
    }
  ]
}

function Panel(): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2 bg-sidebar px-2 py-3">
      <BotInsightsSection bot={fixtureCos} upNext={UP_NEXT} />
      <BotUpNextSection bot={fixtureCos} upNext={UP_NEXT} />
    </div>
  )
}

export const panel = defineFixture({ width: 340, render: () => <Panel /> })

export const narrow = defineFixture({ width: 240, render: () => <Panel /> })
