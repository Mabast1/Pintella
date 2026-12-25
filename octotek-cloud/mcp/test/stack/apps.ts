import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type OAuthClientProvider,
  type OAuthDiscoveryState
} from '@modelcontextprotocol/client'

const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const CLAUDE_CODE = 'https://claude.ai/oauth/claude-code-client-metadata'
const CHATGPT = 'https://chatgpt.com/oauth/client.json'
const FAKE = 'https://evil.example/oauth/client.json'

// What the real apps publish about themselves, read on 2026-12-25.
export const DOCUMENTS: Record<string, object> = {
  [CLAUDE]: {
    client_id: CLAUDE,
    client_name: 'Claude',
    client_uri: 'https://claude.ai',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    grant_types: ['authorization_code', 'refresh_token'],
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
    token_endpoint_auth_method: 'private_key_jwt',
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

export type Answer = { isError?: boolean; structuredContent?: any; content: any }

/** An AI app, using the official MCP client for discovery, sign-in and requests. */
export class App implements OAuthClientProvider {
  authorizationUrl?: URL
  saved?: Awaited<ReturnType<OAuthClientProvider['tokens']>>
  private client?: Awaited<ReturnType<OAuthClientProvider['clientInformation']>>
  private discovery?: OAuthDiscoveryState
  private verifier = ''

  constructor(
    private send: typeof fetch,
    private name: AppName,
    readonly address: string,
    /** Whether it speaks only the newest version of the protocol. */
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

  private transport() {
    return new StreamableHTTPClientTransport(new URL(this.address), {
      authProvider: this,
      fetch: this.send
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
    await this.transport().finishAuth(new URL(returned).searchParams)
  }

  async open(): Promise<Client> {
    const client = new Client(
      { name: 'test', version: '1' },
      this.modern ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {}
    )
    await client.connect(this.transport())
    return client
  }

  async call(tool: string, args: Record<string, unknown>): Promise<Answer> {
    return (await (await this.open()).callTool({ name: tool, arguments: args })) as Answer
  }
}
