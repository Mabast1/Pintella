// Everything the connector reads from Cloudflare: bindings, plain settings and secrets.
import type { AccountObject } from './account-object'
import type { DirectoryObject } from './directory-object'

export type Env = {
  ACCOUNTS: DurableObjectNamespace<AccountObject>
  DIRECTORY: DurableObjectNamespace<DirectoryObject>
  /** Public address of this service, no trailing slash (https://connector.octotek.io). */
  PUBLIC_URL?: string
  /** The login worker that mints connector tokens; its /.well-known/jwks.json signs them. */
  LOGIN_ISSUER?: string
  LOGIN_JWKS_URL?: string
  /** The GitHub account allowed to finish the one-click app setup (/v1/github/app/setup). */
  GITHUB_APP_OWNER?: string
  /** Optional: the GitHub App's settings as secrets. Without them, the ones saved by app setup are used. */
  GITHUB_APP_ID?: string
  GITHUB_APP_SLUG?: string
  GITHUB_APP_PRIVATE_KEY?: string
  GITHUB_WEBHOOK_SECRET?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
}

export type ServiceConfig = {
  publicUrl: string
  loginIssuer: string
  loginJwksUrl: string
  appOwner: string
}

export function readServiceConfig(env: Env, requestUrl: string): ServiceConfig {
  const publicUrl = (env.PUBLIC_URL?.trim() || new URL(requestUrl).origin).replace(/\/+$/, '')
  const loginIssuer = (env.LOGIN_ISSUER?.trim() || 'https://portal.octotek.io').replace(/\/+$/, '')
  return {
    publicUrl,
    loginIssuer,
    loginJwksUrl: env.LOGIN_JWKS_URL?.trim() || `${loginIssuer}/.well-known/jwks.json`,
    appOwner: env.GITHUB_APP_OWNER?.trim() || 'Mabast1'
  }
}

/** The GitHub App this service acts as. */
export type GitHubAppCredentials = {
  appId: string
  slug: string
  privateKey: string
  webhookSecret: string
  clientId: string
  clientSecret: string
}

export function appCredentialsFromEnv(env: Env): GitHubAppCredentials | null {
  const values = {
    appId: env.GITHUB_APP_ID?.trim(),
    slug: env.GITHUB_APP_SLUG?.trim(),
    privateKey: env.GITHUB_APP_PRIVATE_KEY?.trim(),
    webhookSecret: env.GITHUB_WEBHOOK_SECRET?.trim(),
    clientId: env.GITHUB_CLIENT_ID?.trim(),
    clientSecret: env.GITHUB_CLIENT_SECRET?.trim()
  }
  return Object.values(values).every(Boolean) ? (values as GitHubAppCredentials) : null
}
