import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Needs Postgres and the PostgREST binary, so it stays out of `npm test`.
export default defineConfig({
  test: {
    root: fileURLToPath(new URL('../..', import.meta.url).href),
    include: ['test/stack/**/*.stacktest.ts'],
    reporters: ['verbose'],
    testTimeout: 30_000,
    hookTimeout: 120_000
  }
})
