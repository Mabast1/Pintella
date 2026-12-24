// Seeds a scratch database at scale and times the hot paths of the organizations migration.
// Not part of `npm run test:db`. Run: node test/db/perf/perf.mjs  (add --keep to keep the database).
// Needs the same Postgres as test:db: DATABASE_URL (superuser), or the local cluster after
// `npm run test:db` has run once (it creates the octotek_test role).
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const ORGS = 2000
const BIG_ORG_MEMBERS = 5000
const MEMBERSHIPS = 50_000
const AUDIT_ROWS = 200_000
const RUNS = 7

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
const admin =
  process.env.DATABASE_URL?.trim() || 'postgres://octotek_test:octotek_test@127.0.0.1:5432/postgres'
const database = `octotek_perf_${process.pid}`
const keep = process.argv.includes('--keep')

const root = new pg.Client({ connectionString: admin })
await root.connect()
await root.query(`create database ${database} owner octotek_test_owner`)
await root.end()
const url = new URL(admin)
url.pathname = `/${database}`
const db = new pg.Client({ connectionString: url.toString() })
await db.connect()

async function seed() {
  await db.query(readFileSync(here('../supabase-stub.sql'), 'utf8'))
  await db.query('set role octotek_test_owner')
  for (const file of readdirSync(here('../../../supabase/migrations/'))
    .filter((n) => /^\d{4}_.*\.sql$/.test(n))
    .sort()) {
    await db.query(readFileSync(here(`../../../supabase/migrations/${file}`), 'utf8'))
  }
  await db.query('reset role')
  const users = MEMBERSHIPS
  await db.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
       select ('00000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid, 'user' || n || '@perf.test', now(),
              jsonb_build_object('full_name', 'User ' || n)
         from generate_series(1, $1) n`,
    [users]
  )
  await db.query(
    `insert into public.octotek_orgs (id, kind, name, slug, plan_key, seat_limit, created_at)
       select ('10000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid, 'team',
              'Company ' || n || ' ' || md5(n::text), 'co-' || n, 'team',
              case when n = 1 then 20000 else 200 end, now() - (n || ' minutes')::interval
         from generate_series(1, $1) n`,
    [ORGS]
  )
  // Every login also has its Personal space, as in production.
  await db.query(
    `insert into public.octotek_orgs (id, kind, name, plan_key, seat_limit, owner_user_id)
       select id, 'personal', 'Personal', 'individual', 1, id from auth.users`
  )
  await db.query(
    `insert into public.octotek_org_members (org_id, user_id, role, is_primary_owner, provisioned_by)
       select id, id, 'owner', true, 'system' from auth.users`
  )
  // Organization 1 is the large one; the rest share the remaining memberships evenly.
  await db.query(
    `insert into public.octotek_org_members (org_id, user_id, role, is_primary_owner, status)
       select ('10000000-0000-4000-8000-' || lpad(to_hex(org), 12, '0'))::uuid,
              ('00000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
              case when pos = 1 then 'owner' when pos <= 3 then 'admin' when n % 20 = 0 then 'guest' else 'member' end,
              pos = 1,
              case when pos > 3 and n % 50 = 7 then 'removed' when pos > 3 and n % 50 = 9 then 'suspended' else 'active' end
         from (
           select n, org, row_number() over (partition by org order by n) as pos
             from (
               select n, case when n <= $1 then 1 else 2 + (n % ($2 - 1)) end as org
                 from generate_series(1, $3) n
             ) placed
         ) ranked`,
    [BIG_ORG_MEMBERS, ORGS, MEMBERSHIPS]
  )
  // The person the timings run as: an admin of the large organization and a member of 4 others.
  await db.query(
    `insert into public.octotek_org_members (org_id, user_id, role)
       select ('10000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
              '00000000-0000-4000-8000-000000000002', 'member'
         from generate_series(100, 103) n`
  )
  await db.query(
    `insert into public.octotek_org_invites (org_id, email, role, token_hash, expires_at)
       select ('10000000-0000-4000-8000-' || lpad(to_hex(1 + n % $1), 12, '0'))::uuid,
              'invited' || n || '@perf.test', 'member', md5(n::text) || md5((n + 1)::text),
              now() + interval '10 days'
         from generate_series(1, 5000) n`,
    [ORGS]
  )
  await db.query(
    `insert into public.octotek_org_audit (org_id, at, actor_type, actor_id, actor_email, action, target_type, target_label, after)
       select ('10000000-0000-4000-8000-' || lpad(to_hex(case when n % 4 = 0 then 1 else 1 + n % $1 end), 12, '0'))::uuid,
              now() - ((($2 - n) / 20) || ' minutes')::interval, 'user',
              ('00000000-0000-4000-8000-' || lpad(to_hex(1 + n % 3), 12, '0'))::uuid,
              'user' || (1 + n % 3) || '@perf.test', 'member.invited', 'invite', 'someone@perf.test',
              '{"role": "member"}'::jsonb
         from generate_series(1, $2) n`,
    [ORGS, AUDIT_ROWS]
  )
  await db.query('vacuum analyze')
}

const BIG = '10000000-0000-4000-8000-000000000001'
const MID = '10000000-0000-4000-8000-000000000064'
const ADMIN = { sub: '00000000-0000-4000-8000-000000000002', role: 'authenticated' }
const MEMBER = { sub: '00000000-0000-4000-8000-000000000bb8', role: 'authenticated' }

async function time(label, role, claims, statement, params = []) {
  const times = []
  let plan = ''
  for (let run = 0; run < RUNS; run += 1) {
    await db.query('begin')
    await db.query(`set local role ${role}`)
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    const { rows } = await db.query(`explain (analyze, buffers, format json) ${statement}`, params)
    await db.query('rollback')
    const top = rows[0]['QUERY PLAN'][0]
    times.push(top['Planning Time'] + top['Execution Time'])
    plan = JSON.stringify(top.Plan)
  }
  times.sort((a, b) => a - b)
  const nodes = [...plan.matchAll(/"Node Type":"([^"]+)"(?:[^{}]*?"Index Name":"([^"]+)")?/g)]
    .map((m) => (m[2] ? `${m[1]} ${m[2]}` : m[1]))
    .filter((node) => /Scan/.test(node))
  console.log(
    `${label.padEnd(58)} ${times[Math.floor(RUNS / 2)].toFixed(2).padStart(8)} ms  ${[...new Set(nodes)].join(', ')}`
  )
}

try {
  const started = Date.now()
  await seed()
  const counts = await db.query(
    `select (select count(*) from public.octotek_orgs where kind = 'team') as orgs,
            (select count(*) from public.octotek_org_members) as members,
            (select count(*) from public.octotek_org_audit) as audit`
  )
  console.log(`seeded in ${((Date.now() - started) / 1000).toFixed(1)} s:`, counts.rows[0])
  console.log(`median of ${RUNS} runs, planning + execution\n`)
  await time(
    'octotek_my_orgs() (5 organizations + Personal)',
    'authenticated',
    ADMIN,
    'select public.octotek_my_orgs()'
  )
  await time(
    'direct select octotek_orgs (RLS)',
    'authenticated',
    ADMIN,
    'select id, name from public.octotek_orgs'
  )
  await time(
    'direct select octotek_org_members, 22-person organization (RLS)',
    'authenticated',
    ADMIN,
    'select user_id, role, status from public.octotek_org_members where org_id = $1',
    [MID]
  )
  await time(
    'direct select octotek_org_members, 5,000-person organization',
    'authenticated',
    ADMIN,
    'select user_id, role, status from public.octotek_org_members where org_id = $1',
    [BIG]
  )
  await time(
    'direct select octotek_org_members as a plain member',
    'authenticated',
    MEMBER,
    'select user_id, role, status from public.octotek_org_members where org_id = $1 limit 50',
    [BIG]
  )
  await time(
    'direct select octotek_org_audit, newest 50 (RLS)',
    'authenticated',
    ADMIN,
    'select id, action from public.octotek_org_audit where org_id = $1 order by id desc limit 50',
    [BIG]
  )
  await time(
    'octotek_org_get, 22-person organization',
    'authenticated',
    ADMIN,
    'select public.octotek_org_get($1)',
    [MID]
  )
  await time(
    'octotek_org_get with seat usage, 5,000-person organization',
    'authenticated',
    ADMIN,
    'select public.octotek_org_get($1)',
    [BIG]
  )
  await time(
    'octotek_org_roster, 22-person organization',
    'authenticated',
    ADMIN,
    'select public.octotek_org_roster($1)',
    [MID]
  )
  await time(
    'octotek_org_roster, 5,000-person organization',
    'authenticated',
    ADMIN,
    'select public.octotek_org_roster($1)',
    [BIG]
  )
  await time(
    'octotek_org_audit_list, 50 of 50,000 rows',
    'authenticated',
    ADMIN,
    'select public.octotek_org_audit_list($1, 50, null)',
    [BIG]
  )
  await time(
    'octotek_org_audit_list, a page deep in the log',
    'authenticated',
    ADMIN,
    'select public.octotek_org_audit_list($1, 50, 100000)',
    [BIG]
  )
  const midOwner = await db.query(
    `select user_id from public.octotek_org_members where org_id = $1 and role = 'owner'`,
    [MID]
  )
  await time(
    'octotek_org_invite_create, 22-person organization',
    'authenticated',
    { ...ADMIN, sub: midOwner.rows[0].user_id },
    `select public.octotek_org_invite_create($1, 'new@perf.test', 'member', $2, now() + interval '14 days')`,
    [MID, 'ab'.repeat(32)]
  )
  await time(
    'octotek_org_invite_create, 5,000-person organization',
    'authenticated',
    ADMIN,
    `select public.octotek_org_invite_create($1, 'new@perf.test', 'member', $2, now() + interval '14 days')`,
    [BIG, 'ab'.repeat(32)]
  )
  await time(
    'octotek_org_rename (change + audit + rate check)',
    'authenticated',
    ADMIN,
    `select public.octotek_org_rename($1, 'Renamed')`,
    [BIG]
  )
  await time(
    'octotek_staff_orgs, first page',
    'service_role',
    { role: 'service_role' },
    'select public.octotek_staff_orgs(null, 50, 0)'
  )
  await time(
    'octotek_staff_orgs, search by name',
    'service_role',
    { role: 'service_role' },
    `select public.octotek_staff_orgs('company 15', 50, 0)`
  )
  await time(
    'octotek_staff_orgs, search by owner email',
    'service_role',
    { role: 'service_role' },
    `select public.octotek_staff_orgs('user5021@perf', 50, 0)`
  )
  await time(
    'octotek_staff_org, 22-person organization',
    'service_role',
    { role: 'service_role' },
    'select public.octotek_staff_org($1)',
    [MID]
  )
  console.log('\nstatements inside the functions, run on their own so the plan shows:')
  await time(
    'membership check (user_actor)',
    'octotek_test_owner',
    {},
    `select role from public.octotek_org_members where org_id = $1 and user_id = $2 and status = 'active'`,
    [BIG, ADMIN.sub]
  )
  await time(
    'my organizations (policy helper)',
    'octotek_test_owner',
    {},
    `select org_id from public.octotek_org_members where user_id = $1 and status = 'active'`,
    [ADMIN.sub]
  )
  await time(
    'seat count, 5,000-person organization',
    'octotek_test_owner',
    {},
    `select count(*) from public.octotek_org_members where org_id = $1 and status = 'active' and role <> 'guest'`,
    [BIG]
  )
  await time(
    'pending invite count',
    'octotek_test_owner',
    {},
    `select count(*) from public.octotek_org_invites where org_id = $1 and status = 'pending' and expires_at > now() and role <> 'guest'`,
    [BIG]
  )
  await time(
    'already a member? (by email, 5,000-person organization)',
    'octotek_test_owner',
    {},
    `select 1 from public.octotek_org_members m join auth.users u on u.id = m.user_id
      where m.org_id = $1 and m.status in ('active', 'suspended') and lower(u.email) = 'new@perf.test'`,
    [BIG]
  )
  await time(
    'rate check: 2,000th newest row of one person',
    'octotek_test_owner',
    {},
    `select at from public.octotek_org_audit where org_id = $1 and actor_id = $2 order by id desc offset 1999 limit 1`,
    [BIG, ADMIN.sub]
  )
  await time(
    'audit page',
    'octotek_test_owner',
    {},
    `select id from public.octotek_org_audit where org_id = $1 order by id desc limit 50`,
    [BIG]
  )
  await time(
    'invites to one address today',
    'octotek_test_owner',
    {},
    `select count(*) from public.octotek_org_invites where org_id = $1 and email = 'new@perf.test' and created_at > now() - interval '24 hours'`,
    [BIG]
  )
} finally {
  await db.end()
  if (keep) {
    console.log(`\nkept ${url.toString()}`)
  } else {
    const cleanup = new pg.Client({ connectionString: admin })
    await cleanup.connect()
    await cleanup.query(`drop database if exists ${database} with (force)`)
    await cleanup.end()
  }
}
