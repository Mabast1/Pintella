import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Miniflare, Response as LocalResponse, convertV4MiniflareOptions } from 'miniflare'
// @ts-expect-error plain JavaScript module without types
import { DEV_CODE, startStack } from '../../../login/scripts/local-stack/stack.mjs'
import { App, DOCUMENTS, type AppName } from './apps'

export const MCP = 'https://mcp.test'
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url).href)
const pg = createRequire(here('../../../login/package.json'))('pg')

/** Built by wrangler exactly as a deploy would, without deploying. */
function bundle(folder: string): string {
  const outdir = mkdtempSync(join(tmpdir(), 'octotek-mcp-'))
  const wrangler = join(folder, 'node_modules/wrangler/bin/wrangler.js')
  execFileSync(process.execPath, [wrangler, 'deploy', '--dry-run', '--outdir', outdir], {
    cwd: folder,
    stdio: 'pipe',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }
  })
  return readFileSync(join(outdir, 'index.js'), 'utf8')
}

export type Person = { id: string; email: string; token: string }

/**
 * The real database, sign-in stand-in and login service, with the real knowledge and MCP
 * services in Cloudflare's own runtime, bound to each other as in production.
 */
export async function startWorld() {
  const scripts = { mcp: bundle(here('../..')), knowledge: bundle(here('../../../knowledge')) }
  const stack = await startStack({
    database: `octotek_mcpstack_${process.pid}`,
    temporary: true,
    quiet: true,
    env: { OCTOTEK_MCP_URL: MCP }
  })
  const stops: (() => Promise<unknown>)[] = [() => stack.stop()]
  const stop = async () => {
    while (stops.length) {
      await stops.pop()!()
    }
  }
  try {
    return { ...(await openWorld(stack, scripts, stops)), stop }
  } catch (error) {
    await stop()
    throw error
  }
}

async function openWorld(
  stack: Awaited<ReturnType<typeof startStack>>,
  scripts: { mcp: string; knowledge: string },
  stops: (() => Promise<unknown>)[]
) {
  const service = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'octotek-mcp',
          modules: true,
          script: scripts.mcp,
          compatibilityDate: '2026-11-01',
          compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
          kvNamespaces: ['OAUTH_KV'],
          serviceBindings: { KNOWLEDGE: { name: 'octotek-knowledge', entrypoint: 'Outside' } },
          ratelimits: {
            VISITORS: { namespace_id: '1', simple: { limit: 100_000, period: 60 } },
            SIGN_INS: { namespace_id: '3', simple: { limit: 20, period: 60 } },
            CALLS: { namespace_id: '2', simple: { limit: 60, period: 60 } }
          },
          bindings: { PORTAL_URL: stack.publicUrl, OUTSIDE_ACCESS: 'on' },
          outboundService: (request: { url: string }) => {
            const document = DOCUMENTS[request.url]
            return document
              ? new LocalResponse(JSON.stringify(document), {
                  headers: { 'Content-Type': 'application/json' }
                })
              : new LocalResponse('Not found', { status: 404 })
          }
        },
        {
          name: 'octotek-knowledge',
          modules: true,
          script: scripts.knowledge,
          compatibilityDate: '2026-11-01',
          compatibilityFlags: ['nodejs_compat'],
          bindings: {
            SUPABASE_URL: stack.supabaseUrl,
            SUPABASE_PUBLISHABLE_KEY: stack.anonKey,
            SUPABASE_SECRET_KEY: stack.serviceKey,
            KNOWLEDGE_EMBEDDER: 'local-hash'
          }
        }
      ]
    })
  )
  stops.push(() => service.dispose())
  await service.ready
  const db = new pg.Client({ connectionString: stack.databaseUrl })
  await db.connect()
  stops.push(() => db.end())

  /** Reaches the MCP service; everything else goes over real HTTP. */
  const send = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, { ...init, redirect: 'manual' })
    if (!request.url.startsWith(`${MCP}/`)) {
      return fetch(request)
    }
    // Each request comes from another address, unless a test is about that.
    if (!request.headers.has('CF-Connecting-IP')) {
      request.headers.set('CF-Connecting-IP', `10.${[...randomBytes(3)].join('.')}`)
    }
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer()
    return service.dispatchFetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body,
      redirect: 'manual'
    }) as unknown as Response
  }) as typeof fetch

  const json = async (person: Person | null, method: string, url: string, body?: unknown) => {
    const response = await fetch(url, {
      method,
      headers: {
        apikey: stack.anonKey,
        'content-type': 'application/json',
        ...(person ? { authorization: `Bearer ${person.token}` } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const text = await response.text()
    const value = text ? JSON.parse(text) : null
    if (!response.ok) {
      throw new Error(`${response.status} ${text}`)
    }
    return value
  }
  const rpc = (person: Person, name: string, args: object) =>
    json(person, 'POST', `${stack.supabaseUrl}/rest/v1/rpc/${name}`, args)
  const kb = (person: Person, method: string, path: string, body?: unknown) =>
    json(person, method, `${stack.publicUrl}/v1/knowledge${path}`, body)

  async function person(email: string): Promise<Person> {
    const auth = `${stack.supabaseUrl}/auth/v1`
    await json(null, 'POST', `${auth}/otp`, { email, create_user: true })
    const session = await json(null, 'POST', `${auth}/verify`, {
      type: 'email',
      email,
      token: DEV_CODE
    })
    return { id: session.user.id, email, token: session.access_token }
  }

  // The portal limits how often one address may sign in, so each person does it once per run.
  const sessions = new Map<string, Map<string, string>>()

  const soon = () => new Date(Date.now() + 7 * 86_400_000).toISOString()
  const hash = () => randomBytes(32).toString('hex')
  const staff = await person('staff@octotek.io')
  await db.query('insert into public.octotek_staff (user_id, email) values ($1, $2)', [
    staff.id,
    staff.email
  ])

  async function organization(name: string, slug: string, owner: Person): Promise<string> {
    const token = hash()
    const created = await db.query(
      `select public.octotek_staff_org_create($1, $2, $3, $4, 'team', 10, $5, null, null, $6, $7) as org`,
      [staff.id, staff.email, name, slug, owner.email, token, soon()]
    )
    await rpc(owner, 'octotek_org_invite_accept', { p_token_hash: token })
    return created.rows[0].org.id
  }

  async function join_(owner: Person, org: string, who: Person, role: string) {
    const token = hash()
    await rpc(owner, 'octotek_org_invite_create', {
      p_org: org,
      p_email: who.email,
      p_role: role,
      p_token_hash: token,
      p_expires_at: soon()
    })
    await rpc(who, 'octotek_org_invite_accept', { p_token_hash: token })
  }

  async function upload(who: Person, org: string, parentId: string, name: string, text: string) {
    const bytes = Buffer.from(text)
    const begun = await kb(who, 'POST', `/orgs/${org}/uploads`, {
      parentId,
      name,
      bytes: bytes.byteLength,
      mime: 'text/markdown',
      sha256: createHash('sha256').update(bytes).digest('hex')
    })
    const put = await fetch(`${stack.publicUrl}${begun.uploadPath}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${who.token}` },
      body: bytes
    })
    if (!put.ok) {
      throw new Error(await put.text())
    }
    await stack.knowledge.idle()
    return begun.item.id as string
  }

  const staffSwitch = (org: string, on: boolean) =>
    db.query('select public.octotek_staff_outside_set($1, $2, $3, $4)', [
      staff.id,
      staff.email,
      org,
      on
    ])

  return {
    stack,
    db,
    sessions,
    send,
    rpc,
    kb,
    person,
    organization,
    join: join_,
    upload,
    staffSwitch
  }
}
export type World = Awaited<ReturnType<typeof startWorld>>

export const hidden = (page: string, name: string) =>
  page.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? ''
export const heading = (page: string) => page.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1] ?? page

type Seen = { status: number; location: string | null; text: string; url: string }

/** A person's browser: keeps each site's cookies apart, and shows every redirect. */
export class Browser {
  private jars = new Map<string, Map<string, string>>()
  constructor(private world: World) {}

  async open(address: string | URL, form?: Record<string, string | string[]>): Promise<Seen> {
    const url = new URL(address, this.world.stack.publicUrl)
    const jar = this.jars.get(url.origin) ?? new Map<string, string>()
    this.jars.set(url.origin, jar)
    const body = new URLSearchParams()
    for (const [name, value] of Object.entries(form ?? {})) {
      for (const entry of [value].flat()) {
        body.append(name, entry)
      }
    }
    const response = await this.world.send(url, {
      method: form ? 'POST' : 'GET',
      headers: {
        accept: 'text/html',
        cookie: [...jar].map((pair) => pair.join('=')).join('; '),
        ...(form ? { origin: url.origin, 'content-type': 'application/x-www-form-urlencoded' } : {})
      },
      ...(form ? { body: body.toString() } : {})
    })
    for (const line of response.headers.getSetCookie()) {
      const [name, ...rest] = line.split(';')[0].split('=')
      if (/Max-Age=0\b/.test(line)) {
        jar.delete(name)
      } else {
        jar.set(name, rest.join('='))
      }
    }
    const location = response.headers.get('location')
    return {
      status: response.status,
      location: location && new URL(location, url).href,
      text: await response.text(),
      url: url.href
    }
  }

  /** Types the email code when the portal asks for it, and ends where the person was going. */
  async signIn(email: string, next = '/company'): Promise<Seen> {
    const { sessions, stack } = this.world
    const origin = new URL(stack.publicUrl).origin
    if (!sessions.has(email)) {
      await this.open('/company/login', { email, next })
      const done = await this.open('/company/verify', { code: DEV_CODE })
      if (done.location !== new URL(next, origin).href) {
        throw new Error(`${email} was sent to ${done.location}`)
      }
      sessions.set(email, new Map(this.jars.get(origin)))
    }
    this.jars.set(origin, new Map(sessions.get(email)))
    return this.open(next)
  }

  /** Follows the way back that a portal page gives after the answer. */
  async handBack(page: string): Promise<Seen> {
    const to = page.match(/http-equiv="refresh" content="0;url=([^"]+)"/)?.[1]
    if (!to) {
      throw new Error(heading(page))
    }
    return this.open(to.replaceAll('&amp;', '&').replaceAll('&#38;', '&'))
  }
}

/** The whole way: the app asks, the person signs in and allows, the app gets its ticket. */
export async function connect(
  world: World,
  name: AppName,
  email: string,
  { slug = 'acme', modern = false }: { slug?: string; modern?: boolean } = {}
) {
  const app = new App(world.send, name, `${MCP}/o/${slug}/mcp`, modern)
  const browser = new Browser(world)
  const sent = await browser.open(await app.start())
  if (!sent.location) {
    throw new Error(heading(sent.text))
  }
  const ask = new URL(sent.location).pathname
  const consent = await browser.signIn(email, ask)
  const person = hidden(consent.text, 'person')
  if (!person) {
    throw new Error(heading(consent.text))
  }
  const allowed = await browser.open(ask, { person, decision: 'allow' })
  const back = await browser.handBack(allowed.text)
  if (!back.location) {
    throw new Error(heading(back.text))
  }
  await app.finish(back.location)
  return {
    app,
    browser,
    ask,
    consent: consent.text,
    handBack: allowed.text,
    returned: back.location
  }
}
