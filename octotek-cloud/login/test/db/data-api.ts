import { readLoginConfig } from '../../src/config'
import { rpc, type Person, type Who } from './helpers'

export const SECRET = 'sb_secret_test'
// Built from the environment reader so new config fields never break the tests.
export const config = readLoginConfig({
  SUPABASE_URL: 'https://project.supabase.test',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  SUPABASE_SECRET_KEY: SECRET,
  OCTOTEK_CODE_SECRET: 'x'.repeat(32)
})

export type Seen = { url: string; headers: Record<string, string>; body: Record<string, unknown> }

// Stands in for the Data API: runs the same function against the scratch database as the role
// the headers ask for, and answers errors in PostgREST's shape. So the store is exercised
// against the real SQL (argument names, shapes, refusals), not a hand-written fake. A person's
// token is their id; `people` may grow while the test runs.
export function dataApi(people: Person[], seen: Seen[] = []): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    seen.push({ url, headers, body })
    const bearer = (headers.authorization ?? '').replace(/^Bearer /, '')
    let who: Who
    if (headers.apikey === SECRET && (bearer === '' || bearer === SECRET)) {
      who = 'service'
    } else if (bearer === 'expired') {
      return Response.json({ code: 'PGRST301', message: 'JWT expired' }, { status: 401 })
    } else {
      const person = people.find((candidate) => candidate.id === bearer)
      who = person ?? 'anon'
    }
    const name = new URL(url).pathname.replace('/rest/v1/rpc/', '')
    try {
      const result = await rpc(who, name, body)
      return result === null || result === undefined || result === ''
        ? new Response('null', { status: 200 })
        : Response.json(result)
    } catch (error) {
      const failure = error as { code?: string; message?: string }
      const status = failure.code === '42501' ? (who === 'anon' ? 401 : 403) : 400
      return Response.json(
        { code: failure.code, message: failure.message, details: null, hint: null },
        { status }
      )
    }
  }) as unknown as typeof fetch
}
