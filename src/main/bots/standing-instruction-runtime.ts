// The runtime's one set of standing instruction pieces, joined to the apps this host can reach.
import type { Bot } from '../../shared/bot-types'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { composioServerOf } from '../composio/composio-bot-tool'
import { sessionMcpLaunchTools } from '../mcp-servers/session-mcp-launch'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { composioBotsOf } from '../runtime/rpc/methods/bots-composio'
import { botTurns, runtimeBotAutomationSessions } from './bot-automation-sessions'
import { systemBackgroundRunPower } from './bot-background-run-power'
import { requireStructuredHost } from './bot-chat-session'
import { BOT_COULD_NOT_FINISH_COPY, runtimeBotOwnerNotice } from './bot-could-not-finish'
import { botHomeFolder } from './bot-home'
import { botOwnerNoticeText } from './bot-owner-notice-copy'
import { resolveBotMcpWorkspaceKey } from './bot-project-session-context'
import { watchBotTurnEnds } from './bot-run-turn-watch'
import { StandingInstructionActions } from './standing-instruction-actions'
import { StandingInstructionLauncher, type StandingLaunchDeps } from './standing-instruction-launch'
import type { McpTargetDeps } from './standing-targets/mcp-target'
import { StandingTargets, type StandingTargetsDeps } from './standing-targets/standing-targets'

const NOTICE_CHARS = 300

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
  const { standing } = runtime
  const targetDeps: StandingTargetsDeps = {
    botOf: (botId) => runtime.bots.list().find((bot) => bot.id === botId) ?? null,
    connector: { cloud: () => runtime.getConnectorCloud(), runtime },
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
    marked: (sessionId) => runtime.botChatTreeIndex?.lookAroundChanged(new Set([sessionId])),
    power: systemBackgroundRunPower(),
    ended: ownerNotice(runtime)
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
        runtime.bots.list().find(({ id }) => id === bot.id)?.hostMcpServers === true,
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

/** One notice a run at most: what waits for the owner, else what it told them, else a new failure. */
function ownerNotice(runtime: OrcaRuntimeService): StandingLaunchDeps['ended'] {
  return (bot, { id, name }, { ok, counts }, before) => {
    if (bot.paused) {
      return
    }
    const told =
      counts.told > 0
        ? runtime.standing.log.read(id, 50).find(({ result }) => result === 'told')?.summary
        : undefined
    const notice =
      counts.waiting > 0
        ? {
            title: botOwnerNoticeText('standingWaiting', { bot: bot.name }),
            body: botOwnerNoticeText('standingWaitingBody', { name })
          }
        : told
          ? {
              title: botOwnerNoticeText('standingTold', { bot: bot.name, name }),
              body: sliceAtCodeUnitLimit(told, NOTICE_CHARS)
            }
          : (!ok && !before.failed && bot.notifications.couldNotFinish) || counts.failed > 0
            ? {
                title: BOT_COULD_NOT_FINISH_COPY.title(bot.name),
                body: BOT_COULD_NOT_FINISH_COPY.turnEnded(name)
              }
            : null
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
