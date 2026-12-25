// Security boundary: meetings and demos act with the owner's account, so every method must refuse a
// caller that does not work for the owner, before it reaches the meetings service.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installMeetingsForRpc } from '../../../../octotek/meetings/meetings-rpc-slot'
import type { RpcContext } from '../../core'
import { MEETINGS_METHODS } from './meetings'
import { onlyLiveCall } from './meetings-method-support'

const reached = vi.fn(async () => {
  throw new Error('the meetings service was reached')
})

afterEach(() => reached.mockClear())

describe('meetings.* is only for work done for the owner', () => {
  it.each(MEETINGS_METHODS.map((entry) => [entry.name, entry] as const))(
    '%s refuses a colleague whose run has ended',
    async (_name, entry) => {
      installMeetingsForRpc(reached)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads only the caller and the runtime's bots.
      const context = {
        caller: { kind: 'local-cli' },
        runtime: { bots: { enabled: () => true, list: () => [] } }
      } as unknown as RpcContext
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate answers before any other param is read.
      const handler = entry.handler as (params: object, context: RpcContext) => Promise<unknown>
      expect(await handler({ botToken: 'ended', botId: 'b1' }, context)).toEqual({
        ok: false,
        error: 'meetings_owner_only'
      })
      expect(reached).not.toHaveBeenCalled()
    }
  )
})

describe('the call a demo command means', () => {
  const call = (id: string, state: 'in_call' | 'joining' | 'left', botId = 'b1') => ({
    id,
    state: 'in_call' as const,
    colleagues: [{ botId, state, primary: true }]
  })

  it('is the one call the colleague is in, and never a guess', () => {
    expect(onlyLiveCall([call('m1', 'in_call'), call('m2', 'left')], 'b1')).toEqual({
      ok: true,
      value: 'm1'
    })
    expect(onlyLiveCall([call('m1', 'in_call', 'b2')], 'b1')).toEqual({
      ok: false,
      error: 'no_live_call'
    })
    expect(onlyLiveCall([call('m1', 'in_call'), call('m2', 'in_call')], 'b1')).toEqual({
      ok: false,
      error: 'several_live_calls'
    })
  })
})
