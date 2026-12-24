import { describe, expect, it } from 'vitest'
import {
  handleArtifactApi,
  handleArtifactPage,
  handleShareHostRequest,
  type ArtifactRouteDeps
} from '../src/artifacts'
import { memoryArtifacts } from './fakes'

const BASE = 'https://login.example.test'

function setup() {
  const store = memoryArtifacts()
  const deps: ArtifactRouteDeps = {
    store,
    codeSecret: 'test-secret',
    requireUserId: async (request) => {
      const token = request.headers.get('authorization')?.replace('Bearer ', '')
      if (token !== 'alice' && token !== 'bob') throw new Error('unauthorized')
      return `user-${token}`
    },
    shareUrl: (_request, slug) => `https://share.example.test/${slug}`,
    now: () => 1_000_000
  }
  const api = (
    method: string,
    path: string,
    who: string,
    init: { body?: unknown; headers?: Record<string, string> } = {}
  ) =>
    handleArtifactApi(
      new Request(`${BASE}${path}`, {
        method,
        headers: { authorization: `Bearer ${who}`, ...(init.headers ?? {}) },
        body: init.body === undefined ? undefined : JSON.stringify(init.body)
      }),
      new URL(`${BASE}${path}`).pathname,
      deps
    ) as Promise<Response>
  return { store, deps, api }
}

const markdown = {
  content: '# Hi <script>x</script>',
  contentType: 'text/markdown',
  fileName: 'notes.md'
}

describe('artifact sharing', () => {
  it('replays a create with the same idempotency key instead of making a second artifact', async () => {
    const { api, store } = setup()
    const first = await (
      await api('POST', '/v1/artifacts', 'alice', {
        body: markdown,
        headers: { 'idempotency-key': 'k1' }
      })
    ).json()
    const again = await (
      await api('POST', '/v1/artifacts', 'alice', {
        body: markdown,
        headers: { 'idempotency-key': 'k1' }
      })
    ).json()
    expect(again.artifact.slug).toBe(first.artifact.slug)
    expect(again.editToken).toBe(first.editToken)
    expect(store.rows.size).toBe(1)
    expect(first.shareUrl).toBe(`https://share.example.test/${first.artifact.slug}`)
  })

  it('lets only the owner with the right edit token change or delete an artifact', async () => {
    const { api, store } = setup()
    const created = await (await api('POST', '/v1/artifacts', 'alice', { body: markdown })).json()
    const path = `/v1/artifacts/${created.artifact.slug}`
    expect(
      (
        await api('PUT', path, 'bob', {
          body: markdown,
          headers: { 'x-orca-edit-token': created.editToken }
        })
      ).status
    ).toBe(404)
    expect((await api('DELETE', path, 'bob')).status).toBe(404)
    expect(
      (
        await api('PUT', path, 'alice', {
          body: markdown,
          headers: { 'x-orca-edit-token': 'wrong' }
        })
      ).status
    ).toBe(403)
    expect((await (await api('GET', '/v1/artifacts', 'bob')).json()).artifacts).toHaveLength(0)
    expect((await api('DELETE', path, 'alice')).status).toBe(204)
    expect(store.rows.size).toBe(0)
  })

  it('serves share pages in a sandbox with no same-origin access', async () => {
    const { api, deps } = setup()
    const created = await (await api('POST', '/v1/artifacts', 'alice', { body: markdown })).json()
    const page = (await handleArtifactPage(
      new Request(created.shareUrl),
      `/a/${created.artifact.slug}`,
      deps,
      (title) => title
    )) as Response
    const csp = page.headers.get('content-security-policy') ?? ''
    expect(csp.startsWith('sandbox ')).toBe(true)
    expect(csp).not.toContain('allow-same-origin')
    expect(await page.text()).toContain('<h1>')
  })

  it('serves only pages on the share host, never the API', async () => {
    const { api, deps } = setup()
    const created = await (await api('POST', '/v1/artifacts', 'alice', { body: markdown })).json()
    const page = (path: string, method = 'GET') =>
      handleShareHostRequest(
        new Request(`https://share.example.test${path}`, { method }),
        path,
        deps,
        (t) => t
      )
    expect((await page(`/${created.artifact.slug}`)).status).toBe(200)
    expect((await page(`/a/${created.artifact.slug}`)).status).toBe(200)
    expect((await page('/v1/artifacts')).status).toBe(404)
    expect((await page(`/${created.artifact.slug}`, 'DELETE')).status).toBe(404)
  })
})
