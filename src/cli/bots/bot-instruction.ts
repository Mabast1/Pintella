// `orca bot instruction …`: a colleague lists, proposes, changes and pauses its own standing
// instructions. A proposal is a card in its chat; only the owner's press turns it on.
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { wontFireNote } from '../../shared/bot-event-sources'
import type { StandingInstruction, StandingWatch } from '../../shared/bots/standing-instruction'
import type { StandingListView } from '../../shared/bots/standing-instruction-view'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { getEventTriggersFlag } from '../automations/automation-event-triggers-cli'
import { getScheduleFlag } from '../automations/automation-handler-flags'
import { getTimezoneFlags } from '../automations/automation-timezone-flag'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { readCallerTextInput } from '../slack/slack-card-file'
import { callBots, findBot } from './bot'
import { instructionDraft, instructionFileForm, instructionText } from './bot-instruction-draft'

const DRAFT_LIMIT = { label: '--file', maxBytes: 256 * 1024 }
const TOOL_SOURCES = ['google', 'connector', 'mcp', 'composio']

function callerSessionId(): string {
  const id = readInjectedAgentSessionId()
  if (!id) {
    throw new RuntimeClientError('invalid_argument', "Run this from a bot's chat.")
  }
  return id
}

function watchOf(flags: HandlerContext['flags']): StandingWatch | undefined {
  const triggers = getEventTriggersFlag(flags)
  const schedule = getScheduleFlag(flags)
  const { timezone } = getTimezoneFlags(flags)
  if (triggers?.length && schedule) {
    throw new RuntimeClientError('invalid_argument', 'Use --on or --trigger, not both.')
  }
  if (triggers?.length) {
    return { kind: 'event', triggers }
  }
  if (schedule) {
    return {
      kind: 'schedule',
      ...schedule,
      timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    }
  }
  return undefined
}

const listOwn = (client: HandlerContext['client']) =>
  callBots<StandingListView>(client, 'bots.standing.list', { callerSessionId: callerSessionId() })

async function ownInstruction(
  client: HandlerContext['client'],
  id: string
): Promise<StandingInstruction> {
  const { result } = await listOwn(client)
  const instruction = result.instructions.find((entry) => entry.id === id)
  if (!instruction) {
    throw new RuntimeClientError(
      'invalid_argument',
      `You have no standing instruction ${id}. \`orca bot instruction list\` prints their ids.`
    )
  }
  return instruction
}

export const BOT_INSTRUCTION_HANDLERS: Record<string, CommandHandler> = {
  'bot instruction list': async ({ client, json }) => {
    printResult(await listOwn(client), json, ({ paused, readable, instructions }) =>
      [
        ...(readable ? [] : ["This app can't read its standing instructions, so none run."]),
        ...(paused ? ['Your owner paused all standing instructions.'] : []),
        ...(instructions.length > 0
          ? instructions.map(instructionText)
          : ['You have no standing instructions.'])
      ].join('\n\n')
    )
  },
  'bot instruction show': async ({ client, flags, json }) => {
    const response = await listOwn(client)
    const instruction = await ownInstruction(client, getRequiredStringFlag(flags, 'id'))
    printResult({ ...response, result: instructionFileForm(instruction) }, json, (form) =>
      JSON.stringify(form, null, 2)
    )
  },
  'bot instruction tools': async ({ client, flags, json }) => {
    const via = getOptionalStringFlag(flags, 'via')
    const server = getOptionalStringFlag(flags, 'server')
    const tool = getOptionalStringFlag(flags, 'tool')
    if (via && !TOOL_SOURCES.includes(via)) {
      throw new RuntimeClientError(
        'invalid_argument',
        `--via takes one of ${TOOL_SOURCES.join(', ')}`
      )
    }
    printResult(
      await callBots<{ text: string }>(client, 'bots.standing.tools', {
        callerSessionId: callerSessionId(),
        ...(via ? { via } : {}),
        ...(server ? { server } : {}),
        ...(tool ? { tool } : {})
      }),
      json,
      ({ text }) => text
    )
  },
  'bot instruction propose': async ({ client, cwd, flags, json }) => {
    const session = callerSessionId()
    const changes = getOptionalStringFlag(flags, 'changes')
    const watch = watchOf(flags)
    const before = changes ? await ownInstruction(client, changes) : undefined
    const path = before
      ? getOptionalStringFlag(flags, 'file')
      : getRequiredStringFlag(flags, 'file')
    const raw = path === undefined ? '{}' : await readCallerTextInput(path, cwd, DRAFT_LIMIT)
    const draft = instructionDraft(raw, watch, before)
    const response = await callBots<{ id: string; botId: string; message: string }>(
      client,
      'bots.standing.propose',
      { callerSessionId: session, draft, ...(changes ? { changes } : {}) }
    )
    const note =
      draft.watch.kind === 'event'
        ? wontFireNote(await findBot(client, response.result.botId), draft.watch.triggers)
        : null
    const result = note
      ? {
          ...response.result,
          message: `${response.result.message}\nAs things are it ${note}. Tell your owner, and connect what is missing first.`
        }
      : response.result
    printResult({ ...response, result }, json, ({ message }) => message)
  },
  'bot instruction pause': async ({ client, flags, json }) => {
    printResult(
      await callBots<{ enabled: boolean }>(client, 'bots.standing.setEnabled', {
        callerSessionId: callerSessionId(),
        id: getRequiredStringFlag(flags, 'id'),
        enabled: false
      }),
      json,
      () => 'Paused. Only your owner can turn it on again, on your page in the app.'
    )
  }
}
