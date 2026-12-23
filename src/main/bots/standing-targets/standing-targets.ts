// Where a standing instruction's reads and steps go, and what an error on the way means.
import type { Bot } from '../../../shared/bot-types'
import type { StandingRead, StandingStep } from '../../../shared/bots/standing-instruction'
import type { StandingOutcome } from '../standing-instruction-actions'
import { type ComposioTargetDeps, readFromComposio, stepInComposio } from './composio-target'
import { type ConnectorTargetDeps, readFromConnector, stepInConnector } from './connector-target'
import {
  googleRefusedOutright,
  readFromGoogle,
  sendSavedDraft,
  stepInGoogle
} from './google-target'
import { type HttpTargetDeps, readFromHttp, stepInHttp } from './http-target'
import { type McpTargetDeps, readFromMcp, stepInMcp } from './mcp-target'
import { StandingTargetRefused } from './standing-target-refused'

const TIMEOUT_MS = 180_000

export type StandingTargetsDeps = {
  botOf: (botId: string) => Bot | null
  connector: ConnectorTargetDeps
  mcp: McpTargetDeps
  composio: ComposioTargetDeps
  http: HttpTargetDeps
}

export class StandingTargets {
  constructor(private readonly deps: StandingTargetsDeps) {}

  read(botId: string, { target }: StandingRead, input: Record<string, unknown>): Promise<unknown> {
    const bot = this.botOf(botId)
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    switch (target.via) {
      case 'google':
        return readFromGoogle(bot, target, input)
      case 'connector':
        return readFromConnector(this.deps.connector, bot, target, input, signal)
      case 'mcp':
        return readFromMcp(this.deps.mcp, bot, target, input, signal)
      case 'composio':
        return readFromComposio(this.deps.composio, botId, target, input)
      case 'http':
        return readFromHttp(this.deps.http, target, input, signal)
    }
  }

  perform(
    botId: string,
    step: StandingStep,
    input: Record<string, unknown>,
    options: { hold: boolean }
  ): Promise<StandingOutcome> {
    return settled(() => this.step(this.botOf(botId), step, input, options))
  }

  sendDraft(botId: string, draftRef: string): Promise<StandingOutcome> {
    return settled(() => sendSavedDraft(this.botOf(botId), draftRef))
  }

  private step(
    bot: Bot,
    step: StandingStep,
    input: Record<string, unknown>,
    options: { hold: boolean }
  ): Promise<StandingOutcome> {
    const { target } = step
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    switch (target.via) {
      case 'google':
        return stepInGoogle(bot, step, target.operation, input, options)
      case 'connector':
        return stepInConnector(this.deps.connector, bot, target, input, signal)
      case 'mcp':
        return stepInMcp(this.deps.mcp, bot, target, input, signal)
      case 'composio':
        return stepInComposio(this.deps.composio, bot.id, target, input)
      case 'http':
        return stepInHttp(this.deps.http, target, input, signal)
    }
  }

  private botOf(botId: string): Bot {
    const bot = this.deps.botOf(botId)
    if (!bot) {
      throw new StandingTargetRefused('That colleague is gone.')
    }
    return bot
  }
}

/** A refusal means nothing changed; anything else may have, and the caller never repeats it. */
async function settled(run: () => Promise<StandingOutcome>): Promise<StandingOutcome> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof StandingTargetRefused || (await googleRefusedOutright(error))) {
      return { status: 'failed', summary: error instanceof Error ? error.message : 'Refused.' }
    }
    throw error
  }
}
