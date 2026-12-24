# Local stack

Runs the login service with its real database rules on one machine, without a Supabase project
and without Cloudflare. For trying the organization and staff consoles in a browser and for the
end-to-end test. It is not a substitute for a Supabase test project: see "Limits" below.

## Run

```sh
npm run local -- --reset --seed   # empty database, staff member and two demo organizations
npm run local                     # keep the data from last time
npm run test:stack                # the end-to-end test, on free ports and its own database
```

It prints the addresses when it is up:

| What                                                  | Default address                       |
| ----------------------------------------------------- | ------------------------------------- |
| The service (API, organization console, staff portal) | http://localhost:8788                 |
| Supabase stand-in (`/rest/v1`, `/auth/v1`)            | http://127.0.0.1:54331                |
| PostgREST itself                                      | http://127.0.0.1:54332                |
| Database                                              | `octotek_local` on the local Postgres |

Signing in: any email address works and the code is always `123456`; no email is sent. The
staff member is `staff@octotek.io`; the authenticator step of the staff portal also takes
`123456`. `GET http://127.0.0.1:54331/__dev/last-code?email=<address>` shows the code and the
link the last email to an address would have held.

`--seed` adds the staff member and two organizations if they are missing: Acme Robotics (5 seats,
owner `olivia@acme.test`, member `marco@acme.test`, one pending invite) and Globex (2 seats,
nobody joined yet). The join links of the pending invites are printed.

Other options: `--worker-port`, `--supabase-port`, `--postgrest-port`, `--quiet`. Ctrl+C stops
everything. A port that is taken, a Postgres that does not answer or a failed migration stops
the start with a message saying which.

## What it needs

- Node 20 or newer and `npm install`.
- Postgres 15 or newer. With `DATABASE_URL` set (a superuser on the server to use), that server
  is used. Otherwise the same local cluster as the database tests (`test/db/README.md`).
- PostgREST. The official static binary of the pinned version is downloaded once into
  `scripts/local-stack/.cache/` (git-ignored) and checked against a known sha256. Linux x64
  only; elsewhere install PostgREST and set `POSTGREST_BIN`, or have `postgrest` on the `PATH`.

## What is real

- **The worker code.** `src/worker.ts` is bundled as is and served by Node's HTTP server, with
  the same environment variables a deployment has.
- **Postgres with every migration**, applied in order to a database owned by a non-superuser,
  with the `anon`, `authenticated`, `service_role` and `authenticator` roles Supabase has.
- **PostgREST**, the same program Supabase runs for `/rest/v1`, switching role from the JWT and
  setting `request.jwt.claims`. Row level security, grants and the functions behave as hosted.
- **The keys' shape**: an anon and a service_role JWT signed with a local HS256 secret, like a
  project's legacy keys.

## What is a stand-in

- **Supabase Auth** (`fake-auth.mjs`): email code sign-in with a fixed code, refresh, sign out,
  PKCE exchange, user read and update, and TOTP enrollment and challenge with the same fixed
  code. Tokens have the claims the service and the database read (`sub`, `role`, `email`,
  `aal`, `amr`, `session_id`, `is_anonymous`). GitHub and Google sign-in answer 501.
- **The `auth` schema** (`test/db/supabase-stub.sql`): only the tables and functions the
  migrations touch.
- **The gateway** (`gateway.mjs`): requires the `apikey` header and routes by path, as Supabase's
  does, and nothing else.
- **Cloudflare**: no Workers runtime, no rate limiting binding, no real client address (every
  request is 127.0.0.1). No invite email is sent; the consoles show the link instead.

## Limits

Before relying on anything below, check it on a Supabase test project:

- New-style `sb_publishable_` and `sb_secret_` keys, which the hosted gateway turns into JWTs.
  Here only legacy JWT keys exist.
- Real Supabase Auth behavior: code expiry and rate limits, email templates, OAuth providers,
  account linking, the exact claims of anonymous and SSO sign-ins, token revocation.
- Supabase's own grants, default privileges and extensions in `public`, and its connection
  pooler. A migration that works here can still collide with something a real project has.
- Workers runtime differences from Node (CPU limits, `fetch` behavior, cookies behind a real
  domain over HTTPS).

The JWT secret and keys in `keys.mjs` are public and fixed. They are for this stack only.
