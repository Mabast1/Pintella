import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '#shared/cli/cli-argument-boundary'

export const CHAT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['chat', 'rename'],
    summary: 'Rename a chat tab',
    rootHelp: { section: 'Chats' },
    usage: 'orca chat rename [--session <id>] --name <text> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session', 'name'],
    notes: [
      '--session takes the chat session id `orca agent launch` prints, the `orca_session_id:` ID `orca agent list` prints, or a copied chat tab ID. Run inside a chat, it defaults to that chat; with --environment it is required.',
      'The name shows in the tab, the sidebar, Session History and on paired phones, the same as renaming the tab by hand.'
    ],
    examples: [
      'orca chat rename --name "Migrate auth to OAuth"',
      'orca chat rename --session <sessionId> --name "Release notes" --json'
    ]
  },
  {
    path: ['chat', 'account'],
    summary: 'Show or change the provider account a chat runs on',
    rootHelp: { section: 'Chats' },
    usage:
      'orca chat account [--session <id>] [--account <id|email|label|system|default>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session', 'account'],
    notes: [
      'Without --account it shows the account. Claude and Codex chats that run directly on their computer can have their own; other chats follow the active account there.',
      "--account takes a saved account from `orca account list`; system is the agent CLI's own login, and default follows the active account again. Only this chat changes, from its next message.",
      "A bot's chat runs on the bot's account: change it with `orca bot set --account`.",
      '--session takes the same IDs as `orca chat rename`, and defaults to the chat this runs in.'
    ],
    examples: [
      'orca chat account --session <sessionId> --json',
      'orca chat account --session <sessionId> --account work@example.com'
    ]
  }
]
