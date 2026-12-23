// A standing instruction's Composio tools, called with the owner's project key as the colleague's own
// Composio user, so only apps signed in for that colleague answer.
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { StandingRead, StandingStep } from '../../../shared/bots/standing-instruction'
import type { ComposioApi } from '../../composio/composio-api'
import {
  ComposioKeyRejectedError,
  ComposioKeyScopeError,
  ComposioLimitError,
  ComposioNeedsOwnSignInError,
  ComposioNotFoundError
} from '../../composio/composio-api-errors'
import type { StandingOutcome } from '../standing-instruction-actions'
import { type StandingToolDefinition, toolDefinitionHash } from './standing-tool-definition'
import { StandingTargetRefused } from './standing-target-refused'

type ComposioTarget = Extract<StandingRead['target'] | StandingStep['target'], { via: 'composio' }>

export type ComposioTargetDeps = {
  withKey: <T>(call: (api: ComposioApi) => Promise<T>) => Promise<T>
  /** The colleague's own Composio session. */
  sessionOf: (botId: string) => Promise<string>
}

const Tool = lazyZodSchema(() =>
  z.object({
    slug: z.string(),
    description: z.string().nullish(),
    toolkit: z.object({ slug: z.string() }),
    input_parameters: z.unknown(),
    tags: z.array(z.string()).nullish()
  })
)
const Answer = lazyZodSchema(() => z.object({ data: z.unknown(), error: z.string().nullish() }))

export type ComposioTool = StandingToolDefinition & { toolkit: string }

export async function composioTool(deps: ComposioTargetDeps, slug: string): Promise<ComposioTool> {
  const tool = await deps.withKey((api) => api.send(`/tools/${encodeURIComponent(slug)}`, Tool))
  return {
    name: tool.slug,
    description: tool.description ?? '',
    inputSchema: tool.input_parameters,
    readOnly: tool.tags?.includes('readOnlyHint') === true,
    toolkit: tool.toolkit.slug
  }
}

/** Composio refused before running anything. */
const refusedOutright = (error: unknown): error is Error =>
  error instanceof ComposioKeyRejectedError ||
  error instanceof ComposioKeyScopeError ||
  error instanceof ComposioLimitError ||
  error instanceof ComposioNeedsOwnSignInError ||
  error instanceof ComposioNotFoundError

async function callTool(
  deps: ComposioTargetDeps,
  botId: string,
  target: ComposioTarget,
  input: Record<string, unknown>
): Promise<z.infer<typeof Answer>> {
  let session: string
  try {
    const tool = await composioTool(deps, target.tool)
    if (tool.toolkit !== target.toolkit || toolDefinitionHash(tool) !== target.definitionHash) {
      throw new StandingTargetRefused(
        `${target.tool} changed since you confirmed it. Confirm this instruction again.`
      )
    }
    session = await deps.sessionOf(botId)
  } catch (error) {
    // Nothing was asked of the app yet.
    throw error instanceof StandingTargetRefused
      ? error
      : new StandingTargetRefused(error instanceof Error ? error.message : 'Composio refused it.')
  }
  try {
    return await deps.withKey((api) =>
      api.send(`/tool_router/session/${encodeURIComponent(session)}/execute`, Answer, {
        method: 'POST',
        timeoutMs: 120_000,
        body: { tool_slug: target.tool, arguments: input }
      })
    )
  } catch (error) {
    throw refusedOutright(error) ? new StandingTargetRefused(error.message) : error
  }
}

export async function readFromComposio(
  deps: ComposioTargetDeps,
  botId: string,
  target: ComposioTarget,
  input: Record<string, unknown>
): Promise<unknown> {
  const answer = await callTool(deps, botId, target, input)
  if (answer.error) {
    throw new StandingTargetRefused(answer.error.slice(0, 300))
  }
  return answer.data
}

export async function stepInComposio(
  deps: ComposioTargetDeps,
  botId: string,
  target: ComposioTarget,
  input: Record<string, unknown>
): Promise<StandingOutcome> {
  const answer = await callTool(deps, botId, target, input)
  return answer.error
    ? { status: 'failed', summary: answer.error.slice(0, 300) }
    : { status: 'done', summary: 'Done' }
}
