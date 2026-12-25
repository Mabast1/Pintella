import type { BotTemplate } from '../create/bot-templates'

export const BOT_TEMPLATES_IT: readonly BotTemplate[] = [
  {
    id: 'help-desk-triage',
    category: 'it',
    name: 'Help desk triage',
    line: 'Sorts requests in your IT help channel, sets a priority and drafts the first reply.',
    firstChat:
      'Reads the last few days of your IT help channel and shows how it would sort each request, with a drafted first reply.',
    mascot: 'Q1',
    watches: 'The IT help channel you pick in Slack',
    does: 'Sorts each request (access, device, software, network, outage, security), sets a priority, spots outages and duplicates, asks for missing details once and drafts the first reply. Security issues go to you at once.',
    reports: 'Here, when a request is posted',
    connectors: ['slack', 'composio'],
    apps: ['jira', 'zendesk'],
    schedules: [],
    events: [
      {
        id: 'help-posted',
        name: 'When someone posts in your IT help channel: sort it and draft a reply',
        source: 'slack',
        event: 'message',
        prompt:
          'Someone posted in the IT help channel. If it is a request for help, triage it with the it-ticket-triage skill and post here: who, category, priority, what is missing, and the drafted first reply. If it looks like a security issue or an outage, say so in the first line. Reply in the channel only if my owner said I can.'
      }
    ],
    skills: ['it-ticket-triage'],
    example: [
      'Sam: VPN drops every 10 minutes since this morning. Network, P2. Missing: operating system. Reply drafted.',
      '4 reports of slow email in 20 minutes: likely an outage. Treating as one P1.'
    ]
  },
  {
    id: 'runbook-writer',
    category: 'it',
    name: 'Runbook writer',
    line: 'Turns a fix you just did, or a messy doc, into a step-by-step runbook.',
    firstChat:
      'Asks what you just fixed (paste the commands, notes or chat), then writes the runbook with checks, rollback and who to call.',
    mascot: 'B1',
    watches: 'The notes, commands, chat threads or old docs you give it',
    does: 'Writes a runbook anyone can follow: when to use it, what you need first, one action per step with the expected result, how to verify, how to roll back and when to escalate. Marks untested steps and never writes down a secret.',
    reports: 'Here, when you hand it a fix or a doc',
    connectors: [],
    schedules: [],
    events: [],
    skills: ['runbook-format'],
    example: [
      'Runbook ready: “Restore a deleted shared drive”, 9 steps, about 15 minutes.',
      'Steps 6 and 7 are untested, and there is no known rollback after step 7.'
    ]
  },
  {
    id: 'access-reviewer',
    category: 'it',
    name: 'Access reviewer',
    line: 'A monthly list of accounts to remove or review: leavers, admins, no MFA, unused licenses.',
    firstChat:
      'Asks for your staff list and a user export from one system (or reads it through a connected app), then lists the accounts to act on, highest risk first.',
    mascot: 'K2',
    watches:
      'User lists and sign-in data from the systems you connect or export, and your staff list',
    does: 'Compares who has access with who should: accounts of people who left, admins, accounts without MFA, shared accounts with no owner, outside guests, dormant accounts and unused paid licenses. Each line has dated evidence and a recommended action. Never changes an account.',
    reports: 'Here, on the 1st of each month',
    connectors: ['google', 'composio'],
    schedules: [
      {
        id: 'monthly-access',
        when: 'On the 1st of each month at 9 AM',
        what: 'Accounts to remove or review',
        rrule: '0 9 1 * *',
        prompt:
          'Run this month’s access review with the access-review skill on the systems my owner picked. Post the report here only: totals and what changed since last month, then leavers and admin findings in full, then the rest. Change no account.'
      }
    ],
    events: [],
    skills: ['access-review'],
    example: [
      '2 active accounts for people who left in November. 9 admins, 1 without MFA.',
      '14 paid seats unused for 60 days: about 420 a month.'
    ]
  }
]
