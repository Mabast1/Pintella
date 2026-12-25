// Pintella: live demos a colleague gives on a shared screen in a call, and rehearsals before one.
import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { MEETINGS_BOT_NOTE, MEETINGS_OWNER_NOTE } from './meeting'

const NOTES = [MEETINGS_BOT_NOTE, MEETINGS_OWNER_NOTE]
const ID_NOTE = 'Demo ids come from `demo list`.'
const STAGE_FLAGS = [...GLOBAL_FLAGS, 'bot', 'meeting', 'rehearsal']
const STAGE_USAGE = '[--meeting <meetingId> | --rehearsal] [--bot <name>] [--json]'
const STAGE_NOTE =
  'Without --meeting or --rehearsal it means the one call the bot is in. --rehearsal is the private screen only the owner sees.'
const PLAN_FLAGS = [
  'title',
  'summary',
  'url',
  'allow',
  'opening-title',
  'opening-subtitle',
  'talking-points',
  'talking-points-file'
]
const PLAN_USAGE =
  '[--summary <text>] [--url <https://...>] [--allow <site>]... [--opening-title <text>] [--opening-subtitle <text>] [--talking-points <text> | --talking-points-file <path|->] [--bot <name>] [--json]'

const control = (name: string, summary: string): CommandSpec => ({
  path: ['demo', name],
  summary,
  usage: `orca demo ${name} ${STAGE_USAGE}`,
  allowedFlags: STAGE_FLAGS,
  booleanFlags: ['rehearsal'],
  notes: [STAGE_NOTE, ...NOTES]
})

/** A rehearsal is never shared, so there is nothing to stop or share again. */
const sharing = (name: string, summary: string): CommandSpec => ({
  path: ['demo', name],
  summary,
  usage: `orca demo ${name} [--meeting <meetingId>] [--bot <name>] [--json]`,
  allowedFlags: [...GLOBAL_FLAGS, 'bot', 'meeting'],
  notes: ['Without --meeting it means the one call the bot is in.', ...NOTES]
})

export const DEMO_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['demo', 'list'],
    summary: 'List the demos a bot is ready to give',
    usage: 'orca demo list [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: NOTES
  },
  {
    path: ['demo', 'show'],
    summary: 'Show one demo: where it starts, the sites it may visit and the path to walk',
    usage: 'orca demo show <demoId> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'demo', 'bot'],
    positionalArgs: ['demo'],
    notes: [ID_NOTE, ...NOTES]
  },
  {
    path: ['demo', 'create'],
    summary: 'Prepare a new demo for a bot',
    usage: `orca demo create --title <text> [--id <demoId>] ${PLAN_USAGE}`,
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'id', ...PLAN_FLAGS],
    repeatableFlags: ['allow'],
    notes: [
      'Only when the owner asked for it. It needs --url or --opening-title, so there is something to show.',
      '--summary says when to give it; --talking-points is the path to walk and what to say on the way.',
      ...NOTES
    ],
    examples: [
      'orca demo create --bot Nova --title "Reporting tour" --url https://app.example.com/reports --summary "when someone asks how reporting works" --talking-points-file ./tour.md'
    ]
  },
  {
    path: ['demo', 'edit'],
    summary: 'Change a demo; what you leave out stays as it is',
    usage: `orca demo edit <demoId> [--title <text>] ${PLAN_USAGE}`,
    allowedFlags: [...GLOBAL_FLAGS, 'demo', 'bot', ...PLAN_FLAGS],
    repeatableFlags: ['allow'],
    positionalArgs: ['demo'],
    notes: [
      'Only when the owner asked for it. --allow replaces the whole list of extra sites.',
      'Pass "" to clear a text. A person deletes demos on the Meetings tab.',
      ID_NOTE,
      ...NOTES
    ]
  },
  {
    path: ['demo', 'rehearse'],
    summary: 'Put a demo on the private rehearsal screen',
    usage: 'orca demo rehearse <demoId> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'demo', 'bot'],
    positionalArgs: ['demo'],
    notes: ['Nobody in a call sees it. Ask questions with `demo ask`.', ID_NOTE, ...NOTES]
  },
  {
    path: ['demo', 'ask'],
    summary: 'Ask what a guest might ask in the rehearsal, and see the answer',
    usage: 'orca demo ask <question> [--fresh] [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'question', 'fresh', 'bot'],
    booleanFlags: ['fresh'],
    positionalArgs: ['question'],
    notes: ['Start with `demo rehearse <demoId>`.', ...NOTES],
    examples: ['orca demo ask "Can you show me how this works?" --bot Nova --fresh']
  },
  {
    path: ['demo', 'start'],
    summary: 'Start a demo in a call and share the screen with everyone in it',
    usage: 'orca demo start <demoId> [--meeting <meetingId>] [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'demo', 'meeting', 'bot'],
    positionalArgs: ['demo'],
    notes: [
      'Only when the owner asked for it: everyone in the call sees the screen.',
      'Without --meeting it means the one call the bot is in.',
      ID_NOTE,
      ...NOTES
    ]
  },
  control('status', 'Show what is on the screen now, and whether it is shared'),
  control('pause', 'Pause the demo; the screen stays as it is'),
  control('resume', 'Go on with a paused demo'),
  sharing('stop', 'Stop sharing the screen'),
  sharing('share', 'Share the screen again after a stop'),
  {
    path: ['demo', 'go'],
    summary: 'Go to one part of the demo',
    usage: `orca demo go <part> ${STAGE_USAGE}`,
    allowedFlags: [...STAGE_FLAGS, 'part'],
    booleanFlags: ['rehearsal'],
    positionalArgs: ['part'],
    notes: ['Parts are numbered from 1, as `demo status` prints them.', STAGE_NOTE, ...NOTES]
  },
  {
    path: ['demo', 'browsers'],
    summary: 'List the browsers demos can run in',
    usage: 'orca demo browsers [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['A person connects or removes a browser on the Meetings tab.', MEETINGS_OWNER_NOTE]
  },
  {
    path: ['demo', 'use-browser'],
    summary: 'Choose the browser demos start in first',
    usage: 'orca demo use-browser <browserId>|auto [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'browser'],
    positionalArgs: ['browser'],
    notes: [
      'Only when the owner asked for it. Ids come from `demo browsers`; `auto` goes back to the default order.',
      MEETINGS_OWNER_NOTE
    ]
  }
]
