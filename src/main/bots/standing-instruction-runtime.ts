// The runtime's one set of standing instruction pieces, joined to the apps this host can reach.
import type { Bot } from '../../shared/bot-types'
import { makeAutomationResultNote } from '../../shared/bots/automations/bot-automation-result-note'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { composioServerOf } from '../composio/composio-bot-tool'
import { sessionMcpLaunchTools } from '../mcp-servers/session-mcp-launch'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { composioBotsOf } from '../runtime/rpc/methods/bots/composio/bots-composio'
import { botTurns, runtimeBotAutomationSessions } from './runs/bot-automation-sessions'
import { systemBackgroundRunPower } from './automations/bot-background-run-power'
import { requireStructuredHost, runtimeBotChats } from './chats/bot-chat-session'
import { runtimeBotOwnerNotice } from './automations/bot-could-not-finish'
import { botHomeFolder } from './workspaces/bot-home'
import { resolveBotMcpWorkspaceKey } from './workspaces/bot-project-session-context'
import { runtimeNoteToChat } from './runs/bot-run-result-note'
import { watchBotTurnEnds } from './runs/bot-run-turn-watch'
import { StandingInstructionActions } from './standing-instruction-actions'
import { StandingInstructionLauncher, type StandingLaunchDeps } from './standing-instruction-launch'
import { standingNotice, standingToldText } from './standing-instruction-notice'
import type { McpTargetDeps } from './standing-targets/mcp-target'
import { StandingTargets, type StandingTargetsDeps } from './standing-targets/standing-targets'

export type StandingInstructions = {
  actions: StandingInstructionActions
  runs: StandingInstructionLauncher
  targetDeps: StandingTargetsDeps
}

const instances = new WeakMap<OrcaRuntimeService, StandingInstructions>()

export function standingInstructionsOf(runtime: OrcaRuntimeService): StandingInstructions {
  const existing = instances.get(runtime)
  if (existing) {
    return existing
  }
  const { standing } = runtime.parts.bots
  const targetDeps: StandingTargetsDeps = {
    botOf: (botId) => runtime.parts.bots.records.list().find((bot) => bot.id === botId) ?? null,
    connector: { cloud: () => runtime.parts.bots.getConnectorCloud(), runtime },
    mcp: { servers: (bot) => mcpServersOf(runtime, bot) },
    composio: {
      withKey: (call) => composioBotsOf(runtime).withKey(call),
      sessionOf: (botId) => composioBotsOf(runtime).ensureTool(botId)
    },
    http: { secret: (ref) => standing.secrets.read(ref) }
  }
  const targets = new StandingTargets(targetDeps)
  const actions = new StandingInstructionActions({
    store: standing.store,
    log: standing.log,
    now: Date.now,
    perform: (...args) => targets.perform(...args),
    sendDraft: (...args) => targets.sendDraft(...args)
  })
  const runs = new StandingInstructionLauncher({
    records: standing,
    run: {
      store: standing.store,
      log: standing.log,
      actions,
      read: (...args) => targets.read(...args),
      now: Date.now
    },
    sessions: runtimeBotAutomationSessions(runtime),
    watchTurns: async () => watchBotTurnEnds(await requireStructuredHost(runtime)),
    stop: { stopTurn: botTurns.stop, turnRunning: botTurns.running },
    marked: (sessionId) =>
      runtime.parts.bots.botChatTreeIndex?.lookAroundChanged(new Set([sessionId])),
    power: systemBackgroundRunPower(),
    ended: tellOwner(runtime)
  })
  const made = { actions, runs, targetDeps }
  instances.set(runtime, made)
  return made
}

/** The servers the colleague's own chats get, minus Composio's, whose apps are called directly. */
async function mcpServersOf(
  runtime: OrcaRuntimeService,
  bot: Bot
): Promise<Awaited<ReturnType<McpTargetDeps['servers']>>> {
  const cwd = botHomeFolder(bot)
  const { tools } = await sessionMcpLaunchTools(
    bot,
    { provider: bot.agent, location: { workspaceId: folderWorkspaceKey(bot.folderWorkspaceId) } },
    cwd,
    {
      isHostMcpEnabled: () =>
        runtime.parts.bots.records.list().find(({ id }) => id === bot.id)?.hostMcpServers === true,
      workspaceKey: resolveBotMcpWorkspaceKey(bot, runtime)
    }
  )
  const env: Record<string, string> = { ...tools.env, ...tools.commandEnv }
  const composio = composioServerOf(tools.servers)?.name
  return {
    cwd,
    servers: tools.servers
      .filter(({ name }) => name !== composio)
      .map((server) =>
        'url' in server && server.headers
          ? {
              ...server,
              // An agent's own CLI would fill these in from its environment.
              headers: Object.fromEntries(
                Object.entries(server.headers).map(([header, value]) => [
                  header,
                  value.replace(/\$\{(\w+)\}/g, (whole, name: string) => env[name] ?? whole)
                ])
              )
            }
          : server
      )
  }
}

/** A notice passes by, so what a run told its owner also stays in their Home Chat. */
function tellOwner(runtime: OrcaRuntimeService): StandingLaunchDeps['ended'] {
  const noteToChat = runtimeNoteToChat(runtime, runtimeBotChats(runtime))
  return (bot, instruction, { ok, counts }, { failed, runId }) => {
    if (bot.paused) {
      return
    }
    const { id, name, steps, automationId, watch } = instruction
    const told = standingToldText(runtime.parts.bots.standing.log.ofRun(runId), steps)
    if (told) {
      noteToChat(
        bot,
        'owner',
        makeAutomationResultNote({
          automationId: automationId ?? id,
          automationName: name,
          botName: bot.name,
          runId,
          trigger: watch.kind,
          outcome: 'finished',
          result: told,
          at: Date.now()
        })
      ).catch((error: unknown) =>
        console.warn('[bots] could not add what a standing instruction told to the Chat', error)
      )
    }
    const notice = standingNotice({
      bot: bot.name,
      name,
      counts,
      told,
      newlyFailed: !ok && !failed && bot.notifications.couldNotFinish
    })
    if (notice) {
      runtimeBotOwnerNotice(runtime).notify({
        id: `bot-standing-instruction:${id}`,
        ...notice,
        worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
        botId: bot.id
      })
    }
  }
}
