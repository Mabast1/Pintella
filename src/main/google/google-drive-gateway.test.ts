import { beforeEach, describe, expect, it, vi } from 'vitest'

const account = vi.hoisted(() => ({
  status: 'connected' as 'connected' | 'reconnect',
  renewed: 0
}))
vi.mock('./google-account-tokens', () => ({
  defaultGoogleTokenDeps: {},
  GoogleAccountUnavailableError: class extends Error {},
  googleAccessToken: async () => 'token-1',
  refreshGoogleAccount: async () => {
    account.renewed += 1
    return { status: account.status, accessToken: 'token-2' }
  }
}))
vi.mock('./google-credential-store', () => ({
  listGoogleAccounts: async () => [],
  readGoogleAccount: async () => ({ status: account.status, projectId: 'harbor-app' }),
  resolveGoogleDefaultAccount: async () => null
}))

import { searchDriveLive } from './google-drive-gateway'
import { readGatewayReply } from './google-drive-gateway-call'

type Sent = { url: string; token: string; body: { params: { arguments: { query: string } } } }
let sent: Sent[]

const toolAnswer = (value: unknown) => ({ result: { content: [{ text: JSON.stringify(value) }] } })
const toolError = (text: string) => ({ result: { isError: true, content: [{ text }] } })

function search(...answers: { status?: number; body: unknown }[]) {
  const http = async (url: string, init: RequestInit) => {
    const next = answers.length > 1 ? answers.shift()! : answers[0]
    sent.push({
      url,
      token: new Headers(init.headers).get('authorization') ?? '',
      body: JSON.parse(String(init.body))
    })
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { 'content-type': 'application/json' }
    })
  }
  return searchDriveLive(
    "Bob's plan \\ 2027",
    { deps: { http, now: Date.now } as never },
    async () => 'ava@harbor.test'
  )
}

beforeEach(() => {
  sent = []
  account.status = 'connected'
  account.renewed = 0
})

describe('live Google Drive search', () => {
  it("asks Google's gateway as the person and returns only what the page shows", async () => {
    const answer = await search({
      body: toolAnswer({
        files: [
          {
            id: 'a',
            title: 'Travel policy',
            mimeType: 'application/vnd.google-apps.document',
            contentSnippet: 'Hotels  are\ncapped',
            owner: 'ava@harbor.test',
            modifiedTime: '2026-12-24T19:48:06Z',
            viewUrl: 'https://docs.google.com/document/d/a/edit',
            etag: 'x'
          },
          { id: 'b', title: 'Odd', viewUrl: 'javascript:alert(1)' }
        ]
      })
    })
    expect(sent[0].url).toBe('https://drivemcp.googleapis.com/mcp/v1self')
    expect(sent[0].body.params.arguments.query).toContain(
      "fullText contains 'Bob\\'s plan \\\\ 2027'"
    )
    expect(answer).toEqual({
      state: 'ready',
      account: 'ava@harbor.test',
      files: [
        {
          id: 'a',
          title: 'Travel policy',
          mimeType: 'application/vnd.google-apps.document',
          snippet: 'Hotels are capped',
          owner: 'ava@harbor.test',
          modifiedTime: '2026-12-24T19:48:06Z',
          url: 'https://docs.google.com/document/d/a/edit'
        },
        {
          id: 'b',
          title: 'Odd',
          mimeType: '',
          snippet: '',
          owner: null,
          modifiedTime: null,
          url: null
        }
      ]
    })
  })

  it('takes an empty answer as nothing found, but not one it cannot read', async () => {
    expect(await search({ body: toolAnswer({}) })).toMatchObject({ state: 'ready', files: [] })
    await expect(
      search({ body: { result: { content: [{ text: 'Try again later' }] } } })
    ).rejects.toMatchObject({ code: 'server_error' })
  })

  it('renews a refused sign-in once, then asks to reconnect', async () => {
    const refused = { status: 401, body: toolError('invalid credentials') }
    expect(await search(refused, { body: toolAnswer({ files: [] }) })).toMatchObject({
      state: 'ready'
    })
    expect(sent.map((call) => call.token)).toEqual(['Bearer token-1', 'Bearer token-2'])
    expect(await search(refused)).toEqual({ state: 'reconnect', account: 'ava@harbor.test' })
  })

  it('says how to turn the gateway on when the Google project has it off', async () => {
    expect(
      await search({
        status: 403,
        body: toolError('Drive MCP API has not been used in project 123 before or it is disabled.')
      })
    ).toEqual({
      state: 'gateway_off',
      account: 'ava@harbor.test',
      enableUrl:
        'https://console.cloud.google.com/apis/library/drivemcp.googleapis.com?project=harbor-app'
    })
  })

  it('reports a quota and an unknown failure as errors, never as nothing found', async () => {
    await expect(search({ status: 429, body: {} })).rejects.toMatchObject({ code: 'rate_limited' })
    await expect(search({ status: 500, body: '<html>' })).rejects.toMatchObject({
      code: 'server_error'
    })
  })

  it('reads an answer sent as an event stream', () => {
    const body = `event: message\ndata: {"result":{"structuredContent":{"files":[]}}}\n\n`
    expect(readGatewayReply(200, 'text/event-stream', body)).toMatchObject({
      failed: false,
      value: { files: [] }
    })
  })
})
