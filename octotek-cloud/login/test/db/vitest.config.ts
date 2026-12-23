import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const root = fileURLToPath(new URL('../..', import.meta.url))

// Kept apart from `npm test`, which must not need a database: these files end in .dbtest.ts.
export default defineConfig({
  test: {
    root,
    include: ['test/db/**/*.dbtest.ts'],
    globalSetup: [`${root}test/db/global-setup.ts`],
    fileParallelism: false,
    reporters: ['verbose'],
    testTimeout: 30_000,
    hookTimeout: 60_000
  }
})
