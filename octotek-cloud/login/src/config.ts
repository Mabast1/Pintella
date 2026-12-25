/** Everything the service reads from its environment. Set these in the Vercel project. */
export type LoginConfig = {
  /** Public address of this service (no trailing slash); empty means the address requests arrive at. */
  publicUrl: string
  supabaseUrl: string
  /** Publishable key (sb_publishable_..., or the legacy anon key): sent with a user's own token,
   * so row level security applies. */
  supabaseAnonKey: string
  /** Secret key (sb_secret_..., or the legacy service_role key): only used for the short-lived
   * sign-in request and code tables. */
  supabaseServiceRoleKey: string
  /** Long random string; seals the Supabase tokens held for the minute between browser and app. */
  codeSecret: string
  /** The desktop app's public client id. */
  clientId: string
  /** Short address for share links (https://share.octotek.io/<slug>); empty keeps <publicUrl>/a/<slug>. */
  shareUrl: string
  /** Address of the service outside AI apps talk to (octotek-cloud/mcp); empty hides AI access. */
  mcpUrl: string
  /** Extra sign-in buttons shown under the email form, e.g. ["github", "google"]. */
  oauthProviders: OAuthProvider[]
  /** Organizations, seats and invites (/v1/orgs); off keeps those routes answering 404. */
  orgsEnabled: boolean
  /** Resend key for invite emails; without it the consoles show the link to send by hand. */
  resendApiKey?: string
  inviteFrom: string
}

export type OAuthProvider = 'github' | 'google'

const PROVIDERS: readonly OAuthProvider[] = ['github', 'google']

function required(env: Record<string, string | undefined>, ...names: string[]): string {
  for (const name of names) {
    const value = env[name]?.trim()
    if (value) {
      return value
    }
  }
  throw new Error(`missing_env_${names[0]}`)
}

export function readLoginConfig(
  env: Record<string, string | undefined> = process.env
): LoginConfig {
  const providers = (env.OCTOTEK_OAUTH_PROVIDERS ?? '')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p): p is OAuthProvider => (PROVIDERS as readonly string[]).includes(p))
  return {
    publicUrl: (env.OCTOTEK_PUBLIC_URL ?? '').trim().replace(/\/+$/, ''),
    supabaseUrl: required(env, 'SUPABASE_URL').replace(/\/+$/, ''),
    supabaseAnonKey: required(env, 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY'),
    supabaseServiceRoleKey: required(env, 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'),
    codeSecret: required(env, 'OCTOTEK_CODE_SECRET'),
    clientId: env.OCTOTEK_CLIENT_ID?.trim() || 'octotek-desktop',
    shareUrl: (env.OCTOTEK_SHARE_URL ?? 'https://share.octotek.io').trim().replace(/\/+$/, ''),
    mcpUrl: (env.OCTOTEK_MCP_URL ?? '').trim().replace(/\/+$/, ''),
    oauthProviders: [...new Set(providers)],
    orgsEnabled: ['1', 'true'].includes((env.OCTOTEK_ORGS_ENABLED ?? '').trim().toLowerCase()),
    resendApiKey: env.RESEND_API_KEY?.trim() || undefined,
    inviteFrom: env.OCTOTEK_INVITE_FROM?.trim() || 'Pintella <login@octotek.io>'
  }
}
