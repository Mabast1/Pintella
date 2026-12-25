// Pintella: how every `meeting` and `demo` command calls the host and names a colleague.
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { MeetingsActionResult } from '../../shared/octotek/meetings'
import { getPresentStringFlag } from '../arguments/flags'
import { findBot } from '../bots/bot'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { meetingsRefusalMessage } from './meeting-refusals'

// Joining sends each colleague's picture first, and a rehearsal waits for a written answer.
const TIMEOUT_MS = 90_000

/** Calls one meetings method; a refusal code becomes a failure with a plain sentence. */
export async function ask<T>(ctx: HandlerContext, method: string, params: object = {}) {
  // A colleague's token means something only on its own host.
  const botToken = ctx.client.isRemote ? undefined : readInjectedBotToken()
  const response = await ctx.client.call<MeetingsActionResult<T>>(
    method,
    { ...(botToken ? { botToken } : {}), ...params },
    { timeoutMs: TIMEOUT_MS }
  )
  const result = response.result
  if (!result.ok) {
    throw new RuntimeClientError(result.error, meetingsRefusalMessage(result.error))
  }
  return { ...response, result: result.value }
}

/** `--bot` as params; left out, the host takes the calling colleague. */
export async function botParam(ctx: HandlerContext): Promise<{ botId?: string }> {
  const selector = getPresentStringFlag(ctx.flags, 'bot')
  return selector ? { botId: (await findBot(ctx.client, selector)).id } : {}
}
