# Database tests

These run the real migrations on a real Postgres and prove the rules of
`supabase/migrations/0006_octotek_organizations.sql`: two organizations cannot see or change each
other, roles and seats hold under concurrency, the audit log is append only, and nothing is open
to signed-out visitors. `npm test` does not need a database and does not run them.

## Run

```sh
npm run test:db
```

The output is one line per check and the exit code is non-zero on any failure.

Which Postgres it uses:

1. `DATABASE_URL`, when set. It must be a superuser connection, because the suite creates the
   Supabase roles and a scratch database:
   `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres npm run test:db`
   (for example `docker run --rm -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16`).
2. Otherwise the local Debian or Ubuntu cluster (`pg_lsclusters`). It is started if it is down,
   and a `octotek_test` superuser is created on first use. This needs root, or passwordless
   `sudo -u postgres`.

Postgres 15 or newer.

## What a run does

- Creates a fresh database `octotek_test_<pid>_<time>` and drops it afterwards. Set
  `OCTOTEK_TEST_KEEP_DB=1` to keep it and print its address.
- Applies `supabase-stub.sql`: the `auth` schema and `auth.uid()` as Supabase defines them, the
  roles `anon`, `authenticated`, `service_role` and `authenticator`, and the default grants older
  Supabase projects give new objects in `public` (so a forgotten `revoke` is caught).
- Applies the migrations in order as a role that, like Supabase's `postgres`, owns the
  objects and skips row level security but is not a superuser. 0006 and later are applied twice,
  because they say they are safe to run again.
- Runs every `*.dbtest.ts` file. Tests act as a person the way the Data API does:
  `set local role authenticated` plus the token claims in `request.jwt.claims`.

## Files

| File                        | Proves                                                                                                                                                                            |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isolation.dbtest.ts`       | No table row and no function crosses organizations; direct writes are refused; signed-out visitors get nothing; guests, members and removed people see only what they should      |
| `catalog.dbtest.ts`         | Row level security on every table, every function security definer with a fixed search path, each granted to exactly one role                                                     |
| `seats.dbtest.ts`           | Seat counting, and the last seat under concurrent invites                                                                                                                         |
| `roles.dbtest.ts`           | Role order, last owner, primary owner, transfer, leaving                                                                                                                          |
| `invites.dbtest.ts`         | Email binding, single use, expiry, revoke, resend                                                                                                                                 |
| `audit.dbtest.ts`           | One audit row per change, append only, paging                                                                                                                                     |
| `personal.dbtest.ts`        | Personal spaces: created once, refuse member functions                                                                                                                            |
| `staff.dbtest.ts`           | Staff console functions, support access, both logs                                                                                                                                |
| `suspended.dbtest.ts`       | A suspended organization refuses changes and still answers reads                                                                                                                  |
| `store.dbtest.ts`           | `src/orgs/supabase-store.ts` against the real functions                                                                                                                           |
| `parity.dbtest.ts`          | The scenario in `test/orgs-parity.ts`, which `npm test` runs against the in-memory store, gives the same answers on the real functions                                            |
| `kb-groups.dbtest.ts`       | Groups (0008): who may manage them, limits, and that a group on a knowledge folder gives exactly its access, only in its own organization, only while someone is in it and active |
| `kb-imports.dbtest.ts`      | Imports (0008): the plan and the run agree, merging and skipping, access inherited from the target, one audit row, counters, cross-organization ids                               |
| `kb-housekeeping.dbtest.ts` | Housekeeping (0009): organizations take turns, an outage is not a try, Trash is deleted after 30 days and never early                                                             |
| `kb-outside.dbtest.ts`      | Outside AI apps (0011): off until staff switch it on, one person's access, kept-out departments, limits, and every way a connection ends for good                                 |
| `hardening.dbtest.ts`       | Limits on growth, oversized input, anonymous sign-ins, what plain members may read, races, recovery after a login is deleted                                                      |

`data-api.ts` stands in for PostgREST in the two store tests: it runs each call in a transaction
with the caller's claims set, the way the Data API does. `perf/perf.mjs` is not a test: run
`node test/db/perf/perf.mjs` to seed a large scratch database and print timings (`--keep` leaves
the database in place for `EXPLAIN`).

The table and function lists come from the catalog, not from a list kept by hand. A new table
without an `org_id` and fixture rows for both organizations, or a new people function without an
entry in the cross-company map, fails the run until it is covered.
