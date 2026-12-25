// What a project's intent adds to a bot's session rules, after the project's own instructions.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { withIntent } from './bot-project-intent'

/** A bot's session rules, which already hold its project's instructions, with the project's intent. */
export function withProjectIntent(
  bound: string | null,
  bot: Pick<Bot, 'projectId'> | null,
  record: Pick<AgentSessionRecord, 'sessionId' | 'providerHandleChain'>,
  eachStart: boolean | undefined
): Promise<string | null> {
  // A resumed agent keeps its earlier conversation, so its next turn brings the intent.
  const delivered = eachStart === true || record.providerHandleChain.length === 0
  return withIntent(bound, record.sessionId, bot?.projectId, delivered)
}
