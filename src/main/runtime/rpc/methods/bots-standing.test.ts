import { expect, it } from 'vitest'
import { DESKTOP_RPC_CALLER, LOCAL_CLI_RPC_CALLER } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import { BOT_STANDING_METHODS } from './bots-standing'

const PARAMS: Record<string, unknown> = {
  'bots.standing.proposal': { id: 'p' },
  'bots.standing.confirm': { id: 'p', steps: [], keys: {} },
  'bots.standing.decline': { id: 'p' },
  'bots.standing.choose': { id: 'i', steps: [] },
  'bots.standing.setAllPaused': { paused: false },
  'bots.standing.remove': { id: 'i' },
  'bots.standing.tryNow': { id: 'i' },
  'bots.standing.answer': { key: 'k', answer: 'do', edited: {} }
}

async function call(name: string, context: Partial<RpcContext>): Promise<unknown> {
  const method = BOT_STANDING_METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`missing ${name}`)
  }
  const reached = new Proxy(
    {},
    {
      get: () => {
        throw new Error('reached the runtime')
      }
    }
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the refusal comes before the handler reads anything typed.
  const handler = method.handler as (params: unknown, context: unknown) => unknown
  return handler(method.params?.parse(PARAMS[name]), { runtime: reached, ...context })
}

const REFUSED = 'Only your owner can do that, in the app.'

it.each(Object.keys(PARAMS))(
  '%s is a person’s press, never a colleague’s or a plugin’s',
  async (name) => {
    const attempt = (context: Partial<RpcContext>) =>
      Promise.resolve().then(() => call(name, context))

    await expect(attempt({ caller: LOCAL_CLI_RPC_CALLER })).rejects.toThrow(REFUSED)
    await expect(
      attempt({ caller: { kind: 'paired-device', deviceId: 'd', agent: true } })
    ).rejects.toThrow(REFUSED)
    await expect(attempt({})).rejects.toThrow(REFUSED)
    await expect(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads only that a plugin is there.
      attempt({ caller: DESKTOP_RPC_CALLER, plugin: { id: 'x' } } as unknown as Partial<RpcContext>)
    ).rejects.toThrow(REFUSED)
    await expect(attempt({ caller: DESKTOP_RPC_CALLER })).rejects.toThrow('reached the runtime')
  }
)

it('gates every method that gives permission or acts', () => {
  const open = [
    'bots.standing.list',
    'bots.standing.tools',
    'bots.standing.propose',
    'bots.standing.setEnabled'
  ]
  expect(BOT_STANDING_METHODS.map(({ name }) => name).sort()).toEqual(
    [...open, ...Object.keys(PARAMS)].sort()
  )
})
