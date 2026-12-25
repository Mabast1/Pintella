import { createHash, randomUUID } from 'node:crypto'
import { vi } from 'vitest'
import type { OutsideApi } from '../../knowledge/src/outside'
import type { Env } from '../src/env'
import worker from '../src/index'

export const MCP = 'https://mcp.test'
export const PORTAL = 'https://portal.test'
export const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
export const CLAUDE_BACK = 'https://claude.ai/api/mcp/auth_callback'
const ORG = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const CONNECTION = '33333333-3333-4333-8333-333333333333'
const VERIFIER = 'v'.repeat(43)

/** Counts like the real one, without the clock. */
function limiter(most: number) {
  const used = new Map<string, number>()
  return {
    used,
    limit: async ({ key }: { key: string }) => {
      used.set(key, (used.get(key) ?? 0) + 1)
      return { success: used.get(key)! <= most }
    }
  }
}

/** The whole service with a knowledge service that answers as told, and a store in memory. */
export function startService({ visitors = 1000, signIns = 1000 } = {}) {
  const kept = new Map<string, { value: string; seconds?: number }>()
  const asked: string[] = []
  const knowledge = {
    org: vi.fn(async (slug: string) => {
      asked.push('org')
      return { ok: true, value: slug === 'acme' ? { id: ORG, slug } : null }
    }),
    start: vi.fn(async (org: string) =>
      org === ORG ? { ok: true, value: { id: randomUUID() } } : { ok: false, error: 'outside_off' }
    ),
    finish: vi.fn(async (): Promise<unknown> => ({
      ok: true,
      value: { connectionId: CONNECTION, orgId: ORG, userId: USER, expiresAt: '' }
    })),
    check: vi.fn(async (): Promise<unknown> => ({ ok: true, value: { ok: true } })),
    search: vi.fn(async (): Promise<unknown> => ({ ok: true, value: { results: [] } })),
    read: vi.fn(async (): Promise<unknown> => ({ ok: false, error: 'item_not_found' }))
  }
  const env = {
    OAUTH_KV: {
      get: async (key: string, options?: { type?: string }) => {
        const value = kept.get(key)?.value ?? null
        return value && options?.type === 'json' ? JSON.parse(value) : value
      },
      put: async (key: string, value: string, options?: { expirationTtl?: number }) => {
        kept.set(key, { value, seconds: options?.expirationTtl })
      },
      delete: async (key: string) => void kept.delete(key),
      list: async ({ prefix = '' }) => ({
        keys: [...kept.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true
      })
    },
    KNOWLEDGE: knowledge as unknown as OutsideApi,
    VISITORS: limiter(visitors),
    SIGN_INS: limiter(signIns),
    CALLS: limiter(1000),
    PORTAL_URL: PORTAL
  }
  vi.stubGlobal('Cloudflare', {
    compatibilityFlags: { global_fetch_strictly_public: true }
  })
  vi.stubGlobal('fetch', async (input: string) => {
    asked.push('document')
    return input === CLAUDE
      ? Response.json({
          client_id: CLAUDE,
          client_name: 'Claude',
          redirect_uris: [CLAUDE_BACK],
          grant_types: ['authorization_code', 'refresh_token'],
          token_endpoint_auth_method: 'none'
        })
      : new Response(null, { status: 404 })
  })

  const send = (path: string, init: RequestInit & { from?: string } = {}) => {
    const headers = new Headers(init.headers)
    headers.set('CF-Connecting-IP', init.from ?? '192.0.2.1')
    const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext
    const request = new Request(MCP + path, { ...init, headers, duplex: 'half' } as RequestInit)
    return worker.fetch(request as never, env as unknown as Env, ctx)
  }
  const form = (values: Record<string, string>, from?: string) =>
    send('/oauth/token', { method: 'POST', body: new URLSearchParams(values), from })
  const register = (body: BodyInit) =>
    send('/oauth/register', {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/json' }
    })
  const authorize = (changes: Record<string, string> = {}, from?: string) =>
    send(
      `/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: CLAUDE,
        redirect_uri: CLAUDE_BACK,
        state: 'state-1',
        code_challenge: createHash('sha256').update(VERIFIER).digest('base64url'),
        code_challenge_method: 'S256',
        resource: `${MCP}/o/acme/mcp`,
        ...changes
      })}`,
      { from }
    )
  /** The browser comes back from the portal. */
  const comeBack = (sent: Response, answer: string) => {
    const id = sent.headers.get('Location')!.split('/').pop()
    const cookies = sent.headers.getSetCookie().map((line) => line.split(';')[0])
    return send(`/connected?request=${id}&${answer}`, { headers: { Cookie: cookies.join('; ') } })
  }
  const trade = (code: string, from?: string, client = CLAUDE) =>
    form(
      { grant_type: 'authorization_code', code, client_id: client, code_verifier: VERIFIER },
      from
    )
  const renew = (ticket: string, from?: string, client = CLAUDE) =>
    form({ grant_type: 'refresh_token', refresh_token: ticket, client_id: client }, from)
  const connect = async (changes: Record<string, string> = {}) => {
    const back = await comeBack(await authorize(changes), 'code=yes')
    const code = new URL(back.headers.get('Location')!).searchParams.get('code')!
    const response = await trade(code, undefined, changes.client_id)
    return (await response.json()) as { access_token: string; refresh_token: string }
  }
  const mcp = (ticket: string, method: string, params: object = {}, from?: string) =>
    send('/o/acme/mcp', {
      method: 'POST',
      from,
      headers: {
        Authorization: `Bearer ${ticket}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    })
  /** What a tool tells the app. */
  const tool = async (ticket: string, name: string, args: object) => {
    const text = await (await mcp(ticket, 'tools/call', { name, arguments: args })).text()
    const { result } = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text)
    return {
      isError: result.isError as boolean | undefined,
      text: result.content[0].text as string
    }
  }
  return {
    env,
    kept,
    asked,
    knowledge,
    send,
    form,
    register,
    authorize,
    comeBack,
    trade,
    renew,
    connect,
    mcp,
    tool
  }
}
