// A local database shaped like a Supabase project: the auth stub, the API roles and every
// migration, on the same Postgres the database tests use (see test/db/README.md).
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))
const STUB = fileURLToPath(new URL('../../test/db/supabase-stub.sql', import.meta.url))
const LOCAL_ROLE = 'octotek_test'
const LOCAL_PASSWORD = 'octotek_test'
export const AUTHENTICATOR_PASSWORD = 'octotek_local'

export class StackError extends Error {}

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

async function canConnect(connectionString) {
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

function psqlAsPostgres(port, sql) {
  const psql = ['psql', '-p', port, '-v', 'ON_ERROR_STOP=1', '-d', 'postgres', '-c', sql]
  if (process.getuid?.() === 0) {
    run('su', ['postgres', '-c', psql.map((part) => `'${part.replace(/'/g, `'\\''`)}'`).join(' ')])
  } else {
    run('sudo', ['-n', '-u', 'postgres', ...psql])
  }
}

/** A superuser connection string: DATABASE_URL, else the local cluster (started if it is down). */
export async function adminUrl() {
  const fromEnv = process.env.DATABASE_URL?.trim()
  if (fromEnv) {
    if (!(await canConnect(fromEnv))) {
      throw new StackError(`Postgres is not answering at DATABASE_URL (${new URL(fromEnv).host}).`)
    }
    return fromEnv
  }
  let clusters = ''
  try {
    clusters = run('pg_lsclusters', ['--no-header'])
  } catch {
    throw new StackError(
      'Postgres is missing. Install Postgres 15 or newer (Debian/Ubuntu: apt install postgresql), ' +
        'or set DATABASE_URL to a superuser connection such as ' +
        'postgres://postgres:postgres@127.0.0.1:5432/postgres.'
    )
  }
  const cluster = clusters
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 4)
    .sort((a, b) => Number(b[0]) - Number(a[0]))[0]
  if (!cluster) {
    throw new StackError(
      'No local Postgres cluster found (pg_lsclusters is empty). Set DATABASE_URL.'
    )
  }
  const port = cluster[2]
  const url = `postgres://${LOCAL_ROLE}:${LOCAL_PASSWORD}@127.0.0.1:${port}/postgres`
  if (await canConnect(url)) {
    return url
  }
  try {
    if (cluster[3] !== 'online') {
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
    throw new StackError(
      `Could not prepare the local Postgres cluster (this needs root or passwordless sudo): ${error.message}. ` +
        'Or set DATABASE_URL to a superuser connection.'
    )
  }
  if (!(await canConnect(url))) {
    throw new StackError(`Could not connect to ${url} after preparing the local cluster.`)
  }
  return url
}

// The same roles test/db/global-setup.ts makes. PostgREST signs in as authenticator, so here it
// also gets a password.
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
  if not exists (select 1 from pg_roles where rolname = 'octotek_test_owner') then
    create role octotek_test_owner nologin nosuperuser bypassrls;
  end if;
end
$$;
alter role authenticator login password '${AUTHENTICATOR_PASSWORD}';`

const withDatabase = (url, database) => {
  const next = new URL(url)
  next.pathname = `/${database}`
  return next.toString()
}

/**
 * Makes sure `database` exists with everything applied. An existing database is used as it is
 * unless `reset` is set. Returns the superuser address (for the auth stand-in and seeding) and
 * the address PostgREST signs in with.
 */
export async function prepareDatabase({ database, reset }) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(database)) {
    throw new StackError(`Not a usable database name: ${database}`)
  }
  const admin = await adminUrl()
  const root = new pg.Client({ connectionString: admin })
  await root.connect()
  let created = false
  try {
    const version = Number((await root.query('show server_version_num')).rows[0].server_version_num)
    if (version < 150000) {
      throw new StackError('Postgres 15 or newer is needed.')
    }
    await root.query(CLUSTER_ROLES)
    const exists =
      (await root.query('select 1 from pg_database where datname = $1', [database])).rowCount > 0
    if (exists && reset) {
      await root.query(`drop database ${database} with (force)`)
    }
    if (!exists || reset) {
      await root.query(`create database ${database} owner octotek_test_owner`)
      created = true
    }
  } finally {
    await root.end()
  }
  const superuserUrl = withDatabase(admin, database)
  if (created) {
    const db = new pg.Client({ connectionString: superuserUrl })
    await db.connect()
    try {
      await db.query(readFileSync(STUB, 'utf8'))
      // What Supabase Auth keeps in its own tables and the stub leaves out.
      await db.query(`create unique index users_email_local on auth.users (lower(email))`)
      await db.query('set role octotek_test_owner')
      const files = readdirSync(MIGRATIONS)
        .filter((name) => /^\d{4}_.*\.sql$/.test(name))
        .sort()
      for (const file of files) {
        try {
          await db.query(readFileSync(`${MIGRATIONS}${file}`, 'utf8'))
        } catch (error) {
          throw new StackError(`migration ${file} failed: ${error.message}`)
        }
      }
    } catch (error) {
      await db.end()
      await dropDatabase(database).catch(() => {})
      throw error
    }
    await db.end()
  }
  const api = new URL(superuserUrl)
  api.username = 'authenticator'
  api.password = AUTHENTICATOR_PASSWORD
  return { created, superuserUrl, apiUrl: api.toString() }
}

export async function dropDatabase(database) {
  const root = new pg.Client({ connectionString: await adminUrl() })
  await root.connect()
  try {
    await root.query(`drop database if exists ${database} with (force)`)
  } finally {
    await root.end()
  }
}
