import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The sign-in library imports a module that only Cloudflare's runtime has.
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
    alias: {
      'cloudflare:workers': fileURLToPath(new URL('test/runtime.ts', import.meta.url).href)
    }
  }
})
