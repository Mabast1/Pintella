// A standing instruction's MCP tools: the same servers the colleague's own chats get, by the same
// relay, so a saved key or sign-in never reaches this file. Each call opens and closes its own client.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { spawnProcess } from '@orca/process-host'
import { forceTerminateProcessTree } from '@orca/process-host/process-tree-termination'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { Bot } from '../../../shared/bot-types'
import type { BotToolServer } from '../../../shared/bot-tools'
import type { StandingRead, StandingStep } from '../../../shared/bots/standing-instruction'
import { prepareLinuxFdClosingLaunch } from '../../daemon/launch/daemon-fd-closing-exec'
import {
  ChildStdioMcpTransport,
  logChildStderr
} from '../../mcp-servers/shared-process/child-stdio-mcp-transport'
import { prepareMcpCommandLaunch } from '../../mcp-servers/shared-process/shared-mcp-processes'
import type { StandingOutcome } from '../standing-instruction-actions'
import { type StandingToolDefinition, toolDefinitionHash } from './standing-tool-definition'
import { StandingTargetRefused } from './standing-target-refused'

type McpTarget = Extract<StandingRead['target'] | StandingStep['target'], { via: 'mcp' }>

const CONNECT_TIMEOUT_MS = 45_000
const CALL_TIMEOUT_MS = 120_000
const MAX_TOOL_PAGES = 20
// JSON-RPC's "I never ran it": no such method, or arguments it wouldn't take.
const NEVER_RAN = new Set([-32600, -32601, -32602])

export type McpTargetDeps = {
  /** The colleague's servers ready to connect to, each header value filled in. */
  servers: (bot: Bot) => Promise<{ servers: readonly BotToolServer[]; cwd: string }>
}

type Opened = { client: Client; close: () => Promise<void> }

async function transportFor(
  server: BotToolServer,
  cwd: string
): Promise<{ transport: Transport; stop: () => void }> {
  if ('url' in server) {
    const { StreamableHTTPClientTransport } =
      await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
    const transport = new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: { headers: server.headers ?? {} }
    })
    return { transport, stop: () => {} }
  }
  const launch = await prepareLinuxFdClosingLaunch(() => prepareMcpCommandLaunch(server, cwd))
  const child: ChildProcessWithoutNullStreams = spawnProcess({
    ...launch,
    stdio: 'pipe',
    // Its own process group on POSIX, so stopping it takes `npx`'s children too.
    detached: process.platform !== 'win32',
    timeoutMs: null
  })
  child.on('error', () => {})
  logChildStderr(server.name, child)
  return {
    transport: new ChildStdioMcpTransport(child),
    stop: () => void forceTerminateProcessTree(child)
  }
}

async function open(deps: McpTargetDeps, bot: Bot, name: string): Promise<Opened> {
  const { servers, cwd } = await deps.servers(bot)
  const server = servers.find((entry) => entry.name === name)
  if (!server) {
    throw new StandingTargetRefused(`${bot.name} no longer has ${name}.`)
  }
  let stop = () => {}
  try {
    const { Client: McpClient } = await import('@modelcontextprotocol/sdk/client/index.js')
    const client = new McpClient({ name: 'pintella', version: '1.0.0' })
    const connection = await transportFor(server, cwd)
    stop = connection.stop
    await client.connect(connection.transport, { timeout: CONNECT_TIMEOUT_MS })
    return {
      client,
      close: async () => {
        await client.close().catch(() => {})
        stop()
      }
    }
  } catch (error) {
    stop()
    console.warn(`[bots] ${name} could not be reached for a standing instruction`, error)
    throw new StandingTargetRefused(`Couldn't connect to ${name}.`)
  }
}

async function toolsOf(client: Client): Promise<StandingToolDefinition[]> {
  const tools: StandingToolDefinition[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
    const answer = await client.listTools(cursor ? { cursor } : {}, { timeout: CONNECT_TIMEOUT_MS })
    tools.push(
      ...answer.tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? '',
        inputSchema: tool.inputSchema,
        readOnly: tool.annotations?.readOnlyHint === true
      }))
    )
    cursor = answer.nextCursor
    if (!cursor) {
      break
    }
  }
  return tools
}

/** The names of the servers the colleague's chats get. */
export async function mcpServerNames(deps: McpTargetDeps, bot: Bot): Promise<string[]> {
  return (await deps.servers(bot)).servers.map((server) => server.name)
}

export async function mcpTools(
  deps: McpTargetDeps,
  bot: Bot,
  serverName: string
): Promise<StandingToolDefinition[]> {
  const opened = await open(deps, bot, serverName)
  try {
    return await toolsOf(opened.client)
  } finally {
    await opened.close()
  }
}

type ToolAnswer = { failed: boolean; content: unknown; text: string }

async function callTool(
  deps: McpTargetDeps,
  bot: Bot,
  target: McpTarget,
  input: Record<string, unknown>,
  signal: AbortSignal
): Promise<ToolAnswer> {
  const opened = await open(deps, bot, target.serverId)
  try {
    const tools = await toolsOf(opened.client).catch(() => {
      throw new StandingTargetRefused(`${target.serverId} didn't list its tools.`)
    })
    const tool = tools.find((entry) => entry.name === target.tool)
    if (!tool || toolDefinitionHash(tool) !== target.definitionHash) {
      throw new StandingTargetRefused(
        `${target.tool} changed since you confirmed it. Confirm this instruction again.`
      )
    }
    signal.throwIfAborted()
    const answer = await opened.client
      .callTool({ name: target.tool, arguments: input }, undefined, {
        signal,
        timeout: CALL_TIMEOUT_MS
      })
      .catch((error: unknown) => {
        const code = error instanceof Error && 'code' in error ? error.code : null
        if (typeof code === 'number' && NEVER_RAN.has(code)) {
          throw new StandingTargetRefused(`${target.serverId} refused it.`)
        }
        throw error
      })
    const content = Array.isArray(answer.content) ? answer.content : []
    return {
      failed: answer.isError === true,
      content: answer.structuredContent ?? content,
      text: content
        .flatMap((part) =>
          part?.type === 'text' && typeof part.text === 'string' ? part.text : []
        )
        .join('\n')
        .trim()
    }
  } finally {
    await opened.close()
  }
}

export async function readFromMcp(
  deps: McpTargetDeps,
  bot: Bot,
  target: McpTarget,
  input: Record<string, unknown>,
  signal: AbortSignal
): Promise<unknown> {
  const answer = await callTool(deps, bot, target, input, signal)
  if (answer.failed) {
    throw new StandingTargetRefused(answer.text.slice(0, 300) || `${target.serverId} refused it.`)
  }
  return answer.text || answer.content
}

export async function stepInMcp(
  deps: McpTargetDeps,
  bot: Bot,
  target: McpTarget,
  input: Record<string, unknown>,
  signal: AbortSignal
): Promise<StandingOutcome> {
  const answer = await callTool(deps, bot, target, input, signal)
  return answer.failed
    ? { status: 'failed', summary: answer.text.slice(0, 300) || `${target.serverId} refused it.` }
    : { status: 'done', summary: 'Done' }
}
