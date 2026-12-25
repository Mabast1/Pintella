# Knowledge over MCP, proof

A separate test service for stage 4 of the organization knowledge base (PINTELLA-12). It answers one question: can real Claude and ChatGPT accounts read an organization's Knowledge safely through one address per organization? **It is not part of the product.** All organizations, people and files are made up, and nothing here is connected to the live database, sign-in or knowledge service. Delete it when the real service exists.

## What it shows

- One address per organization: `/o/acme/mcp` and `/o/birch/mcp`. A ticket for one is refused at the other.
- Sign-in with OAuth (`@cloudflare/workers-oauth-provider`). Apps may identify themselves with a web address or register themselves. Approval depends on the return address, never on the name an app gives (`src/apps.ts`).
- Two read-only tools, `search` and `fetch`, for old and new MCP versions.
- Every request and ticket renewal checks the connection record, so a disconnect counts on the next request.
- Folders an owner keeps out of outside apps, limits per connection, and source links that need a sign-in.
- `/o/<organization>/connections` (sign in as Ava for Acme, Omar for Birch): connections, rules, and what each app sent.

## What it does not show

The real Pintella sign-in (a test passcode stands in for it), the real search (this one matches words), documents with real access lists, and behavior under load.

## Run and test

```sh
npm install
npm run typecheck
npm test        # builds the worker and drives it with the official MCP client
npm run dev     # needs .dev.vars with TEST_PASSCODE (20+ characters) and SESSION_SECRET (32+)
```

## Put it online

`npx wrangler deploy` creates the key-value store and the worker `pintella-mcp-proof`. Then set both secrets with `npx wrangler secret put`. Until they are set the service answers 503. To remove everything: `npx wrangler delete`, then delete the key-value store.
