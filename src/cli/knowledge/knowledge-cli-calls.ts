// OctoTEK: how every `knowledge` command calls the host and prints what it answers.
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { KbResult } from '../../shared/octotek/knowledge'
import { KNOWLEDGE_HOST_FILES_ONLY } from '../../shared/rpc-contract/knowledge/knowledge-rpc'
import { resolveCallerFilePath } from '../arguments/caller-file-path'
import { getRequiredStringFlag } from '../arguments/flags'
import type { HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError, type RuntimeCallOptions } from '../runtime/connection/types'
import { knowledgeRefusalMessage } from './knowledge-format'

/** `--private`, and the colleague's run when one calls: the host checks whom it works for. */
function caller(ctx: HandlerContext): { private?: true; botToken?: string } {
  const botToken = ctx.client.isRemote ? undefined : readInjectedBotToken()
  return {
    ...(ctx.flags.get('private') === true ? { private: true as const } : {}),
    ...(botToken ? { botToken } : {})
  }
}

/** Calls one knowledge method; a refusal code becomes a failure with a plain sentence. */
export async function ask<T>(
  ctx: HandlerContext,
  method: string,
  params: object = {},
  options?: RuntimeCallOptions
) {
  const response = await ctx.client.call<KbResult<T>>(
    method,
    { ...caller(ctx), ...params },
    options
  )
  const result = response.result
  if (!result.ok) {
    throw new RuntimeClientError(result.error, knowledgeRefusalMessage(result.error))
  }
  return { ...response, result: result.value }
}

/** A path on this computer; the host reads and writes files itself, so a remote host cannot. */
export function localPath(ctx: HandlerContext, flag: string): string {
  const path = getRequiredStringFlag(ctx.flags, flag)
  if (ctx.client.isRemote) {
    throw new RuntimeClientError(
      KNOWLEDGE_HOST_FILES_ONLY,
      knowledgeRefusalMessage(KNOWLEDGE_HOST_FILES_ONLY)
    )
  }
  return resolveCallerFilePath(path, ctx.cwd)
}

/** Human output as formatted; `--json` as `json` shapes it, so quoted text is named as such. */
export function print<T>(
  ctx: HandlerContext,
  response: Awaited<ReturnType<typeof ask<T>>>,
  format: (value: T) => string,
  json?: (value: T) => unknown
): void {
  if (ctx.json && json) {
    printResult({ ...response, result: json(response.result) }, true, () => '')
    return
  }
  printResult(response, ctx.json, format)
}
