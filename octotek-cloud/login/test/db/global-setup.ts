import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import type { TestProject } from 'vitest/node'

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))
const STUB = fileURLToPath(new URL('./supabase-stub.sql', import.meta.url))
const LOCAL_ROLE = 'octotek_test'
const LOCAL_PASSWORD = 'octotek_test'

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string
  }
}

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function tryRun(command: string, args: string[]): string | null {
  try {
    return run(command, args)
  } catch {
    return null
  }
}

async function canConnect(connectionString: string): Promise<boolean> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 3000 })
  try {
    await client.connect()
    await client.query('select 1')
    return true
  } catch {
    return false
  } finally {
    await client.end().catch(() => {})
  }
}

function psqlAsPostgres(port: string, sql: string): void {
  const psql = ['psql', '-p', port, '-v', 'ON_ERROR_STOP=1', '-d', 'postgres', '-c', sql]
  if (process.getuid?.() === 0) {
    // Peer authentication: only the postgres system user may connect as postgres.
    run('su', ['postgres', '-c', psql.map((part) => `'${part.replace(/'/g, `'\\''`)}'`).join(' ')])
  } else {
    run('sudo', ['-n', '-u', 'postgres', ...psql])
  }
}

/** A superuser connection string: DATABASE_URL, else the local cluster (started if it is down). */
async function adminUrl(): Promise<string> {
  const fromEnv = process.env.DATABASE_URL?.trim()
  if (fromEnv) {
    return fromEnv
  }
  const clusters = tryRun('pg_lsclusters', ['--no-header']) ?? ''
  const cluster = clusters
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 4)
    .sort((a, b) => Number(b[0]) - Number(a[0]))[0]
  const port = cluster?.[2] ?? '5432'
  const url = `postgres://${LOCAL_ROLE}:${LOCAL_PASSWORD}@127.0.0.1:${port}/postgres`
  if (await canConnect(url)) {
    return url
  }
  try {
    if (cluster && cluster[3] !== 'online') {
      run('pg_ctlcluster', [cluster[0], cluster[1], 'start'])
    }
    psqlAsPostgres(
      port,
      `do $$ begin
         if not exists (select 1 from pg_roles where rolname = '${LOCAL_ROLE}') then
           create role ${LOCAL_ROLE} superuser login password '${LOCAL_PASSWORD}';
         end if;
       end $$`
    )
  } catch (error) {
    throw new Error(
      'test:db needs Postgres. Set DATABASE_URL to a superuser connection ' +
        '(for example postgres://postgres:postgres@127.0.0.1:5432/postgres), or install a local ' +
        `cluster this script can start. Tried ${url}. Cause: ${String(error)}`
    )
  }
  if (!(await canConnect(url))) {
    throw new Error(`test:db could not connect to ${url} after preparing the local cluster`)
  }
  return url
}

const CLUSTER_ROLES = `
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator login noinherit;
    grant anon, authenticated, service_role to authenticator;
  end if;
  -- Stands in for Supabase's postgres role: owns the objects, skips row level security, and
  -- is not a superuser, so a function that needs more than Supabase gives it fails here too.
  if not exists (select 1 from pg_roles where rolname = 'octotek_test_owner') then
    create role octotek_test_owner nologin nosuperuser bypassrls;
  end if;
end
$$;`

const BASELINE = `
insert into octotek_test.baseline (kind, name)
  select 'table', c.relname from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p')
  union all
  select 'function', p.proname from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public';`

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const admin = await adminUrl()
  const database = `octotek_test_${process.pid}_${Date.now()}`
  const root = new pg.Client({ connectionString: admin })
  await root.connect()
  await root.query(CLUSTER_ROLES)
  await root.query(`create database ${database} owner octotek_test_owner`)
  await root.end()

  const scratchUrl = new URL(admin)
  scratchUrl.pathname = `/${database}`
  const scratch = new pg.Client({ connectionString: scratchUrl.toString() })
  await scratch.connect()
  try {
    await scratch.query(readFileSync(STUB, 'utf8'))
    const files = readdirSync(MIGRATIONS)
      .filter((name) => /^\d{4}_.*\.sql$/.test(name))
      .sort()
    await scratch.query('set role octotek_test_owner')
    for (const file of files) {
      if (file.startsWith('0006')) {
        await scratch.query('reset role')
        await scratch.query(BASELINE)
        await scratch.query('set role octotek_test_owner')
      }
      try {
        await scratch.query(readFileSync(`${MIGRATIONS}${file}`, 'utf8'))
        if (/^00(0[6-9]|[1-9]\d)/.test(file)) {
          // The migration says it is safe to run again; hold it to that.
          await scratch.query(readFileSync(`${MIGRATIONS}${file}`, 'utf8'))
        }
      } catch (error) {
        throw new Error(`migration ${file} failed: ${(error as Error).message}`)
      }
    }
  } finally {
    await scratch.end()
  }
  project.provide('databaseUrl', scratchUrl.toString())

  return async () => {
    if (process.env.OCTOTEK_TEST_KEEP_DB) {
      console.log(`kept scratch database: ${scratchUrl.toString()}`)
      return
    }
    const cleanup = new pg.Client({ connectionString: admin })
    await cleanup.connect()
    await cleanup.query(`drop database if exists ${database} with (force)`)
    await cleanup.end()
  }
}
