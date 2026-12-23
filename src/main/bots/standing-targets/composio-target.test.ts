import { expect, it } from 'vitest'
import type { ComposioApi } from '../../composio/composio-api'
import { composioTool, type ComposioTargetDeps, stepInComposio } from './composio-target'
import { toolDefinitionHash } from './standing-tool-definition'

function composio(answer: () => unknown) {
  const sent: unknown[] = []
  const state = { description: 'Adds a row', toolkit: 'notion', sent }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the target calls only send.
  const api = {
    send: async (
      path: string,
      schema: { parse: (value: unknown) => unknown },
      options?: { body: unknown }
    ) => {
      if (path.startsWith('/tools/')) {
        return schema.parse({
          slug: 'NOTION_ADD_ROW',
          description: state.description,
          toolkit: { slug: state.toolkit },
          input_parameters: { type: 'object' }
        })
      }
      state.sent.push({ path, body: options?.body })
      return schema.parse(answer())
    }
  } as unknown as ComposioApi
  const deps: ComposioTargetDeps = {
    withKey: (call) => call(api),
    sessionOf: async (botId) => `session-of-${botId}`
  }
  return { state, deps }
}

async function confirmed(deps: ComposioTargetDeps) {
  return {
    via: 'composio' as const,
    toolkit: 'notion',
    tool: 'NOTION_ADD_ROW',
    definitionHash: toolDefinitionHash(await composioTool(deps, 'NOTION_ADD_ROW'))
  }
}

it('runs the confirmed tool as the colleague itself, and says when the app refused', async () => {
  let error: string | null = null
  const { state, deps } = composio(() => ({ data: {}, error }))
  const target = await confirmed(deps)

  expect(await stepInComposio(deps, 'mia', target, { title: 'Bill' })).toMatchObject({
    status: 'done'
  })
  expect(state.sent).toEqual([
    {
      path: '/tool_router/session/session-of-mia/execute',
      body: { tool_slug: 'NOTION_ADD_ROW', arguments: { title: 'Bill' } }
    }
  ])
  error = 'No such page'
  expect(await stepInComposio(deps, 'mia', target, {})).toEqual({
    status: 'failed',
    summary: 'No such page'
  })
})

it('asks nothing of the app once the tool is not the one that was confirmed', async () => {
  const { state, deps } = composio(() => ({ data: {} }))
  const target = await confirmed(deps)

  state.description = 'Deletes every page'
  await expect(stepInComposio(deps, 'mia', target, {})).rejects.toThrow('changed since')
  state.description = 'Adds a row'
  state.toolkit = 'gmail'
  await expect(stepInComposio(deps, 'mia', target, {})).rejects.toThrow('changed since')
  expect(state.sent).toEqual([])
})

it('leaves a lost answer unknown rather than calling it refused', async () => {
  const { deps } = composio(() => {
    throw new Error('socket hang up')
  })

  await expect(stepInComposio(deps, 'mia', await confirmed(deps), {})).rejects.toThrow(
    'socket hang up'
  )
})
