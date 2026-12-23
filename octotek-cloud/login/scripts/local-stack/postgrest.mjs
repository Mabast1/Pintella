// Runs the real PostgREST, the program behind Supabase's Data API, against the local database.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { JWT_SECRET } from './keys.mjs'
import { StackError } from './postgres.mjs'

const VERSION = 'v14.1'
const ASSET = `postgrest-${VERSION}-linux-static-x86-64.tar.xz`
const SHA256 = 'bdab6ab3389ca0d6c1f3b8363491674dbca71875c3f30261d92d8fecdde35277'
const CACHE = fileURLToPath(new URL('./.cache/', import.meta.url))

function onPath(name) {
  try {
    return execFileSync('which', [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return null
  }
}

/** POSTGREST_BIN, else the pinned official static build (downloaded once), else one on PATH. */
export function postgrestBinary() {
  const fromEnv = process.env.POSTGREST_BIN?.trim()
  if (fromEnv) {
    if (!existsSync(fromEnv)) {
      throw new StackError(`POSTGREST_BIN points at ${fromEnv}, which does not exist.`)
    }
    return fromEnv
  }
  const cached = `${CACHE}postgrest-${VERSION}`
  if (existsSync(cached)) {
    return cached
  }
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    const installed = onPath('postgrest')
    if (installed) {
      return installed
    }
    throw new StackError(
      `No PostgREST build is fetched automatically for ${process.platform}/${process.arch}. ` +
        'Install it (macOS: brew install postgrest) or set POSTGREST_BIN to the binary.'
    )
  }
  mkdirSync(CACHE, { recursive: true })
  const archive = `${CACHE}${ASSET}`
  const url = `https://github.com/PostgREST/postgrest/releases/download/${VERSION}/${ASSET}`
  console.log(`local stack: downloading PostgREST ${VERSION} (once, about 4 MB)`)
  try {
    // curl, not fetch: it follows the machine's proxy and certificate settings.
    execFileSync('curl', ['-fsSL', '--retry', '2', '-o', archive, url], {
      stdio: ['ignore', 'ignore', 'pipe']
    })
    const digest = createHash('sha256').update(readFileSync(archive)).digest('hex')
    if (digest !== SHA256) {
      throw new Error(`checksum mismatch: got ${digest}`)
    }
    const unpacked = `${CACHE}unpack-${process.pid}`
    mkdirSync(unpacked, { recursive: true })
    execFileSync('tar', ['-xJf', archive, '-C', unpacked], { stdio: ['ignore', 'ignore', 'pipe'] })
    chmodSync(`${unpacked}/postgrest`, 0o755)
    renameSync(`${unpacked}/postgrest`, cached)
    rmSync(unpacked, { recursive: true, force: true })
    rmSync(archive, { force: true })
  } catch (error) {
    rmSync(archive, { force: true })
    throw new StackError(
      `Could not fetch PostgREST from ${url}: ${error.message.trim()}. ` +
        'Download it by hand and set POSTGREST_BIN to the binary.'
    )
  }
  return cached
}

/** Starts PostgREST on 127.0.0.1:port and resolves once it answers. */
export async function startPostgrest({ dbUri, port, quiet }) {
  const binary = postgrestBinary()
  const child = spawn(binary, [], {
    env: {
      PATH: process.env.PATH,
      PGRST_DB_URI: dbUri,
      PGRST_DB_SCHEMAS: 'public',
      PGRST_DB_ANON_ROLE: 'anon',
      PGRST_JWT_SECRET: JWT_SECRET,
      PGRST_SERVER_HOST: '127.0.0.1',
      PGRST_SERVER_PORT: String(port),
      PGRST_DB_POOL: '10',
      PGRST_LOG_LEVEL: quiet ? 'crit' : 'error'
    },
    stdio: ['ignore', 'inherit', 'pipe']
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000)
    if (!quiet) process.stderr.write(chunk)
  })
  let exited = null
  child.once('exit', (code, signal) => {
    exited = `exit ${code ?? signal}`
  })
  const stop = () =>
    new Promise((resolve) => {
      if (exited) return resolve()
      child.once('exit', () => resolve())
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 3000).unref()
    })
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (exited) {
      throw new StackError(`PostgREST stopped at once (${exited}): ${stderr.trim() || 'no output'}`)
    }
    try {
      // The root answers only once the schema cache is loaded.
      const response = await fetch(`http://127.0.0.1:${port}/`, {
        signal: AbortSignal.timeout(1000)
      })
      if (response.ok) {
        return { stop, child }
      }
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  await stop()
  throw new StackError(
    `PostgREST did not become ready on port ${port}: ${stderr.trim() || 'no output'}`
  )
}
