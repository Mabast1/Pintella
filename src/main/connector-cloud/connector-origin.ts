import { cleanCloudServiceOrigin } from '#shared/network/cloud-service-url'
import { OCTOTEK_CONNECTOR_URL, OCTOTEK_LOGIN_ACTIVE } from '#shared/branding/cloud-sign-in'

// The connector's canonical host. connector.onorca.dev still serves the same service, so released
// desktops that default to it keep working.
export const DEFAULT_CONNECTOR_ORIGIN = 'https://connector.orca.dev'

export function resolveConnectorOrigin(env: NodeJS.ProcessEnv, packaged: boolean): string {
  return (
    cleanCloudServiceOrigin(env.ORCA_CONNECTOR_URL, !packaged) ??
    (OCTOTEK_LOGIN_ACTIVE ? OCTOTEK_CONNECTOR_URL : DEFAULT_CONNECTOR_ORIGIN)
  )
}
