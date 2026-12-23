// What a project adds to a bot's session rules: the project's instructions, then its intent.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { withIntent } from './bot-project-intent'
import type { BotProjectRuntimeEnvStore } from './bot-project-runtime-env'
import { appendBotBoundProjectInstructions } from './bot-project-session-context'

/** A bot's session rules with its project's instructions and intent added. */
export async function boundWithIntent(
  base: string | null,
  bot: Pick<Bot, 'projectId'> | null,
  store: BotProjectRuntimeEnvStore | undefined,
  record: Pick<AgentSessionRecord, 'sessionId' | 'providerHandleChain'>,
  eachStart: boolean | undefined
): Promise<string | null> {
  const bound = await appendBotBoundProjectInstructions(base, bot, store)
  // A resumed agent keeps its earlier conversation, so its next turn brings the intent.
  const delivered = eachStart === true || record.providerHandleChain.length === 0
  return withIntent(bound, record.sessionId, bot?.projectId, delivered)
}
