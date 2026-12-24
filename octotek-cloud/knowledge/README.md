# Organization knowledge service

Stores the files an organization uploads, reads them into passages, and answers searches with
the asking person's own access. Runs on Cloudflare Workers (`octotek-knowledge`); the data lives
in Supabase (migration `login/supabase/migrations/0007_octotek_knowledge.sql`) and the original
files in an R2 bucket.

## How it fits together

- The app calls `https://portal.octotek.io/v1/knowledge/...` with the person's sign-in token. The
  login service forwards those calls here through a service binding; this worker has no public
  address of its own.
- Every call is answered by a database function that runs as that person and checks their access.
  This worker holds no access rules. A token used straight against the Data API sees exactly the
  same, because row level security applies the same lists.
- Each folder or file points at one access list. A list links to the one above it; a restricted
  list has no link. Every passage carries its file's list, so a change of access applies on the
  very next search and nothing is embedded again.
- Owners and admins get no silent read access. They can manage any folder, and each such action
  is written to the audit log.
- Uploads: the app announces a file (name, size, SHA-256), the limits are checked, then it sends
  the bytes. The bytes must match what was announced. A queue then reads the file: parse, split,
  embed, store, and swap in as the current version in one step.
- Search: the question is embedded here, then one database call runs meaning search and keyword
  search over the passages the person may see and fuses the two by rank. Keyword search
  matches any word of the question (file name and headings count more) and ranks passages that
  hold more of the words, close together, first.

## API

All routes need `Authorization: Bearer <access token>` except `health`. Refusals are
`{ "error": "<code>" }` with the status in `src/errors.ts`. `:org` is an organization id; a
person's own user id names their private library.

| Route                                                                         | Does                                                                                                                                                                         |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/knowledge/health`                                                    | `{ ok, model, maxFileBytes }`                                                                                                                                                |
| `GET /orgs/:org/items?parent=<id>&trashed=1&oversight=1`                      | Folders and files under a folder; no `parent` lists departments. `oversight=1` (owners, admins) shows everything there and is logged.                                        |
| `GET /orgs/:org/shared`                                                       | Items shared with the caller whose folder they cannot open.                                                                                                                  |
| `GET /orgs/:org/usage`                                                        | Storage, documents, passages and the plan limits.                                                                                                                            |
| `POST /orgs/:org/folders` `{ parentId, name, open }`                          | New folder; `parentId: null` makes a department (owners, admins).                                                                                                            |
| `GET /orgs/:org/items/:id`                                                    | One item, with the visible part of its path.                                                                                                                                 |
| `PATCH /orgs/:org/items/:id` `{ name }` or `{ parentId, dryRun }`             | Rename, or move. A move that changes who can see it needs Manager; `dryRun` shows both audiences.                                                                            |
| `POST /orgs/:org/items/:id/trash`, `/restore`                                 | Trash and restore.                                                                                                                                                           |
| `DELETE /orgs/:org/items/:id`                                                 | Delete for good (Manager).                                                                                                                                                   |
| `GET /orgs/:org/items/:id/access`                                             | Who is on it, and where each entry comes from (Manager).                                                                                                                     |
| `POST /orgs/:org/items/:id/access` `{ principalType, principalId, level }`    | Add or change an entry. `principalType` is `user` or `everyone`; `level` is `viewer`, `editor` or `manager`.                                                                 |
| `POST /orgs/:org/items/:id/access/remove` `{ principalType, principalId }`    | Remove an entry from this item's own list.                                                                                                                                   |
| `POST /orgs/:org/items/:id/access/restrict`, `/access/inherit`                | Stop inheriting (starts as a copy), or go back to inheriting.                                                                                                                |
| `POST /orgs/:org/uploads` `{ parentId or itemId, name, bytes, mime, sha256 }` | Announce a new file (or a new version of `itemId`). Returns `{ item, version, uploadPath }`.                                                                                 |
| `PUT /orgs/:org/uploads/:version` (raw bytes)                                 | Send the bytes. Returns `{ version }`; reading starts at once.                                                                                                               |
| `DELETE /orgs/:org/uploads/:version`                                          | Give up on an upload.                                                                                                                                                        |
| `GET /orgs/:org/items/:id/content`                                            | The original file, always as a download.                                                                                                                                     |
| `POST /orgs/:org/search` `{ query, limit, via }`                              | `{ results, keywordsOnly, reranked }`. Each result: `title`, `path`, `heading`, `pageFrom`, `pageTo`, `content`, `itemId`, `chunkIndex`, `score`, `similarity`, `updatedAt`. |
| `POST /orgs/:org/read` `{ itemId, chunkIndex, before, after, via }`           | The passages around one passage, in order.                                                                                                                                   |

An item is `{ id, orgId, parentId, kind, name, level, access, open, status, trashedAt, createdAt,
updatedAt, file, currentVersionId }`. `kind` is `department`, `folder` or `file`; `level` is the
caller's own level; `access` is `inherited`, `shared` or `restricted`. `file` (files only) is the
newest version: `{ id, versionNo, bytes, mime, extension, originalName, status, errorCode, pages,
chunkCount, createdAt, readyAt }` with `status` one of `uploading`, `queued`, `processing`,
`ready`, `failed`, `superseded`.

## Files it reads

PDF (page by page, so answers cite pages), Word, PowerPoint (slide by slide, with notes), Excel,
CSV, HTML, Markdown and plain text, up to 25 MB each. Scanned PDFs have no text and fail with
`no_text`. Why a file failed is kept on the version as `errorCode`: `unreadable_file`, `no_text`,
`encrypted_file`, `too_large_unpacked`, `file_missing`, `embedding_failed`, `too_many_attempts`.

## Embedding models

`KNOWLEDGE_EMBEDDER` picks one. All give 1024 numbers.

- `voyage` (default once `VOYAGE_API_KEY` is set): voyage-context-4. The key is a model API key
  from MongoDB Atlas (Organization, AI Model APIs, Model API Keys), served at `ai.mongodb.com`.
  Before any real document is sent, "Help Improve Voyage AI Models" must be off in Atlas
  Organization Settings. Search then runs a second pass: the best 30 passages are re-sorted by
  Voyage rerank-3 (about a quarter of a second). `KNOWLEDGE_RERANK=off` skips it; if the second
  pass fails, the first ranking is returned and the answer says `reranked: false`.
- `workers-ai` (default without a Voyage key): bge-m3 on Cloudflare Workers AI. Nothing leaves
  Cloudflare.
- `local-hash`: no model, words hashed into a vector. Tests and the local stack only.

Passages remember which model embedded them, and a search by meaning only compares passages of
the current model. After switching models, older files are found by keywords until they are
read again.

## Run and test

```sh
npm ci && npm test                 # readers and splitting, no services needed
cd ../login && npm run test:db     # access rules and isolation, needs Postgres with pgvector 0.8+
cd ../login && npm run test:stack  # the whole flow over HTTP against a local Postgres and PostgREST
cd ../login && npm run local -- --reset --seed   # try it by hand at http://localhost:8788
```

## Go live

1. Run migration `0007_octotek_knowledge.sql` in the Supabase SQL editor (it enables `vector`).
2. `npx wrangler r2 bucket create octotek-knowledge`
3. `npx wrangler queues create octotek-knowledge-ingest` and `octotek-knowledge-ingest-dlq`
   (queues need the Workers Paid plan).
4. Set the secrets: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`.
5. `npx wrangler deploy` here, then deploy the login service (its binding needs this worker to
   exist first).

## Search quality check

On 42 real documents and 54 questions (24 Dec 2026), right file first / right passage first /
right passage in the top 5: keywords only 38 / 24 / 45, voyage-context-4 48 / 39 / 52, with
rerank-3 on top 53 / 51 / 53. The documents and questions are private and not in this repository.
