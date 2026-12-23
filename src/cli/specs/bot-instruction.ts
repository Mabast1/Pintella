import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

const NOTES = [
  "Run it from the bot's own chat. `orca skills get orca-cli --reference instructions` explains the file and shows examples."
]

export const BOT_INSTRUCTION_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'instruction', 'list'],
    summary: 'List your standing instructions: what each watches, its steps and their permissions',
    usage: 'orca bot instruction list [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: NOTES
  },
  {
    path: ['bot', 'instruction', 'show'],
    summary: 'Print one standing instruction as the file `propose` takes',
    usage: 'orca bot instruction show --id <instruction id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id'],
    notes: NOTES
  },
  {
    path: ['bot', 'instruction', 'tools'],
    summary:
      'List what a standing instruction can read and do in your apps, and the fields it takes',
    usage:
      'orca bot instruction tools [--via google|connector|mcp|composio] [--server <name>] [--tool <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'via', 'server', 'tool'],
    notes: NOTES
  },
  {
    path: ['bot', 'instruction', 'propose'],
    summary:
      'Show your owner a card for a new or changed standing instruction; nothing runs until they press Turn on',
    usage:
      'orca bot instruction propose --file <path|-> (--on <event> | --trigger <schedule> [--time <HH:MM>] [--day <0-6>] [--timezone <zone>]) [--json]\n       orca bot instruction propose --changes <instruction id> [--file <path|->] [--on <event> | --trigger <schedule>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'file',
      'changes',
      'on',
      'trigger',
      'schedule',
      'time',
      'day',
      'timezone'
    ],
    notes: [
      ...NOTES,
      '--on and --trigger work as in `orca automations create`; `orca automations trigger-options --bot <name>` lists the events.',
      'With --changes, what the file and flags leave out stays as it is. "reads" and "steps" are replaced whole.'
    ]
  },
  {
    path: ['bot', 'instruction', 'pause'],
    summary: 'Pause one of your standing instructions; only your owner can turn it on again',
    usage: 'orca bot instruction pause --id <instruction id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id'],
    notes: NOTES
  }
]
