import { expect, it, vi } from 'vitest'
import type { StandingStep } from '../../../shared/bots/standing-instruction'
import { readFromHttp, stepInHttp } from './http-target'
import { StandingTargetRefused } from './standing-target-refused'

type HttpTarget = Extract<StandingStep['target'], { via: 'http' }>
const target: HttpTarget = {
  via: 'http',
  origin: 'https://api.example.com',
  path: '/v1/rows',
  method: 'POST',
  auth: { secretRef: 'key-1', header: 'Authorization', prefix: 'Bearer ' }
}
const signal = new AbortController().signal

function api(status: number, body = '{}') {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(body, { status }))
  return { fetch, deps: { fetch, secret: async (ref: string) => (ref === 'key-1' ? 'k' : null) } }
}

it('sends the fields and the saved key to the confirmed address only', async () => {
  const { fetch, deps } = api(201)
  expect((await stepInHttp(deps, target, { name: 'Dana' }, signal)).status).toBe('done')
  const [url, init] = fetch.mock.calls[0]
  expect(url).toBe('https://api.example.com/v1/rows')
  expect(init).toMatchObject({
    redirect: 'manual',
    body: '{"name":"Dana"}',
    headers: { Authorization: 'Bearer k' }
  })
})

it('puts a read into the address and gives back what it answered', async () => {
  const { fetch, deps } = api(200, '{"rows":[1]}')
  const read = { ...target, method: 'GET' as const }
  expect(await readFromHttp(deps, read, { q: 'a&b' }, signal)).toEqual({ rows: [1] })
  expect(fetch.mock.calls[0][0]).toBe('https://api.example.com/v1/rows?q=a%26b')
})

it.each([
  [400, 'failed'],
  [302, 'unknown'],
  [408, 'unknown'],
  [500, 'unknown']
])('reads a %i as %s', async (status, result) => {
  const { deps } = api(status, '')
  expect((await stepInHttp(deps, target, {}, signal)).status).toBe(result)
})

it('never calls without the key the card names', async () => {
  const { fetch, deps } = api(200)
  const other = { ...target, auth: { ...target.auth!, secretRef: 'gone' } }
  await expect(stepInHttp(deps, other, {}, signal)).rejects.toThrow('key')
  expect(fetch).not.toHaveBeenCalled()
})

it('fills one part of the path from a field, and can never leave the confirmed address', async () => {
  const { fetch, deps } = api(200)
  const page = { ...target, path: '/v1/pages/{id}/rows', headers: { 'Api-Version': '2' } }
  await stepInHttp(deps, page, { id: '../../admin?x', name: 'Dana' }, signal)
  const [url, init] = fetch.mock.calls[0]
  expect(url).toBe('https://api.example.com/v1/pages/..%2F..%2Fadmin%3Fx/rows')
  expect(init).toMatchObject({ body: '{"name":"Dana"}', headers: { 'Api-Version': '2' } })
  for (const id of ['..', '.', '', undefined]) {
    await expect(stepInHttp(deps, page, { id }, signal)).rejects.toThrow('address')
  }
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('keeps the key out of what a run hears, whatever fails or answers', async () => {
  const secret = async () => 'k-secret'
  const broken = vi.fn<typeof globalThis.fetch>(async () => {
    throw new TypeError('Invalid header value: "Bearer k-secret"')
  })
  const read = { ...target, method: 'GET' as const }
  const error = await readFromHttp({ fetch: broken, secret }, read, {}, signal).catch(String)
  expect(error).toContain('api.example.com')
  expect(error).not.toContain('k-secret')
  const { fetch } = api(200, '{"sent":{"authorization":"Bearer k-secret"}}')
  const echoed = await readFromHttp({ fetch, secret }, read, {}, signal)
  expect(JSON.stringify(echoed)).not.toContain('k-secret')
})

it.each([
  [new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }), 'failed'],
  [new Error('net::ERR_CERT_AUTHORITY_INVALID'), 'failed'],
  [new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }), 'unknown']
])('tells a call that never left (%s) from one that may have arrived', async (error, result) => {
  const deps = {
    secret: async () => 'k',
    fetch: vi.fn<typeof globalThis.fetch>(async () => {
      throw error
    })
  }
  const thrown = await stepInHttp(deps, target, {}, signal).catch((caught: unknown) => caught)
  expect(thrown instanceof StandingTargetRefused ? 'failed' : 'unknown').toBe(result)
})
