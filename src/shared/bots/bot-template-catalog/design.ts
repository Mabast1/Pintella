import type { BotTemplate } from '../create/bot-templates'

export const BOT_TEMPLATES_DESIGN: readonly BotTemplate[] = [
  {
    id: 'design-critic',
    category: 'design',
    name: 'Design critic',
    line: 'Critiques a screen or mockup: hierarchy, consistency, copy, states and accessibility.',
    firstChat:
      'Asks for a screenshot or Figma frame and what the screen is for, then gives you the top three things to fix and why.',
    mascot: 'D1',
    watches: 'The screens, mockups or Figma frames you give it',
    does: 'Critiques a design against its goal: hierarchy, layout, consistency with your design system, copy, missing states and accessibility (contrast and target size). Each finding has a severity, a reason and a suggested fix.',
    reports: 'Here, when you hand it a design',
    connectors: ['composio'],
    apps: ['figma'],
    schedules: [],
    events: [],
    skills: ['design-critique'],
    example: [
      'Major: Save and Cancel have the same weight. Make Cancel a text button.',
      'Blocker: helper text is 3.1:1 on the card background; it needs 4.5:1.'
    ]
  },
  {
    id: 'research-synthesizer',
    category: 'design',
    name: 'Research synthesizer',
    line: 'Turns interviews, surveys and feedback into themes with counts and quotes.',
    firstChat:
      'Asks for your interview notes, survey export or feedback, then shows the themes with how many people said each and their words.',
    mascot: 'N1',
    watches: 'The interview notes, transcripts, survey exports and feedback you give it',
    does: 'Groups what people said into themes, counts participants for each, quotes them exactly, and keeps evidence apart from interpretation and recommendation. Uses participant IDs instead of names.',
    reports: 'Here, when you hand it research',
    connectors: ['composio'],
    apps: ['notion'],
    schedules: [],
    events: [],
    skills: ['research-synthesis', 'feedback-themes'],
    example: [
      '7 of 11 export to a spreadsheet because they do not trust the totals. P4: “I always check it by hand.”',
      'Only in the admin segment: 3 of 4 asked for an audit log.'
    ]
  },
  {
    id: 'handoff-spec-writer',
    category: 'design',
    name: 'Handoff spec writer',
    line: 'Writes the developer handoff for a design: layout, tokens, states, edge cases and copy.',
    firstChat:
      'Asks for the Figma frames or screenshots of one screen or flow, then writes the handoff spec and lists what the design does not answer.',
    mascot: 'J1',
    watches: 'The Figma frames or screenshots you give it, and your design system if you share it',
    does: 'Writes the handoff spec: layout and sizing rules, tokens, components and variants, every state, interaction and keyboard behavior, final copy, edge cases and accessibility. Lists open questions instead of guessing.',
    reports: 'Here, when you hand it a design',
    connectors: ['composio'],
    apps: ['figma'],
    schedules: [],
    events: [],
    skills: ['handoff-spec'],
    example: [
      'Spec ready for Invite teammates: 3 views, 14 states.',
      '5 open questions. First: what does the list show past 50 members?'
    ]
  }
]
