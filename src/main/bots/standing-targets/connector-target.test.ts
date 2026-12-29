import { expect, it, vi } from 'vitest'
import { makeTestBot } from '../core/bot.test-fixture'
import { type ConnectorCloud, stepInConnector } from './connector-target'

const bot = makeTestBot({ id: 'bot-1', name: 'Mia' })
const signal = new AbortController().signal
const post = { via: 'connector', source: 'slack', verb: 'post' } as const
const place = 'slack:T1:C1'

function slack(answer: Awaited<ReturnType<ConnectorCloud['call']>>) {
  const call = vi.fn(async (_path: string, _body: unknown) => answer)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the target calls only these two.
  const cloud = { call, cloudFeatures: () => new Set(['actions']) } as unknown as ConnectorCloud
  return { call, deps: { cloud: () => cloud, runtime: { parts: { bots: {} } } } }
}

it("posts as the colleague, never as the owner's own words", async () => {
  const { call, deps } = slack({ ok: true, value: { ok: true, result: {} } })
  const outcome = await stepInConnector(deps, bot, post, { ref: place, text: 'New lead' }, signal)
  expect(outcome.status).toBe('done')
  expect(call.mock.calls[0][1]).toMatchObject({
    botId: 'bot-1',
    verb: 'post',
    ref: place,
    turnFor: 'someone_else',
    args: { postId: expect.any(String) }
  })
})

it('refuses a field a card never offers before anything is sent', async () => {
  const { call, deps } = slack({ ok: true, value: { ok: true, result: {} } })
  const input = { ref: place, text: 'Hi', filePath: '/etc/passwd' }
  await expect(stepInConnector(deps, bot, post, input, signal)).rejects.toThrow('filled in')
  expect(call).not.toHaveBeenCalled()
})

it('says so when Slack may have posted', async () => {
  const { deps } = slack({
    ok: true,
    value: { ok: false, refusal: 'post_uncertain', message: 'May have posted' }
  })
  const outcome = await stepInConnector(deps, bot, post, { ref: place, text: 'Hi' }, signal)
  expect(outcome.status).toBe('unknown')
})
