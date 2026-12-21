// Bundles app-host/main.ts with the app's session and profile modules swapped for stubs.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const stubbed =
  /(meetings-session|meetings-client|browser-session-registry|offscreen-page-window-lifecycle)$/
await build({
  entryPoints: [join(here, 'main.ts')],
  outfile: process.argv[2] || '/tmp/pintella-app-host/main.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  keepNames: true,
  external: ['electron'],
  logLevel: 'warning',
  plugins: [
    {
      name: 'stubs',
      setup(b) {
        b.onResolve({ filter: stubbed }, () => ({ path: join(here, 'stubs.ts') }))
      }
    }
  ]
})
