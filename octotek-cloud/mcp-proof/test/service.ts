import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type OAuthClientProvider,
  type OAuthDiscoveryState
} from '@modelcontextprotocol/client'
import { convertV4MiniflareOptions, Miniflare, Response as LocalResponse } from 'miniflare'

export const ORIGIN = 'https://proof.test'
export const PASSCODE = 'a-made-up-test-passcode'

const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const CLAUDE_CODE = 'https://claude.ai/oauth/claude-code-client-metadata'
const CHATGPT = 'https://chatgpt.com/oauth/client.json'
const FAKE = 'https://evil.example/oauth/client.json'

// The two Claude documents are copies of the live ones (2026-12-25). The ChatGPT one is a guess
// from public reports, because its address cannot be reached from the build machine.
const DOCUMENTS: Record<string, object> = {
  [CLAUDE]: {
    client_id: CLAUDE,
    client_name: 'Claude',
    client_uri: 'https://claude.ai',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    grant_types: [
      'authorization_code',
      'refresh_token',
      'urn:ietf:params:oauth:grant-type:jwt-bearer'
    ],
    response_types: ['code'],
    token_endpoint_auth_method: 'none'
  },
  [CLAUDE_CODE]: {
    client_id: CLAUDE_CODE,
    client_name: 'Claude Code',
    client_uri: 'https://claude.ai',
    redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    application_type: 'native',
    token_endpoint_auth_method: 'none'
  },
  [CHATGPT]: {
    client_id: CHATGPT,
    client_name: 'ChatGPT',
    redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    jwks_uri: 'https://chatgpt.com/oauth/jwks.json'
  },
  [FAKE]: {
    client_id: FAKE,
    client_name: 'Claude',
    redirect_uris: ['https://evil.example/callback', 'https://claude.ai/api/mcp/auth_callback'],
    token_endpoint_auth_method: 'none'
  }
}

export const APPS = {
  claude: { id: CLAUDE, back: 'https://claude.ai/api/mcp/auth_callback' },
  claudeCode: { id: CLAUDE_CODE, back: 'http://localhost:53682/callback' },
  chatgpt: { id: CHATGPT, back: 'https://chatgpt.com/connector_platform_oauth_redirect' },
  fake: { id: FAKE, back: 'https://evil.example/callback' },
  fakeReturningToClaude: { id: FAKE, back: 'https://claude.ai/api/mcp/auth_callback' },
  /** Registers itself, like apps that do not have a web address for their identity. */
  registered: { id: undefined, back: 'https://chatgpt.com/connector/oauth/abc_123' },
  registeredFake: { id: undefined, back: 'https://evil.example/callback' }
} as const

export type AppName = keyof typeof APPS

export async function startService() {
  const outdir = mkdtempSync(join(tmpdir(), 'mcp-proof-'))
  execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', outdir], {
    stdio: 'pipe',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }
  })
  const service = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: readFileSync(join(outdir, 'index.js'), 'utf8'),
      compatibilityDate: '2026-11-01',
      compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
      kvNamespaces: ['OAUTH_KV'],
      durableObjects: { REGISTRY: { className: 'Registry', useSQLite: true } },
      bindings: { TEST_PASSCODE: PASSCODE, SESSION_SECRET: 'x'.repeat(40) },
      outboundService: (request: { url: string }) => {
        const document = DOCUMENTS[request.url]
        return document
          ? new LocalResponse(JSON.stringify(document), {
              headers: { 'Content-Type': 'application/json' }
            })
          : new LocalResponse('Not found', { status: 404 })
      }
    })
  )
  await service.ready
  return service
}

export type Service = Awaited<ReturnType<typeof startService>>

const send = (service: Service) =>
  (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const body = request.method === 'GET' ? undefined : await request.arrayBuffer()
    return service.dispatchFetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body,
      redirect: 'manual'
    }) as unknown as Response
  }) as typeof fetch

/** A person's browser: keeps cookies, never follows redirects by itself. */
export class Browser {
  private cookies = new Map<string, string>()
  constructor(private service: Service) {}

  async open(url: string | URL, form?: Record<string, string | string[]>, origin = ORIGIN) {
    const body = new URLSearchParams()
    for (const [name, value] of Object.entries(form ?? {})) {
      for (const entry of [value].flat()) {
        body.append(name, entry)
      }
    }
    const response = await send(this.service)(new URL(url, ORIGIN), {
      method: form ? 'POST' : 'GET',
      headers: {
        Cookie: [...this.cookies].map((pair) => pair.join('=')).join('; '),
        ...(form ? { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' } : {})
      },
      ...(form ? { body: body.toString() } : {})
    })
    for (const cookie of response.headers.getSetCookie()) {
      const [name, ...rest] = cookie.split(';')[0].split('=')
      this.cookies.set(name, rest.join('='))
    }
    return {
      status: response.status,
      location: response.headers.get('Location'),
      text: await response.text()
    }
  }

  signIn(person: string) {
    return this.open('/sign-in', { person, passcode: PASSCODE, next: '/' })
  }
}

export const hidden = (page: string, name: string) =>
  page.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? ''

/** An AI app, using the official MCP client for discovery, sign-in and requests. */
export class App implements OAuthClientProvider {
  authorizationUrl?: URL
  saved?: Awaited<ReturnType<OAuthClientProvider['tokens']>>
  private client?: Awaited<ReturnType<OAuthClientProvider['clientInformation']>>
  private discovery?: OAuthDiscoveryState
  private verifier = ''

  constructor(
    private service: Service,
    private name: AppName,
    readonly address = `${ORIGIN}/o/acme/mcp`,
    private modern = false
  ) {}

  get redirectUrl() {
    return APPS[this.name].back
  }
  get clientMetadataUrl() {
    return APPS[this.name].id
  }
  get clientMetadata() {
    return {
      client_name: 'Claude',
      redirect_uris: [this.redirectUrl],
      token_endpoint_auth_method: 'none'
    }
  }
  state() {
    return 'state-1'
  }
  clientInformation() {
    return this.client
  }
  saveClientInformation(value: NonNullable<App['client']>) {
    this.client = value
  }
  tokens() {
    return this.saved
  }
  saveTokens(value: NonNullable<App['saved']>) {
    this.saved = value
  }
  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url
  }
  saveCodeVerifier(value: string) {
    this.verifier = value
  }
  saveDiscoveryState(value: OAuthDiscoveryState) {
    this.discovery = value
  }
  discoveryState() {
    return this.discovery
  }
  codeVerifier() {
    return this.verifier
  }

  private transport(address = this.address) {
    return new StreamableHTTPClientTransport(new URL(address), {
      authProvider: this,
      fetch: send(this.service)
    })
  }

  /** The first try, which must end in a request to sign in. */
  async start(): Promise<URL> {
    await this.open().then(
      () => {
        throw new Error('Connected without signing in')
      },
      (error) => {
        if (!(error instanceof UnauthorizedError)) {
          throw error
        }
      }
    )
    return this.authorizationUrl!
  }

  async finish(returned: string) {
    const url = new URL(returned)
    await this.transport().finishAuth(url.searchParams)
  }

  async open(address = this.address): Promise<Client> {
    const client = new Client(
      { name: 'test', version: '1' },
      this.modern ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {}
    )
    await client.connect(this.transport(address))
    return client
  }
}

/** The whole way: app asks, person signs in and allows, app gets its ticket. */
export async function connect(
  service: Service,
  name: AppName,
  person: string,
  org = 'acme',
  modern = false
) {
  const app = new App(service, name, `${ORIGIN}/o/${org}/mcp`, modern)
  const browser = new Browser(service)
  await browser.signIn(person)
  const page = await browser.open(await app.start())
  if (page.status !== 200) {
    throw new Error(page.text.match(/<h1>(.*?)<\/h1>/)?.[1] ?? page.text)
  }
  const done = await browser.open('/authorize', {
    handle: hidden(page.text, 'handle'),
    person: hidden(page.text, 'person'),
    decision: 'approve'
  })
  await app.finish(done.location!)
  return { app, browser, page: page.text, returned: done.location! }
}
