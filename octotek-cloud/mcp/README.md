# Outside AI apps (MCP)

Lets people connect Claude, ChatGPT or an app on their computer to read their organization's
Knowledge. Pintella™ itself does not use it: colleagues read Knowledge directly. It is **off for
every organization** until OctoTEK staff allow it, which owners and admins can ask for, and an
owner or admin then switches it on.

## How it fits together

- **Two switches.** Staff allow it per organization in the admin portal. That alone opens nothing:
  an owner or admin chooses which departments stay out and switches it on, under AI access in the
  organization console. Either side can switch it off, which ends every connection for good.
- **A disconnect lasts.** When an owner or admin disconnects someone, all of that person's apps stop
  and they cannot connect one again until an owner or admin allows it. Your own disconnect blocks
  nothing, and an admin cannot shut out an owner.
- **One address per organization:** `/o/<organization>/mcp`. A ticket for one is refused at every
  other. An address never says whether the organization exists or has this on: signing in starts the
  same way for every well-formed address, and nothing is stored when it leads nowhere. Only the
  portal, after a sign-in, says that the request is not valid.
- **This service holds no database key.** It is public, so all it can do is ask the knowledge
  service six questions through a service binding (`Outside` in `knowledge/src/outside.ts`). The
  rules are in migration `0011_octotek_knowledge_outside_access.sql`, which runs every read as the
  person who connected.
- **Signing in** happens in the portal (`/connect/<id>`), with the same account as the app. The
  portal gives the browser a one-time code; it works only in the browser that started, and once.
- **Apps are judged by their return address,** never by the name they give (`src/apps.ts`). That
  comes first, so this service never sends anyone to an address that is not approved. An app that
  registers with even one such address is refused.
- **The connection is checked on every request** and at every ticket renewal, so switching off,
  disconnecting or leaving the organization counts on the next request.
- **A suspended organization keeps its connections.** Its tools say that it is suspended, and
  renewals fail for now (503), as they do when the knowledge service is down. Only the answer
  `connection_ended` ends a sign-in for good.
- **Two read-only tools:** `search` and `fetch`, the names ChatGPT expects. Long files come in parts.
- **Limits per person:** 60 requests a minute, 1,000 searches and 500 different files opened a day.
  A connection ends after 30 days without use and after 90 days at the latest.
- **Limits before that** (`src/limits.ts`): 600 requests a minute per address, where an IPv6 /64
  counts as one. Everyone who uses Claude or ChatGPT shares the vendor's addresses, so requests and
  renewals with a real ticket count for that connection instead. Registering an app and starting a
  sign-in: 20 a minute per address. A registration may be 8 KB with 10 return addresses, and a
  ticket request 16 KB. A registration nobody signs in with is gone after 7 days; in use it is kept
  for 90 days from its last extension, longer than any connection can stay unused.

`OUTSIDE_ACCESS=off` in `wrangler.jsonc` stops it for everyone at once.

## Run and test

```sh
npm install
npm run typecheck
npm test
# The real login, knowledge and MCP services with a real database, driven by the official MCP
# client. Needs `npm install` in ../login and ../knowledge, and Postgres with pgvector 0.8+.
# Anywhere but Linux x64 also PostgREST: see ../login/scripts/local-stack/README.md.
npm run test:stack
```

## Go live

Nothing about outside apps shows in the portal until step 5.

1. Run migration `0011_octotek_knowledge_outside_access.sql` as the role that ran 0007.
2. Deploy `../knowledge`.
3. Run `npx wrangler deploy` here. It creates the store for tickets (`OAUTH_KV`).
4. Add this worker's own domain in Cloudflare (Settings > Domains & Routes).
5. In the login service, set `OCTOTEK_MCP_URL` to that address and deploy it.
6. Allow it for a test organization, switch it on there, and connect a real Claude and a real ChatGPT account
   before any customer gets it.

To go back: set `OUTSIDE_ACCESS` to `off` here and deploy, which stops every app. Only then take
`OCTOTEK_MCP_URL` away from the login service if the screens should go too. On its own that stops
nothing: connected apps would keep reading while nobody could disconnect them.
