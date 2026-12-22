import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_BRIEF_SPEC: CommandSpec = {
  path: ['bot', 'brief'],
  hidden: true,
  summary: 'From an Always on review: save the expert brief the bot reviews by',
  usage: 'orca bot brief --text <text> [--json]',
  allowedFlags: [...GLOBAL_FLAGS, 'text'],
  notes: ['Run it from an Always on review; one line, at most 1500 characters.']
}

export const BOT_INSIGHT_CLOSE_SPEC: CommandSpec = {
  path: ['bot', 'insight', 'close'],
  hidden: true,
  summary: 'From an Always on review: close a listed insight that is no longer true',
  usage: 'orca bot insight close --title <title> [--json]',
  allowedFlags: [...GLOBAL_FLAGS, 'title'],
  notes: ['Run it from an Always on review, with the insight’s exact title.']
}
