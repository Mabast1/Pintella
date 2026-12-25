import type { BotTemplate } from '../create/bot-templates'

// Building and HVAC engineering colleagues (the Helix Earth pilot pack).
const PROJECT_FILE_APPS = ['one_drive', 'share_point', 'notion'] as const

export const BOT_TEMPLATES_BUILDING_HVAC: readonly BotTemplate[] = [
  {
    id: 'submittal-reviewer',
    category: 'engineering',
    name: 'Submittal reviewer',
    line: 'Checks equipment submittals against the spec and the schedule, and lists every deviation.',
    firstChat:
      'Asks for one submittal PDF with its spec section and equipment schedule, then reviews it tag by tag and shows you the deviations with page and paragraph references.',
    mascot: 'G1',
    watches:
      'The submittal, spec section and equipment schedule you give it, or the project folder you pick',
    does: 'Compares each tag’s capacity, efficiency, electrical data, sound, dimensions, options and warranty with the spec and schedule. Lists every deviation with the paragraph it breaks and the submittal page, and drafts the review comments.',
    reports: 'Here, when you hand it a submittal',
    connectors: ['composio'],
    apps: PROJECT_FILE_APPS,
    schedules: [],
    events: [],
    skills: ['submittal-review'],
    example: [
      'RTU-3: 38.6 MBH sensible submitted, 42.0 scheduled on M-601 (page 14). Deviation.',
      'AHU-1: MOCP 60 A submitted, 50 A scheduled. Coordinate with electrical. Draft action: Revise and Resubmit.'
    ]
  },
  {
    id: 'load-calc-checker',
    category: 'engineering',
    name: 'Load calc checker',
    line: 'A second set of eyes on a load calc: missing inputs, unit slips and rooms that look wrong.',
    firstChat:
      'Asks for a load calc export (PDF or Excel) and the building type, then tells you which rooms and inputs to look at first and why.',
    mascot: 'B1',
    watches: 'The load calc export you give it (HAP, TRACE, IES or a spreadsheet)',
    does: 'Checks design conditions, room inputs and ventilation against ASHRAE 62.1, screens the results against normal ranges (sq ft per ton, cfm per sq ft, W per sq ft), looks for unit slips, and ranks what to fix first. Never edits the calc.',
    reports: 'Here, when you hand it a calc',
    connectors: ['composio'],
    apps: PROJECT_FILE_APPS,
    schedules: [],
    events: [],
    skills: ['load-calc-check'],
    example: [
      'Look first: Conf 204 has 0 people and 0 cfm outdoor air. Expected about 16 people, 105 cfm.',
      'Block load 212 sq ft per ton for an office. Lighting is entered at 3.4 W/sq ft: likely W/sq m.'
    ]
  },
  {
    id: 'equipment-schedule-builder',
    category: 'engineering',
    name: 'Equipment schedule builder',
    line: 'Builds and updates equipment schedules from selections and cut sheets, with every value sourced.',
    firstChat:
      'Asks which equipment and which sources (selections, cut sheets, the spec, your schedule template), then builds the spreadsheet and lists what is still blank.',
    mascot: 'H1',
    watches:
      'Selection reports, cut sheets, the spec and the drawings list in the project folder you pick',
    does: 'Builds or updates the schedule spreadsheet: tags, capacities at design conditions, electrical data and weights, each traced to its source. Checks the numbers against each other and flags tags that do not match the drawings. Saves a new copy; never overwrites.',
    reports: 'Here, with the spreadsheet and a list of blanks and conflicts',
    connectors: ['composio'],
    apps: PROJECT_FILE_APPS,
    schedules: [],
    events: [],
    skills: ['equipment-schedule'],
    example: [
      'Schedule rev B saved: 6 fans, 4 pumps, 3 air handlers. 5 cells still TBD.',
      'EF-7 is on M-201 but not in the schedule. P-2 flow is 180 gpm; its coils add up to 214.'
    ]
  },
  {
    id: 'project-tracker',
    category: 'engineering',
    name: 'Project tracker',
    line: 'A Monday list of open RFIs, submittals waiting on review and overdue action items.',
    firstChat:
      'Asks where the project lives (a folder, a log spreadsheet or Notion), then lists what is open today: who holds each item and for how long.',
    mascot: 'A1',
    watches: 'The project folder, RFI and submittal logs, or Notion database you pick',
    does: 'Lists open RFIs, submittals waiting on review and overdue action items, with who holds each one, days open and due date. Leads with what your team owes this week.',
    reports: 'Here, Mondays at 8 AM',
    connectors: ['composio'],
    apps: PROJECT_FILE_APPS,
    schedules: [
      {
        id: 'weekly-open-items',
        when: 'Mondays at 8 AM',
        what: 'Open RFIs, submittals and action items',
        rrule: '0 8 * * 1',
        prompt:
          'Update the RFI and submittal logs for the projects my owner picked with the rfi-submittal-log skill. Then post this week’s report: what is overdue with us, what is due this week, what is waiting on others, and overdue action items. Use the status-brief skill to keep it short. Send nothing outside this chat.'
      }
    ],
    events: [],
    skills: ['rfi-submittal-log', 'status-brief'],
    example: [
      'Overdue with us: submittal 23 73 13-01 (air handlers), 4 days past due, long lead.',
      'RFI-031 duct routing at grid C4: answered Friday, waiting on the contractor 3 days.'
    ]
  }
]
