import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

const BOT_BRIEF_SPEC: CommandSpec = {
  path: ['bot', 'brief'],
  hidden: true,
  summary: 'From an Always on review: save the expert brief the bot reviews by',
  usage: 'orca bot brief --text <text> [--json]',
  allowedFlags: [...GLOBAL_FLAGS, 'text'],
  notes: ['Run it from an Always on review; one line, at most 1500 characters.']
}

const BOT_INSIGHT_CLOSE_SPEC: CommandSpec = {
  path: ['bot', 'insight', 'close'],
  hidden: true,
  summary: 'From an Always on review: close a listed insight that is no longer true',
  usage: 'orca bot insight close --title <title> [--json]',
  allowedFlags: [...GLOBAL_FLAGS, 'title'],
  notes: ['Run it from an Always on review, with the insight’s exact title.']
}

const BOT_REVIEW_FULL_SPEC: CommandSpec = {
  path: ['bot', 'review', 'full'],
  hidden: true,
  summary: 'From an Always on quick check: ask for a full review of this change',
  usage: 'orca bot review full [--json]',
  allowedFlags: [...GLOBAL_FLAGS],
  notes: ['Run it from an Always on quick check; the full review follows by itself.']
}

const BOT_ALWAYS_ON_SET_SPEC: CommandSpec = {
  path: ['bot', 'always-on', 'set'],
  hidden: true,
  summary: 'Turn a bot’s Always on insights on or off, or change when it may review',
  usage:
    'orca bot always-on set [--bot <name>] [--on|--off] [--weekdays-only|--every-day] [--hours <from>-<to>] [--json]',
  allowedFlags: [...GLOBAL_FLAGS, 'bot', 'on', 'off', 'weekdays-only', 'every-day', 'hours'],
  booleanFlags: ['on', 'off', 'weekdays-only', 'every-day'],
  notes: [
    'Run from a bot’s chat it changes that bot; the chat shows what changed.',
    'Insights are separate from Look around’s Suggestions. Turning it on needs a Claude Code or Codex bot with a project, starts a first review, and uses the agent’s plan.',
    '--hours takes 24-hour clock hours on the bot’s computer, such as 8-20 or 22-6.'
  ]
}

/** The commands an Always on review runs, and the ones that change background work. */
export const BOT_ALWAYS_ON_SPECS: CommandSpec[] = [
  BOT_BRIEF_SPEC,
  BOT_INSIGHT_CLOSE_SPEC,
  BOT_REVIEW_FULL_SPEC,
  BOT_ALWAYS_ON_SET_SPEC,
  {
    path: ['bot', 'look-around', 'set'],
    hidden: true,
    summary: 'Change what a bot looks for, how often, or turn Look around on or off',
    usage:
      'orca bot look-around set [--bot <name>] [--on|--off] [--every every-4h|every-2h|twice-daily|mornings] [--weekdays-only|--every-day] [--focus <text>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'bot',
      'on',
      'off',
      'every',
      'weekdays-only',
      'every-day',
      'focus'
    ],
    booleanFlags: ['on', 'off', 'weekdays-only', 'every-day'],
    // Global --focus is a boolean; here it takes text, so `--focus "a b"` and `--focus ""` work.
    valueFlags: ['focus'],
    notes: [
      'Run from a bot’s chat it changes that bot; the chat shows what changed.',
      'Look around is off until someone turns it on; each look uses the agent’s plan.',
      '--focus "" clears it, so the bot looks for anything waiting on its owner.'
    ]
  }
]
