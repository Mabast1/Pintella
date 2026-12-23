import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const root = fileURLToPath(new URL('../..', import.meta.url))

// Needs Postgres and the PostgREST binary, so it stays out of `npm test`: the file ends in .stacktest.ts.
export default defineConfig({
  test: {
    root,
    include: ['test/stack/**/*.stacktest.ts'],
    fileParallelism: false,
    reporters: ['verbose'],
    testTimeout: 30_000,
    hookTimeout: 120_000
  }
})
