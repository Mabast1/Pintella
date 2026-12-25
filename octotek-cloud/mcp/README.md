# Outside AI apps (MCP)

Lets people connect Claude, ChatGPT or an app on their computer to read their organization's
Knowledge. Pintella™ itself does not use it: colleagues read Knowledge directly. It is **off for
every organization** until OctoTEK staff switch it on, which owners and admins can ask for.

## How it fits together

- **Two switches.** Staff switch it on per organization in the admin portal. Owners and admins can
  then switch it off, keep departments out, allow apps on a computer, and end any connection
  under AI access in the organization console. Switching off ends every connection for good.
- **One address per organization:** `/o/<organization>/mcp`. A ticket for one is refused at every
  other. An address never says whether the organization exists.
- **This service holds no database key.** It is public, so all it can do is ask the knowledge
  service six questions through a service binding (`Outside` in `knowledge/src/outside.ts`). The
  rules are in migration `0011_octotek_knowledge_outside_access.sql`, which runs every read as the
  person who connected.
- **Signing in** happens in the portal (`/connect/<id>`), with the same account as the app. The
  portal gives the browser a one-time code; it works only in the browser that started, and once.
- **Apps are judged by their return address,** never by the name they give (`src/apps.ts`).
- **The connection is checked on every request** and at every ticket renewal, so switching off,
  disconnecting or leaving the organization counts on the next request.
- **Two read-only tools:** `search` and `fetch`, the names ChatGPT expects. Long files come in parts.
- **Limits per person:** 60 requests a minute, 1,000 searches and 500 different files opened a day.
  A connection ends after 30 days without use and after 90 days at the latest.

`OUTSIDE_ACCESS=off` in `wrangler.jsonc` stops it for everyone at once.

## Run and test

```sh
npm install
npm run typecheck
npm test
# The real login, knowledge and MCP services with a real database, driven by the official MCP
# client. Needs `npm install` in ../login and ../knowledge, and Postgres with pgvector 0.8+.
npm run test:stack
```

## Go live

Nothing about outside apps shows in the portal until step 5.

1. Run migration `0011_octotek_knowledge_outside_access.sql` as the role that ran 0007.
2. Deploy `../knowledge`.
3. Run `npx wrangler deploy` here. It creates the store for tickets (`OAUTH_KV`).
4. Add this worker's own domain in Cloudflare (Settings > Domains & Routes).
5. In the login service, set `OCTOTEK_MCP_URL` to that address and deploy it.
6. Switch it on for a test organization, and connect a real Claude and a real ChatGPT account
   before any customer gets it.

To go back: set `OUTSIDE_ACCESS` to `off`, or take `OCTOTEK_MCP_URL` away to hide the screens.
