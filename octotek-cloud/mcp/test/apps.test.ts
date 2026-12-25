import { expect, test } from 'vitest'
import { appOf } from '../src/apps'

test.each([
  [
    'https://claude.ai/oauth/mcp-oauth-client-metadata',
    'https://claude.ai/api/mcp/auth_callback',
    'claude'
  ],
  [
    'https://chatgpt.com/oauth/client.json',
    'https://chatgpt.com/connector_platform_oauth_redirect',
    'chatgpt'
  ],
  [
    'https://chatgpt.com/oauth/8Ih/client.json',
    'https://chatgpt.com/connector/oauth/8Ih',
    'chatgpt'
  ],
  ['registered-id', 'https://chatgpt.com/connector/oauth/8Ih', 'chatgpt'],
  [
    'https://claude.ai/oauth/claude-code-client-metadata',
    'http://127.0.0.1:4000/callback',
    'local'
  ],
  ['https://evil.example/client.json', 'https://claude.ai/api/mcp/auth_callback', null],
  ['https://claude.ai/oauth/mcp-oauth-client-metadata', 'https://evil.example/callback', null],
  ['registered-id', 'https://claude.ai.evil.example/api/mcp/auth_callback', null],
  ['registered-id', 'https://claude.ai/api/mcp/auth_callback?next=https://evil.example', null],
  ['registered-id', 'https://chatgpt.com/connector/oauth/../../evil', null],
  ['registered-id', 'http://chatgpt.com/connector_platform_oauth_redirect', null],
  ['registered-id', 'http://localhost.evil.example/callback', null],
  ['registered-id', 'not an address', null]
])('%s returning to %s is %s', (clientId, redirect, expected) => {
  expect(appOf(clientId, redirect)).toBe(expected)
})
