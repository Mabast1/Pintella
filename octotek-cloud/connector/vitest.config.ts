import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// The same aliases wrangler.jsonc uses, so tests run the contract the worker is built with.
export default defineConfig({
  resolve: {
    alias: {
      '@orca-cloud/connector-contract': here(
        '../../cloud/packages/connector-contract/src/index.ts'
      ),
      '@orca-cloud/push-contract': here('../../cloud/packages/push-contract/src/index.ts'),
      zod: here('./node_modules/zod'),
      // The token test mints with the login worker's own code; resolve its curve library from here
      // so this folder's `npm ci && npm test` runs without login's node_modules.
      '@noble/curves': here('./node_modules/@noble/curves')
    }
  },
  test: { include: ['test/**/*.test.ts'] }
})
