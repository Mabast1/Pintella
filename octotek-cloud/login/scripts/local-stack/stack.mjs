// Starts the whole local stack in this process: Postgres database, PostgREST, the gateway with
// the auth stand-in, and the worker. Used by `npm run local` and by the end-to-end test.
import net from 'node:net'
import { randomBytes } from 'node:crypto'
import { createFakeAuth, DEV_CODE } from './fake-auth.mjs'
import { close, createGateway, listen } from './gateway.mjs'
import { ANON_KEY, SERVICE_KEY } from './keys.mjs'
import { StackError, dropDatabase, prepareDatabase } from './postgres.mjs'
import { startPostgrest } from './postgrest.mjs'
import { seed } from './seed.mjs'
import { createWorkerServer, loadKnowledgeService } from './worker-host.mjs'

export { StackError, DEV_CODE, ANON_KEY, SERVICE_KEY }

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => resolve(false))
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)))
  })
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

async function claim(name, wanted) {
  if (!wanted) {
    return freePort()
  }
  if (!(await portIsFree(wanted))) {
    throw new StackError(
      `Port ${wanted} (${name}) is already in use. Stop what is using it, or choose another with --${name}-port.`
    )
  }
  return wanted
}

/**
 * ports: 0 or absent picks a free one. `temporary` drops the database on stop. Returns the
 * addresses, the keys and a `stop` that shuts everything down in order.
 */
export async function startStack(options = {}) {
  const {
    database = 'octotek_local',
    reset = false,
    temporary = false,
    withSeed = false,
    quiet = false
  } = options
  const ports = {
    worker: await claim('worker', options.ports?.worker),
    supabase: await claim('supabase', options.ports?.supabase),
    postgrest: await claim('postgrest', options.ports?.postgrest)
  }
  const stops = []
  const stop = async () => {
    for (const step of stops.splice(0).reverse()) {
      await step().catch((error) => console.error('local stack: stopping:', error.message))
    }
  }
  try {
    const db = await prepareDatabase({ database, reset: reset || temporary })
    if (temporary) stops.push(() => dropDatabase(database))

    const postgrest = await startPostgrest({ dbUri: db.apiUrl, port: ports.postgrest, quiet })
    stops.push(postgrest.stop)

    const auth = createFakeAuth({
      databaseUrl: db.superuserUrl,
      accessTtlSeconds: options.accessTtlSeconds
    })
    stops.push(() => auth.close())
    const gateway = createGateway({ auth, postgrestPort: ports.postgrest })
    await listen(gateway, ports.supabase)
    stops.push(() => close(gateway))

    const publicUrl = `http://localhost:${ports.worker}`
    const supabaseUrl = `http://127.0.0.1:${ports.supabase}`
    const env = {
      SUPABASE_URL: supabaseUrl,
      SUPABASE_PUBLISHABLE_KEY: ANON_KEY,
      SUPABASE_SECRET_KEY: SERVICE_KEY,
      OCTOTEK_CODE_SECRET: options.codeSecret ?? randomBytes(32).toString('base64url'),
      OCTOTEK_PUBLIC_URL: publicUrl,
      OCTOTEK_SHARE_URL: '',
      OCTOTEK_ORGS_ENABLED: '1',
      ...options.env
    }
    const knowledge = await loadKnowledgeService({
      SUPABASE_URL: supabaseUrl,
      SUPABASE_PUBLISHABLE_KEY: ANON_KEY,
      SUPABASE_SECRET_KEY: SERVICE_KEY,
      // No model runs locally: words are hashed, which is enough to try the whole flow.
      KNOWLEDGE_EMBEDDER: 'local-hash',
      ...options.knowledgeEnv
    })
    env.KNOWLEDGE = knowledge
    const worker = await createWorkerServer({ env, publicUrl })
    await listen(worker, ports.worker)
    stops.push(() => close(worker))

    const seeded = withSeed ? await seed({ databaseUrl: db.superuserUrl, publicUrl }) : null
    return {
      publicUrl,
      supabaseUrl,
      postgrestUrl: `http://127.0.0.1:${ports.postgrest}`,
      databaseUrl: db.superuserUrl,
      databaseCreated: db.created,
      anonKey: ANON_KEY,
      serviceKey: SERVICE_KEY,
      seeded,
      knowledge,
      stop
    }
  } catch (error) {
    await stop()
    throw error
  }
}
