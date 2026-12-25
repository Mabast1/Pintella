# OctoTEK login service

Sign-in and settings sync for the OctoTEK desktop app. It speaks the same
`/v1/desktop/auth/*` contract the app already uses (inherited from upstream
Orca Cloud), backed by [Supabase Auth](https://supabase.com/docs/guides/auth),
and adds `/v1/octotek/settings` for settings sync. It runs as one
Cloudflare Worker (`src/worker.ts`). Supabase Edge Functions were ruled out
because they only serve HTML pages, like the sign-in page, on a paid custom
domain.

## What it does

| Endpoint                                    | Purpose                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| `GET /v1/desktop/auth/authorize`            | Sign-in page: email code, plus GitHub/Google if enabled                  |
| `POST /v1/desktop/auth/session`             | Swaps the one-time code (with PKCE) for tokens, profile and capabilities |
| `POST /v1/desktop/auth/refresh`             | Renews tokens (Supabase refresh token rotation)                          |
| `POST /v1/desktop/auth/capabilities`        | Profile, personal workspace and feature flags                            |
| `POST /v1/desktop/auth/profile`, `/org`     | Rename yourself; one personal workspace per person                       |
| `POST /v1/desktop/auth/logout`              | Revokes the session                                                      |
| `POST /v1/desktop/auth/relay-token`         | Phone relay token (ES256, checked against `/.well-known/jwks.json`)      |
| `POST /v1/desktop/auth/connector-token`     | Connector token and wake token for `octotek-cloud/connector` (same key)  |
| `GET`/`PUT /v1/octotek/settings`            | Synced settings, newest change wins per setting                          |
| `GET /v1/octotek/colleagues`                | The account's colleagues (bots), without their data                      |
| `GET`/`PUT /v1/octotek/colleagues/<syncId>` | One colleague; newest change wins, deletes are kept                      |

The app's access token is the Supabase access token, so settings reads and
writes run as that user under row level security.

## Set up

### 1. Supabase (the accounts and the database)

1. Open your project at [supabase.com/dashboard](https://supabase.com/dashboard).
2. **SQL Editor > New query**: paste all of `supabase/migrations/0001_octotek_login.sql`
   and click **Run**. It should say "Success. No rows returned". Do the same, in order,
   for `0002_octotek_artifacts.sql` and `0003_octotek_colleagues.sql` (colleague sync).
3. Nothing to change in the email templates: Supabase's default email sends a
   sign-in link, and the person clicks it on the same computer. Templates can
   only be edited once custom SMTP is set up (step 5); then you can add
   `{{ .Token }}` to **Magic link or OTP** and **Confirm signup** so the email
   also shows a code that can be typed in.
4. **Settings > API Keys**: you will need the **publishable** key
   (`sb_publishable_...`) and a **secret** key (`sb_secret_...`, click to reveal).
   Also copy the **Project URL** (`https://<ref>.supabase.co`, under **Connect**).
   Keep the secret key private: never paste it in chat or commit it.
5. Optional, for real users: **Authentication > Emails > SMTP Settings**, add your
   own sender. Supabase's built-in sender only allows a few emails an hour.

### 2. Cloudflare Workers (runs this service, free)

1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com) (free, no card).
2. **Workers & Pages > Create > Import a repository**, connect GitHub and pick
   this repository. Set **Root directory** to `octotek-cloud/login` and keep the
   deploy command `npx wrangler deploy`. Deploy. `wrangler.toml` keeps the
   `workers.dev` address off, so add your own address first: in the worker's
   **Settings > Domains & Routes**, add a custom domain. That is the address in
   the steps below.
3. Open the worker's **Settings > Variables and Secrets** and add:

   | Name                       | Type   | Value                                                     |
   | -------------------------- | ------ | --------------------------------------------------------- |
   | `SUPABASE_URL`             | Text   | The Project URL                                           |
   | `SUPABASE_PUBLISHABLE_KEY` | Text   | The publishable key                                       |
   | `SUPABASE_SECRET_KEY`      | Secret | The secret key                                            |
   | `OCTOTEK_CODE_SECRET`      | Secret | A long random string, e.g. from `openssl rand -base64 48` |
   | `OCTOTEK_OAUTH_PROVIDERS`  | Text   | Optional: `github`, `google` or `github,google`           |

   Then deploy again so they take effect. `OCTOTEK_MCP_URL` (text, optional) is the address of the
   service for outside AI apps; until it is set, nothing about them shows (see `../mcp/README.md`).

4. Check `https://<address>/v1/health` shows `{"ok":true}`. If a setting is
   missing it shows which one, for example `missing_env_SUPABASE_URL`.
5. Back in Supabase, **Authentication > URL Configuration**: set **Site URL** to
   the address and add `https://<address>/v1/desktop/auth/oauth-callback**` to
   **Redirect URLs**. The email link (and GitHub/Google) only comes back here if
   it is listed.
6. OctoTEK uses `portal.octotek.io` (`share.octotek.io` serves share links).
   Set `OCTOTEK_PUBLIC_URL` to the address and point the relay (`RELAY_AUTH_ISSUER`,
   `RELAY_JWKS_URL`) and connector (`LOGIN_ISSUER`, `LOGIN_JWKS_URL`) at it: their
   tokens carry this address as issuer.

Prefer the command line? From this folder: `npm install`, `npx wrangler login`,
`npx wrangler deploy`, then `npx wrangler secret put <NAME>` for each row above.

### 3. Optional: GitHub and Google buttons

In Supabase, **Authentication > Sign In / Providers**, turn on GitHub and/or
Google with an OAuth app from each (Supabase shows the callback address to give
them). Then set `OCTOTEK_OAUTH_PROVIDERS`.

### 4. Point the app at it

Set `OCTOTEK_LOGIN_URL` in `src/shared/branding/cloud-sign-in.ts` to the
address and build a release. That one change turns on Sign in and settings sync.

Free plans cover personal use (Cloudflare: 100,000 requests a day). Supabase
pauses free projects after about a week without traffic; settings checks from a
running app keep it awake, or move to Pro to rule it out.

### 5. Super admin portal (`/` and `/login`)

A web page for OctoTEK staff that lists every account: sign-up and sign-in dates, sign-in methods,
computers (name, OS, app version, first and last seen), phone relay and GitHub connector use,
settings sync (counts and dates only), synced colleagues (names and roles only), share links and
two-step status. It never shows chats, setting values, colleague personality files, share page
contents or tokens. Every user page opened is written to an audit log.

1. Run `supabase/migrations/0004_octotek_admin.sql` in the Supabase SQL editor (after 0001 and 0002;
   0003 is optional, colleagues show once it is in). Then run `0005_octotek_admin_colleague_role.sql`
   so the Role column shows the badge the app shows.
2. Put yourself on the staff list (sign in to the app once first):
   `insert into public.octotek_staff (user_id, email) select id, email from auth.users where email = 'you@octotek.io';`
3. Deploy this worker, then open `https://<address>/` (it sends you to `/login`). Sign in with an email code, then set up
   an authenticator app (required for every staff member; Supabase TOTP, free and on by default).

Admin sessions last at most 12 hours. The emailed sign-in link comes back through
`/v1/desktop/auth/oauth-callback?admin=1`, which the existing Supabase redirect URL already allows.
Computers show up once they run an app version that sends `x-octotek-client` on sign-in refresh.

## Develop

```sh
npm install
npm test
npm run typecheck
```

`npm run test:db` runs the database tests against a local Postgres (see `test/db/README.md`).

### The whole thing on your machine

```sh
npm run local -- --reset --seed
```

starts this service on http://localhost:8788 against a local Postgres and a real PostgREST, with
a stand-in for Supabase Auth: any email signs in with the code `123456`, and `staff@octotek.io`
is the staff member. It prints every address and the join links of two demo organizations. Leave
out `--reset` to keep the data from last time. `npm run test:stack` runs the end-to-end test on
the same stack. What is real and what is not: `scripts/local-stack/README.md`.

`npm run dev` serves it locally (put settings in a `.dev.vars` file). To try the
app against a local or preview deployment without changing the
constant, run an unpackaged build with `ORCA_CLOUD_API_URL=<address>` and
`ORCA_CLOUD_CLIENT_ID=octotek-desktop` after setting `OCTOTEK_LOGIN_URL` to the
same address.
