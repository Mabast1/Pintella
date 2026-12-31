// A standing instruction's reads and steps in the chat and issue apps a colleague is connected to.
import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import type { Bot } from '../../../shared/bot-types'
import {
  ConnectorActionArgs,
  type ConnectorActionResponse
} from '../../../shared/connector-action-contract'
import type { ConnectorCloudFeature } from '../../../shared/connectors/connector-cloud-contract'
import { CONNECTOR_CLOUD_SCOPED_ACTIONS_FEATURE } from '../../../shared/connector-cloud-features'
import {
  isChatAppSource,
  isLocalChatAppSource,
  wrongSourceRefusal
} from '../../../shared/connectors/chat-app-registry'
import { CONNECTOR_SOURCE_NAMES } from '../../../shared/connectors/external-conversation-link'
import type { StandingRead, StandingStep } from '../../../shared/bots/standing-instruction'
import { postConnectorAction } from '../../connector-cloud/connector-actions'
import type { ConnectorTransport } from '../../connector-cloud/connector-machine'
import { slackActionArgs } from '../../connector-cloud/connector-slack-text'
import {
  getLocalChatActions,
  type LocalChatActionRuntime
} from '../../local-connectors/chat-actions'
import type { StandingOutcome } from '../standing-instruction-actions'
import { StandingTargetRefused } from './standing-target-refused'
import { shapeOfJsonSchema, type StandingShape } from './standing-tool-definition'

type ConnectorTarget = Extract<
  StandingRead['target'] | StandingStep['target'],
  { via: 'connector' }
>
type Verb = ConnectorTarget['verb']

/** What a card may fix or leave open for each verb; files, cards and buttons stay with chats. */
export const CONNECTOR_STANDING_FIELDS: Record<Verb, readonly string[]> = {
  read: ['ref', 'limit', 'before'],
  find: ['ref', 'of', 'workspace', 'search'],
  check: ['ref'],
  post: ['ref', 'text', 'title', 'fields', 'parent'],
  react: ['ref', 'emoji'],
  edit: ['ref', 'text'],
  set: ['ref', 'fields']
}

/** What a chat or issue app's read or step takes; null for a verb there isn't. */
export function connectorStandingShape(verb: string): StandingShape | null {
  if (!Object.hasOwn(CONNECTOR_STANDING_FIELDS, verb)) {
    return null
  }
  const fields: Record<string, readonly string[]> = CONNECTOR_STANDING_FIELDS
  const args = shapeOfJsonSchema(
    z.toJSONSchema(ConnectorActionArgs, { io: 'input', unrepresentable: 'any' })
  )
  return {
    closed: true,
    required: verb === 'find' ? [] : ['ref'],
    properties: Object.fromEntries(
      fields[verb].map((field) => [field, args.properties[field] ?? { type: 'string' }])
    )
  }
}

export type ConnectorCloud = ConnectorTransport & {
  cloudFeatures(): ReadonlySet<string> | null
}

export type ConnectorTargetDeps = {
  cloud: () => ConnectorCloud | null
  runtime: LocalChatActionRuntime
}

/** The cloud's answer; throws when it can't say whether anything happened. */
async function act(
  deps: ConnectorTargetDeps,
  bot: Bot,
  target: ConnectorTarget,
  input: Record<string, unknown>,
  signal: AbortSignal
): Promise<ConnectorActionResponse> {
  const { source, verb } = target
  const app = CONNECTOR_SOURCE_NAMES[source]
  const { ref: place, ...fields } = input
  const ref = typeof place === 'string' && place.trim() ? place.trim() : undefined
  const unknown = Object.keys(input).find(
    (field) => !CONNECTOR_STANDING_FIELDS[verb].includes(field)
  )
  const parsed = ConnectorActionArgs.safeParse(fields)
  if (unknown || !parsed.success || (place !== undefined && !ref)) {
    throw new StandingTargetRefused(`${app} can't take that step as it is filled in.`)
  }
  if (!ref && verb !== 'find') {
    throw new StandingTargetRefused(`Say where in ${app}.`)
  }
  const wrongApp =
    wrongSourceRefusal(source, ref) ??
    wrongSourceRefusal(source, parsed.data.workspace, { explicitOnly: true })
  if (wrongApp) {
    throw new StandingTargetRefused(`That place isn't in ${app}.`)
  }
  // Minted here, so the retries below post at most once.
  const args = { ...parsed.data, ...(verb === 'post' ? { postId: randomUUID() } : {}) }
  if (isLocalChatAppSource(source)) {
    const adapter = getLocalChatActions(source)
    if (!adapter) {
      throw new StandingTargetRefused(`${app} isn't available on this computer.`)
    }
    return adapter.act(
      { verb, ref, args },
      {
        bot,
        runtime: deps.runtime,
        wakingTarget: null,
        // The owner turned this instruction on, so its reads and posts are the owner's own.
        readIsFor: async () => ({ kind: 'owner' }),
        verified: true,
        signal
      }
    )
  }
  const cloud = deps.cloud()
  const features = cloud?.cloudFeatures()
  if (!cloud || !features) {
    throw new StandingTargetRefused(`${bot.name} isn't connected to ${app} right now.`)
  }
  const scoped = features.has(CONNECTOR_CLOUD_SCOPED_ACTIONS_FEATURE)
  const needed: ConnectorCloudFeature[] = [
    'actions',
    ...(args.title ? (['create'] as const) : []),
    ...(verb === 'set' ? (['set'] as const) : []),
    ...(args.search ? (['find.search'] as const) : [])
  ]
  if (
    needed.some((feature) => !features.has(feature)) ||
    (source !== 'slack' && isChatAppSource(source) && !scoped)
  ) {
    throw new StandingTargetRefused(`The connection to ${app} can't do that yet.`)
  }
  const answer = await postConnectorAction(
    cloud,
    {
      botId: bot.id,
      ...(scoped ? { source } : {}),
      verb,
      ...(ref ? { ref } : {}),
      args: source === 'slack' ? slackActionArgs(args) : args,
      // The words come from whatever started the run, so other colleagues never take them as the owner's.
      ...(verb === 'post' ? { turnFor: 'someone_else' as const } : {})
    },
    signal
  )
  if (answer.ok) {
    return answer.value
  }
  if (answer.status !== null && answer.status < 500 && answer.error !== 'post_uncertain') {
    throw new StandingTargetRefused(`${app} refused it${answer.error ? ` (${answer.error})` : ''}.`)
  }
  throw new Error(`${app} gave no clear answer`)
}

export async function readFromConnector(
  deps: ConnectorTargetDeps,
  bot: Bot,
  target: ConnectorTarget,
  input: Record<string, unknown>,
  signal: AbortSignal
): Promise<unknown> {
  const answer = await act(deps, bot, target, input, signal)
  if (!answer.ok) {
    throw new StandingTargetRefused(answer.message)
  }
  return answer.result
}

export async function stepInConnector(
  deps: ConnectorTargetDeps,
  bot: Bot,
  target: ConnectorTarget,
  input: Record<string, unknown>,
  signal: AbortSignal
): Promise<StandingOutcome> {
  const answer = await act(deps, bot, target, input, signal)
  if (!answer.ok) {
    return {
      status: answer.refusal === 'post_uncertain' ? 'unknown' : 'failed',
      summary: answer.message
    }
  }
  const { link, url } = answer.result
  const address = [link, url].find(
    (value): value is string => typeof value === 'string' && value.startsWith('https://')
  )
  return { status: 'done', summary: 'Done', ...(address ? { link: address } : {}) }
}
