import type { BotTemplate } from '../create/bot-templates'

export const BOT_TEMPLATES_FINANCE: readonly BotTemplate[] = [
  {
    id: 'close-helper',
    category: 'finance',
    name: 'Month-end close helper',
    line: 'Builds the close checklist with owners and order, and tracks what is still open.',
    firstChat:
      'Asks for last month’s close checklist (or how your close runs), then builds this month’s list with owners, due days and what depends on what.',
    mascot: 'M1',
    watches: 'The close checklist and the folder where reconciliations and support are saved',
    does: 'Builds the month-end checklist in order (record, adjust, reconcile, review) with an owner, a reviewer and a due workday for each task, then tracks what is late, blocked and due today. Never posts entries or changes the ledger.',
    reports: 'Here, on the 1st of each month, and when you ask during the close',
    connectors: [],
    schedules: [
      {
        id: 'monthly-close',
        when: 'On the 1st of each month at 9 AM',
        what: 'This month’s close checklist',
        rrule: '0 9 1 * *',
        prompt:
          'Start this month’s close with the close-checklist skill: build the checklist from last month’s, carry forward anything left open, and post it here with owners, due workdays and dependencies. Use the status-brief skill for the summary. Send nothing to anyone else.'
      }
    ],
    events: [],
    skills: ['close-checklist', 'status-brief'],
    example: [
      'Workday 3: 18 of 31 tasks done. Late: bank reconciliation, operating account, 1 day.',
      'Blocked: revenue recognition is waiting on billing, which is waiting on timesheets.'
    ]
  },
  {
    id: 'variance-explainer',
    category: 'finance',
    name: 'Variance explainer',
    line: 'Explains budget against actual: the biggest moves, their drivers and a short narrative.',
    firstChat:
      'Asks for a budget-against-actual spreadsheet and your threshold, then ranks the variances and explains each one it can from the data.',
    mascot: 'E1',
    watches: 'The budget, forecast and actuals spreadsheets you give it',
    does: 'Ranks variances by amount, rules out errors first, splits each into drivers (price, volume, mix, timing, one-time items) that add up to the total, and writes a short narrative. Says “ask the budget owner” when the data does not show the cause.',
    reports: 'Here, when you hand it the numbers',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['variance-analysis'],
    example: [
      'Software: 18,400 over budget. 12,000 is a renewal billed a month early (timing); 6,400 is 8 new seats (permanent).',
      'Travel is 62% over, but only 1,900. Below your threshold.'
    ]
  },
  {
    id: 'filings-digest',
    category: 'finance',
    name: 'Filings digest',
    line: 'Summarizes a 10-K, 10-Q or earnings call: what changed, guidance, risks, numbers to check.',
    firstChat:
      'Asks for a filing or call transcript (and the prior one, if you have it), then gives you the headline, the numbers and what changed.',
    mascot: 'T1',
    watches: 'The filings and earnings call transcripts you give it',
    does: 'Summarizes the result, the key numbers with a page reference for each, what changed since the prior period, guidance in management’s exact words, watch items and figures that need checking. Gives no investment view.',
    reports: 'Here, when you hand it a filing',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['filing-summary'],
    example: [
      'Revenue 1.82B, up 9% (10-Q page 4). Operating margin 14.1%, down from 16.3%.',
      'New in risk factors: reliance on a single contract manufacturer (Item 1A, page 31).'
    ]
  }
]
