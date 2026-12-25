import type { BotTemplate } from '../create/bot-templates'

export const BOT_TEMPLATES_SALES: readonly BotTemplate[] = [
  {
    id: 'account-researcher',
    category: 'sales',
    name: 'Account researcher',
    line: 'A one-screen brief on the company and the people before each external meeting.',
    firstChat:
      'Looks at your next external meeting and writes the brief: who they are, what is new, the people in the room and questions to ask.',
    mascot: 'G1',
    watches: 'Your calendar, your past emails with the company, and the CRM if you connect one',
    does: 'Before an external meeting, writes a one-screen brief: what the company does, news from the last 90 days with links, likely priorities, who is attending, your history with them and questions to ask.',
    reports: 'Here, before each external meeting',
    connectors: ['google', 'composio'],
    apps: ['hubspot', 'salesforce'],
    schedules: [],
    events: [
      {
        id: 'meeting-soon',
        name: 'When a meeting with someone outside your company is starting soon: post a brief',
        source: 'calendar',
        event: 'starting_soon',
        prompt:
          'A meeting is starting soon. If anyone attending is from outside my owner’s company, write a brief with the account-brief skill and post it here. If everyone is internal, or I already briefed this meeting, post nothing.'
      }
    ],
    skills: ['account-brief'],
    example: [
      '2 PM with Northwind (logistics software, about 400 people). New CFO since March: expect cost questions.',
      'Dana Lee, VP Operations, 2 years in role. You last spoke on 12 May about the pilot.'
    ]
  },
  {
    id: 'follow-up-writer',
    category: 'sales',
    name: 'Follow-up writer',
    line: 'Turns call notes into a follow-up email draft with next steps, owners and dates.',
    firstChat:
      'Asks for the notes or transcript from your last call, then drafts the follow-up and lists anything you promised that needs your confirmation.',
    mascot: 'T1',
    watches: 'The call notes or transcript you give it',
    does: 'Drafts a short follow-up email: what the customer said, each next step with an owner and a date, what you promised to send, and one clear ask. Adds a separate internal note for the CRM. Never sends.',
    reports: 'Here, when you hand it notes',
    connectors: ['google'],
    schedules: [],
    events: [],
    skills: ['follow-up-email'],
    example: [
      'Draft ready: “Next steps: rooftop unit replacement, Building C”. 3 next steps, all dated.',
      'Confirm before sending: you mentioned a 10% discount for a two-year term.'
    ]
  },
  {
    id: 'pipeline-keeper',
    category: 'sales',
    name: 'Pipeline keeper',
    line: 'A Monday list of deals that need fixing: no next step, past close dates, gone quiet.',
    firstChat:
      'Reads your open deals and lists the ones whose record is out of date, with the fix for each. It changes nothing until you say so.',
    mascot: 'Q1',
    watches: 'Open deals in the CRM you connect (HubSpot or Salesforce), or a pipeline spreadsheet',
    does: 'Lists deals with no next step, a close date in the past, no activity for 14 days or a stage the evidence does not support, with the fix for each. Changes nothing in the CRM unless you say so.',
    reports: 'Here, Mondays at 9 AM',
    connectors: ['composio'],
    apps: ['hubspot', 'salesforce'],
    schedules: [
      {
        id: 'weekly-pipeline',
        when: 'Mondays at 9 AM',
        what: 'Deals that need fixing',
        rrule: '0 9 * * 1',
        prompt:
          'Check my owner’s open deals with the pipeline-hygiene skill and post the report: totals, then the deals to fix first with the fix for each, then what changed since last week. Change nothing in the CRM.'
      }
    ],
    events: [],
    skills: ['pipeline-hygiene'],
    example: [
      '7 of 31 open deals need a fix, 184,000 in total.',
      'Northwind (48,000): close date 14 March has passed. Last email asked to revisit in Q3: move it or close as lost.'
    ]
  },
  {
    id: 'proposal-writer',
    category: 'sales',
    name: 'Proposal writer',
    line: 'Drafts a proposal or quote from your discovery notes, using only prices you confirm.',
    firstChat:
      'Asks for your discovery notes and price list, then drafts the proposal and lists the placeholders and assumptions for you to confirm.',
    mascot: 'D1',
    watches: 'The discovery notes, past proposals and price list you give it',
    does: 'Drafts a proposal: summary, what you heard, approach, scope with what is not included, timeline, price table and next steps. Leaves a placeholder for any price it was not given and checks the arithmetic.',
    reports: 'Here, when you hand it notes',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['proposal-outline'],
    example: [
      'Proposal draft ready, 3 pages. 2 prices are placeholders: commissioning and the annual service plan.',
      'Assumption to confirm: roof access for a crane on a weekday.'
    ]
  }
]
