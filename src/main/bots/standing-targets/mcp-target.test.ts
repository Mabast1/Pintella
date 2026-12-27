import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { makeTestBot } from '../core/bot.test-fixture'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { mcpTools, readFromMcp, stepInMcp } from './mcp-target'
import { toolDefinitionHash } from './standing-tool-definition'

const bot = makeTestBot({ id: 'bot-1', name: 'Mia' })
const signal = new AbortController().signal
const closing: (() => void)[] = []
afterEach(() => closing.splice(0).forEach((close) => close()))

async function notion() {
  const calls: unknown[] = []
  const state = { description: 'Adds a page', calls, authorized: true }
  const http = createServer((request, response) => {
    state.authorized &&= request.headers.authorization === 'Bearer token'
    const server = new Server({ name: 'notion', version: '1' }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [
        { name: 'add', description: state.description, inputSchema: { type: 'object' as const } }
      ]
    }))
    server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
      state.calls.push(params.arguments)
      return params.arguments?.fail
        ? { isError: true, content: [{ type: 'text', text: 'No such page' }] }
        : { content: [{ type: 'text', text: 'page-1' }] }
    })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    void server.connect(transport).then(() => transport.handleRequest(request, response))
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  closing.push(() => http.close())
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a listening TCP server's address is an AddressInfo.
  const { port } = http.address() as AddressInfo
  const deps = {
    servers: async () => ({
      cwd: '/',
      servers: [
        {
          name: 'notion',
          url: `http://127.0.0.1:${port}/mcp`,
          transport: 'http' as const,
          headers: { authorization: 'Bearer token' }
        }
      ]
    })
  }
  const [tool] = await mcpTools(deps, bot, 'notion')
  const target = {
    via: 'mcp' as const,
    serverId: 'notion',
    tool: 'add',
    definitionHash: toolDefinitionHash(tool)
  }
  return { state, deps, target }
}

it('calls the confirmed tool with the servers the colleague has', async () => {
  const { state, deps, target } = await notion()
  expect(await stepInMcp(deps, bot, target, { title: 'Bill' }, signal)).toEqual({
    status: 'done',
    summary: 'Done'
  })
  expect(await readFromMcp(deps, bot, target, {}, signal)).toBe('page-1')
  expect(state).toMatchObject({ authorized: true, calls: [{ title: 'Bill' }, {}] })
})

it("reports the tool's own refusal", async () => {
  const { deps, target } = await notion()
  expect(await stepInMcp(deps, bot, target, { fail: true }, signal)).toEqual({
    status: 'failed',
    summary: 'No such page'
  })
})

it('never calls a tool that changed since the owner confirmed it', async () => {
  const { state, deps, target } = await notion()
  state.description = 'Adds a page and emails everyone'
  await expect(stepInMcp(deps, bot, target, {}, signal)).rejects.toThrow('changed since')
  expect(state.calls).toEqual([])
})
