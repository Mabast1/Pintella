import { randomBytes, randomUUID } from 'node:crypto'
import pg from 'pg'
import { inject } from 'vitest'

export type Person = { id: string; email: string }
/**
 * Who a statement runs as. A person runs as `authenticated` with their id in the token claims,
 * exactly as the Data API does it. `owner` is the role that owns the tables (what the security
 * definer functions run as); `superuser` is the raw connection, for fixtures and catalog reads.
 */
export type Who = Person | 'anon' | 'service' | 'owner' | 'superuser' | 'signed-in-without-id'
export type Query = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>

export const pool = new pg.Pool({ connectionString: inject('databaseUrl'), max: 12 })

export async function closePool(): Promise<void> {
  await pool.end()
}

async function become(client: pg.PoolClient, who: Who): Promise<void> {
  const claims = (value: Record<string, string>) =>
    client.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(value)])
  if (who === 'superuser') {
    return
  }
  if (who === 'owner') {
    await client.query('set local role octotek_test_owner')
  } else if (who === 'anon') {
    await client.query('set local role anon')
    await claims({ role: 'anon' })
  } else if (who === 'service') {
    await client.query('set local role service_role')
    await claims({ role: 'service_role' })
  } else if (who === 'signed-in-without-id') {
    await client.query('set local role authenticated')
    await claims({ role: 'authenticated' })
  } else {
    await client.query('set local role authenticated')
    await claims({ sub: who.id, role: 'authenticated', email: who.email })
  }
}

/** One transaction as `who`: committed when `work` resolves, rolled back when it throws. */
export async function as<T>(who: Who, work: (query: Query) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await become(client, who)
    const result = await work(async (text, params) => (await client.query(text, params)).rows)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export const sql: Query = (text, params) => as('superuser', (query) => query(text, params))

/** Calls a function in `public` with named arguments, as the Data API's rpc endpoint does. */
export async function rpc<T = any>(
  who: Who,
  name: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const keys = Object.keys(args)
  const list = keys.map((key, index) => `${key} => $${index + 1}`).join(', ')
  const values = keys.map((key) => {
    const value = args[key]
    // p_users is a uuid[]: the driver sends an array as one. Everything else structured is JSON.
    if (key === 'p_users' && Array.isArray(value)) {
      return value
    }
    return value !== null && typeof value === 'object' ? JSON.stringify(value) : value
  })
  const rows = await as(who, (query) =>
    query<{ result: T }>(`select public.${name}(${list}) as result`, values)
  )
  return rows[0].result
}

/**
 * How a call ended: 'ok', the refusal code a function raised (P0001), or `pg:<sqlstate>` for
 * anything else (42501 is permission denied, 55000 is the audit log's append-only trigger).
 */
export async function outcome(work: Promise<unknown>): Promise<string> {
  try {
    await work
    return 'ok'
  } catch (error) {
    const failure = error as { code?: string; message?: string }
    return failure.code === 'P0001' ? String(failure.message) : `pg:${failure.code ?? 'unknown'}`
  }
}

export const tokenHash = (): string => randomBytes(32).toString('hex')
export const inDays = (days: number): string =>
  new Date(Date.now() + days * 24 * 60 * 60_000).toISOString()
const short = (): string => randomBytes(5).toString('hex')

export async function makePerson(label = 'person', confirmed = true): Promise<Person> {
  const person = { id: randomUUID(), email: `${label}-${short()}@example.test` }
  await sql(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
       values ($1, $2, case when $3 then now() end, $4)`,
    [person.id, person.email, confirmed, JSON.stringify({ full_name: `${label} ${short()}` })]
  )
  return person
}

export type Staff = { p_staff_user: string; p_staff_email: string }

export async function makeStaff(): Promise<Staff> {
  const person = await makePerson('staff')
  await sql(`insert into public.octotek_staff (user_id, email) values ($1, $2)`, [
    person.id,
    person.email
  ])
  return { p_staff_user: person.id, p_staff_email: person.email }
}

export type Organization = { id: string; slug: string; name: string; owner: Person; staff: Staff }

/** An organization made the real way: staff create it, the invited owner accepts. */
export async function makeCompany(seats = 10, staff?: Staff): Promise<Organization> {
  const by = staff ?? (await makeStaff())
  const owner = await makePerson('owner')
  const slug = `co-${short()}`
  const name = `Company ${slug}`
  const hash = tokenHash()
  const detail = await rpc('service', 'octotek_staff_org_create', {
    ...by,
    p_name: name,
    p_slug: slug,
    p_plan_key: 'team',
    p_seat_limit: seats,
    p_owner_email: owner.email,
    p_billing_email: null,
    p_notes: null,
    p_token_hash: hash,
    p_expires_at: inDays(14)
  })
  await rpc(owner, 'octotek_org_invite_accept', { p_token_hash: hash })
  return { id: detail.id, slug, name, owner, staff: by }
}

export type Invite = { id: string; hash: string; email: string }

export async function invite(
  organization: Organization,
  by: Person,
  email: string,
  role: string
): Promise<Invite> {
  const hash = tokenHash()
  const created = await rpc(by, 'octotek_org_invite_create', {
    p_org: organization.id,
    p_email: email,
    p_role: role,
    p_token_hash: hash,
    p_expires_at: inDays(14)
  })
  return { id: created.id, hash, email }
}

/** A new person who joins `company` with `role` through an invite from its owner. */
export async function join(organization: Organization, role: string, by?: Person): Promise<Person> {
  const person = await makePerson(role)
  const sent = await invite(organization, by ?? organization.owner, person.email, role)
  await rpc(person, 'octotek_org_invite_accept', { p_token_hash: sent.hash })
  return person
}

export async function seats(organization: Organization): Promise<{
  limit: number
  members: number
  pendingInvites: number
  used: number
  available: number
  guests: number
}> {
  return (await rpc(organization.owner, 'octotek_org_get', { p_org: organization.id })).seats
}

export async function auditActions(orgId: string): Promise<string[]> {
  const rows = await sql<{ action: string }>(
    `select action from public.octotek_org_audit where org_id = $1 order by id`,
    [orgId]
  )
  return rows.map((row) => row.action)
}

/** Tables migration 0006 added, from the catalog, so a later table cannot dodge the checks. */
export async function orgTables(): Promise<string[]> {
  const rows = await sql<{ name: string }>(
    `select c.relname as name from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
        and c.relname not in (select name from octotek_test.baseline where kind = 'table')
        and c.relname not like 'octotek\\_kb\\_%'
      order by 1`
  )
  return rows.map((row) => row.name)
}

/** Tables migration 0007 (knowledge) added, partitions included. */
export async function kbTables(): Promise<string[]> {
  const rows = await sql<{ name: string }>(
    `select c.relname as name from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
        and c.relname like 'octotek\\_kb\\_%'
      order by 1`
  )
  return rows.map((row) => row.name)
}

export type FunctionInfo = {
  schema: string
  name: string
  signature: string
  args: number
  definer: boolean
  config: string[] | null
  anon: boolean
  authenticated: boolean
  service: boolean
  everyone: boolean
}

const KB_FUNCTION = `(n.nspname = 'octotek_kb_private'
  or (n.nspname = 'public' and p.proname like 'octotek\\_kb\\_%'))`

/** Functions migration 0006 added: everything new in public, and all of octotek_private. */
export const orgFunctions = (): Promise<FunctionInfo[]> => functionsWhere(`not ${KB_FUNCTION}`)

/** Functions migration 0007 (knowledge) added: octotek_kb_* in public, all of octotek_kb_private. */
export const kbFunctions = (): Promise<FunctionInfo[]> => functionsWhere(KB_FUNCTION)

async function functionsWhere(condition: string): Promise<FunctionInfo[]> {
  return sql<FunctionInfo>(
    `select n.nspname as schema, p.proname as name, p.oid::regprocedure::text as signature,
            p.pronargs::int as args, p.prosecdef as definer, p.proconfig as config,
            has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
            has_function_privilege('service_role', p.oid, 'execute') as service,
            (p.proacl is null or exists (
               select 1 from aclexplode(p.proacl) a where a.grantee = 0)) as everyone
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname in ('octotek_private', 'octotek_kb_private')
         or (n.nspname = 'public'
             and p.proname not in (select name from octotek_test.baseline where kind = 'function')))
        and ${condition}
      order by 1, 2`
  )
}
