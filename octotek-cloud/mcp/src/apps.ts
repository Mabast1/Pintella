// Which app is asking, judged only by addresses the app cannot invent. The name it gives is ignored.
export type AppId = 'claude' | 'chatgpt' | 'local'

export const APP_NAMES: Record<AppId, string> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  local: 'An app on this computer'
}

const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

function url(value: string): URL | null {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

/**
 * Access always goes to the return address, so that address decides. An app that identifies itself
 * by a web address must also use one on the same site as its return address.
 */
export function appOf(clientId: string, redirectUri: string): AppId | null {
  const back = url(redirectUri)
  if (!back) {
    return null
  }
  if (back.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(back.hostname)) {
    return 'local'
  }
  const identity = clientId.includes('://') ? url(clientId) : null
  if (clientId.includes('://') && identity?.origin !== back.origin) {
    return null
  }
  if (redirectUri === CLAUDE_CALLBACK) {
    return 'claude'
  }
  const chatgptBack =
    back.pathname === '/connector_platform_oauth_redirect' ||
    /^\/connector\/oauth\/[\w-]+$/.test(back.pathname)
  return back.origin === 'https://chatgpt.com' && chatgptBack && !back.search ? 'chatgpt' : null
}
