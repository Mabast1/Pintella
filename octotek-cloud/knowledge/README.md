# Organization knowledge service

Stores the files an organization uploads, reads them into passages, and answers searches with
the asking person's own access. Runs on Cloudflare Workers (`octotek-knowledge`); the data lives
in Supabase (migrations `0007_octotek_knowledge.sql`, `0008_octotek_knowledge_groups_imports.sql` and
`0009_octotek_knowledge_housekeeping.sql` in `login/supabase/migrations`) and the original files in an R2 bucket.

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
- Whose file is read next is decided by the database, not by the order of the queue: the
  organization with the fewest files being read, then the one that has waited longest since its
  last turn, and within it the oldest upload. A queue message only says that something is waiting.
- When something we depend on is down (the embedding service, the file store, the database), the
  file waits and is tried again after 1 minute, then 2, 4 and so on up to an hour, for a week. Only
  a run that breaks on the file itself, or dies, uses up one of its five tries.
- What has been in the Trash for 30 days is deleted for good by the scheduled run, with an entry in
  the audit log. Not while the organization is suspended, nor in the week after it is back.
- Search: the question is embedded here, then one database call runs meaning search and keyword
  search over the passages the person may see and fuses the two by rank. Keyword search
  matches any word of the question (file name and headings count more) and ranks passages that
  hold more of the words, close together, first.

- Outside AI apps reach it only through `../mcp`, which is bound to the `Outside` entrypoint
  (`src/outside.ts`). That entrypoint is not reachable over HTTP. See `../mcp/README.md`.

## API

All routes need `Authorization: Bearer <access token>` except `health`. Refusals are
`{ "error": "<code>" }` with the status in `src/errors.ts`. `:org` is an organization id; a
person's own user id names their private library.

| Route                                                                                   | Does                                                                                                                                                                         |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/knowledge/health`                                                              | `{ ok, model, maxFileBytes, features }`. `features` lists what this version adds: `groups`, `imports`, `trash-30-days`.                                                      |
| `GET /orgs/:org/items?parent=<id>&oversight=1`                                          | Folders and files under a folder; no `parent` lists departments. `oversight=1` (owners, admins) shows everything there and is logged.                                        |
| `GET /orgs/:org/shared`                                                                 | Items shared with the caller whose folder they cannot open.                                                                                                                  |
| `GET /orgs/:org/usage`                                                                  | Storage, documents, passages and the plan limits.                                                                                                                            |
| `POST /orgs/:org/folders` `{ parentId, name, open }`                                    | New folder; `parentId: null` makes a department (owners, admins).                                                                                                            |
| `GET /orgs/:org/items/:id`                                                              | One item, with the visible part of its path.                                                                                                                                 |
| `PATCH /orgs/:org/items/:id` `{ name }` or `{ parentId, dryRun }`                       | Rename, or move. A move that changes who can see it needs Manager; `dryRun` shows both audiences and who gains or loses access. See "Move preview".                          |
| `POST /orgs/:org/items/:id/trash`, `/restore`                                           | Trash and restore.                                                                                                                                                           |
| `DELETE /orgs/:org/items/:id`                                                           | Delete for good (Manager).                                                                                                                                                   |
| `GET /orgs/:org/items/:id/access`                                                       | Who is on it, and where each entry comes from (Manager).                                                                                                                     |
| `POST /orgs/:org/items/:id/access` `{ principalType, principalId, level }`              | Add or change an entry. `principalType` is `user`, `group` or `everyone`; `level` is `viewer`, `editor` or `manager`. See "Sharing with groups".                             |
| `POST /orgs/:org/items/:id/access/remove` `{ principalType, principalId }`              | Remove an entry from this item's own list.                                                                                                                                   |
| `POST /orgs/:org/items/:id/access/restrict`, `/access/inherit`                          | Stop inheriting (starts as a copy), or go back to inheriting.                                                                                                                |
| `POST /orgs/:org/uploads` `{ parentId or itemId, name, bytes, mime, sha256, importId }` | Announce a new file (or a new version of `itemId`). Returns `{ item, version, uploadPath }`. `importId` is optional: see "Imports".                                          |
| `PUT /orgs/:org/uploads/:version` (raw bytes)                                           | Send the bytes. Returns `{ version }`; reading starts at once.                                                                                                               |
| `DELETE /orgs/:org/uploads/:version`                                                    | Give up on an upload.                                                                                                                                                        |
| `GET /orgs/:org/items/:id/content`                                                      | The original file, always as a download.                                                                                                                                     |
| `POST /orgs/:org/search` `{ query, limit, via }`                                        | `{ results, keywordsOnly, reranked }`. Each result: `title`, `path`, `heading`, `pageFrom`, `pageTo`, `content`, `itemId`, `chunkIndex`, `score`, `similarity`, `updatedAt`. |
| `POST /orgs/:org/read` `{ itemId, chunkIndex, before, after, via }`                     | The passages around one passage, in order.                                                                                                                                   |
| `POST /orgs/:org/imports/plan`, `POST /orgs/:org/imports`                               | Preview an import of a folder or ZIP file, and start one. See "Imports".                                                                                                     |
| `GET /orgs/:org/imports`, `GET /orgs/:org/imports/:import`                              | The last 20 imports, and one import with its report.                                                                                                                         |
| `POST /orgs/:org/imports/:import/finish` `{ canceled }`                                 | Mark an import done or canceled.                                                                                                                                             |

An item is `{ id, orgId, parentId, kind, name, level, access, open, status, trashedAt, createdAt,
updatedAt, file, currentVersionId }`. `kind` is `department`, `folder` or `file`; `level` is the
caller's own level; `access` is `inherited`, `shared` or `restricted`. `file` (files only) is the
newest version: `{ id, versionNo, bytes, mime, extension, originalName, status, errorCode, pages,
chunkCount, createdAt, readyAt }` with `status` one of `uploading`, `queued`, `processing`,
`ready`, `failed`, `superseded`.

## Move preview

`PATCH /v1/knowledge/orgs/:org/items/:id` with `{ "parentId": "<folder id>", "dryRun": true }`
moves nothing and answers `{ accessChanges, before, after, gains, losses }`. `before` and `after`
are the access entries the item has now and would have. `gains` are the entries of `after` that
`before` does not name, `losses` the entries of `before` that `after` does not name, each once.
Groups and `everyone` are compared as entries. A person is left out of `losses` when a group or
`everyone` in `after` still covers them, and out of `gains` when one in `before` already did
(`everyone` never covers a guest). Both are empty when only levels change.

## Sharing with groups

Groups are made and filled through the login service (`/v1/orgs/:org/groups`, see
`login/docs/organizations-design.md`). Here they are a third kind of principal.

`POST /v1/knowledge/orgs/:org/items/:id/access`

```json
{ "principalType": "group", "principalId": "<group id>", "level": "viewer" }
```

`POST /v1/knowledge/orgs/:org/items/:id/access/remove`

```json
{ "principalType": "group", "principalId": "<group id>" }
```

- `principalType` is `user`, `group` or `everyone`. Left out, it is `user`. Any other value is
  `invalid_request`. `principalId` is a user id or a group id; it is ignored for `everyone`.
- Both answer 200 with what `GET .../access` answers:
  `{ "itemId", "access": "inherited" | "shared" | "restricted", "entries": [...] }`.
- Removing the last entry of an item's own list while it still inherits (`shared`) puts the item
  back on plain inheritance: the answer says `inherited`. The same happens when a deleted group
  was the last entry. A `restricted` item keeps its own list.
- An entry is `{ principalType, principalId, email, name, memberCount, level, inherited,
  fromItemId, fromItemName }`. `email` is set for a person only. `name` and `memberCount` (active
  members) are set for a group only, and `null` on the others. `principalId` is `null` for
  `everyone`.
- A group's members get its level on their next request. Taking someone out of the group, or
  deleting the group, ends that access on their next request. A group never counts as the Manager
  an item must keep (`last_manager`).
- Refusals: `group_not_found` 404 (unknown group, or one of another organization),
  `member_not_found` 404 (person), `grant_not_found` 404 (removing an entry that is not on this
  item's own list), `personal_org` 409, `forbidden` 403 (not a Manager), `item_not_found` 404,
  `last_manager` 409, `invalid_request` 400.

## Imports

An import brings a folder or a ZIP file into a knowledge folder, keeping its folder tree. The app
reads the tree (or unpacks the ZIP) itself; this service never receives a ZIP. The steps:

1. `POST .../imports/plan` to show what would happen. Nothing is written.
2. `POST .../imports` to start: the missing folders are created and every file gets a row.
3. For every file with `action: "upload"`, the normal upload (`POST .../uploads` then `PUT`) with
   `importId`, and `parentId` and `name` exactly as the start answered them (or `itemId` when
   the start gave one: the file replaces one that failed before).
4. `GET .../imports/:import` to follow progress while files are read.
5. `POST .../imports/:import/finish` when every upload was sent or given up.

### Plan and start

`POST /v1/knowledge/orgs/:org/imports/plan` (200) and `POST /v1/knowledge/orgs/:org/imports`
(201) take the same body, up to 4 MB:

```json
{
  "targetId": "<folder or department id>",
  "sourceKind": "folder",
  "sourceName": "Policies 2026",
  "entries": [
    { "path": "Policies/Travel/visa.md", "bytes": 1832 },
    { "path": "Policies/.DS_Store", "bytes": 6148 }
  ]
}
```

- `targetId`: the folder to import into. The caller needs Editor on it.
- `sourceKind`: `folder` or `zip`. `sourceName`: what the person picked, 1 to 200 characters
  after trimming, shown in the report.
- `entries`: 1 to 2,000 files, in the order they should be judged. Folders are not listed: they
  follow from the paths. `path` is relative to the picked folder or the ZIP root, with `/` (or
  `\`) between parts, at least 1 character. `bytes` is the file size, a whole number from 0.
  Other fields of an entry are dropped.
- `localSkips` (start only, optional): files the app left out itself, saved with the import so
  the report is whole: `[{ "path": "../up.txt", "reason": "unsafe_path" }]`, at most 2,000.
  `reason` is one of `unsafe_path`, `link`, `name_invalid`, `unreadable`, `too_many_files`;
  anything else is `invalid_request`. `path` needs 1 character and is cut to 1,000. Each becomes
  a skipped row at the end of the report and counts in `filesSkipped`. The plan ignores the field.
- More than 2,000 entries (or local skips) is `too_many_entries` (400): split the files over
  several imports. A body over 4 MB, a missing field or a wrong type is `invalid_request` (400). A path over 1,000
  characters does not fail the call: that file comes back with `reason: "name_invalid"`.

The plan answers:

```json
{
  "foldersToCreate": ["Policies", "Policies/Travel"],
  "files": [
    { "path": "Policies/Travel/visa.md", "action": "upload" },
    { "path": "Policies/.DS_Store", "action": "skip", "reason": "ignored" }
  ],
  "totals": {
    "foldersToCreate": 2,
    "filesToUpload": 1,
    "filesToReplace": 0,
    "filesSkipped": 1,
    "bytesToUpload": 1832
  },
  "audience": [],
  "widerThanStarter": false
}
```

`files` has one row per entry, in order. `action` is `upload` or `skip`; `reason` is present
only on a skip. `replaces: true` is present on an upload that replaces a file already there
whose newest version failed to be read (or is the caller's own upload that never finished): it
becomes a new version of that file, so importing again retries what went wrong. `filesToReplace`
counts those; they are part of `filesToUpload` and do not count toward the document limit. `audience` is who will be able to see the imported files: the access entries of
the target folder (see "Sharing with groups"), or `null` for a guest. `widerThanStarter` is
always `false` for now.

Why a file is skipped (`reason`): `ignored` (hidden and system files: a part that starts with
`.` or `~$`, `__MACOSX`, `Thumbs.db`, `desktop.ini`, a path that ends in a slash),
`name_invalid` (a part that cannot be a name, `..`, a path over 1,000 characters),
`unsupported_type`, `empty_file` (0 bytes), `too_large` (over 25 MB), `too_deep` (more than 10
levels), `duplicate` (the same path twice, or a file of that name is already in the folder and is not
one to replace),
`name_taken` (a file where a folder is needed), `forbidden` (an existing folder on the path the
caller cannot edit), `document_limit`, `storage_limit`, `limit_reached` (more than 1,000 new
folders).

The start answers:

```json
{
  "importId": "<import id>",
  "folders": { "Policies": "<folder id>", "Policies/Travel": "<folder id>" },
  "files": [
    {
      "path": "Policies/Travel/visa.md",
      "parentId": "<folder id>",
      "name": "visa.md",
      "itemId": null,
      "action": "upload",
      "reason": null
    },
    {
      "path": "Policies/.DS_Store",
      "parentId": null,
      "name": null,
      "itemId": null,
      "action": "skip",
      "reason": "ignored"
    }
  ],
  "totals": {
    "foldersCreated": 2,
    "filesPlanned": 1,
    "filesWaiting": 1,
    "filesProcessing": 0,
    "filesDone": 0,
    "filesFailed": 0,
    "filesSkipped": 1,
    "bytesPlanned": 1832
  }
}
```

`folders` holds only the folders this import created, by relative path. `files` has one row per
entry, in order (local skips are not repeated here); `parentId` and `name` are where and under
which (cleaned) name to upload it. `itemId` is set when the upload replaces that file: announce
it with `itemId` instead of `parentId`. `filesSkipped` includes the local skips.
New folders inherit access from the folder above. A person can start 30 imports an hour in one
organization (`rate_limited`, 429).

Refusals of both: `forbidden` 403 (no Editor on the target), `item_not_found` 404, `not_a_folder`
400 (the target is a file), `too_many_entries` 400, `invalid_request` 400, `name_taken` 409
(start only: a folder of the same name appeared since the plan; plan again), `rate_limited` 429
(start only), `org_not_found` 404, `org_suspended` 403, `not_signed_in` 401.

### Uploading the files

`POST /v1/knowledge/orgs/:org/uploads` with
`{ "importId", "parentId", "name", "bytes", "mime", "sha256" }`, then `PUT` the bytes to
`uploadPath` as for any upload. With `importId`:

- `parentId` and `name` must be those of a file the import planned (`action: "upload"`) that has
  not been uploaded yet, the caller must be the person who started the import, and the import
  must still be running. Otherwise: `import_not_found` (404).
- For a file the start answered with an `itemId`, send `itemId` (with `name`) instead of
  `parentId`: the upload becomes the next version of that file. An `itemId` the import did not
  plan to replace is `import_not_found`.
- Every other check of an upload still applies (`duplicate_file`, `storage_limit`,
  `document_limit`, `file_too_large`, `unsupported_type`, `name_taken`, ...). A file refused here
  stays planned; the app may leave it, and it is reported as `not_uploaded` at the finish.
- The import counts the file as done when it has been read, or as failed with the version's
  `errorCode`. `DELETE .../uploads/:version` counts it as failed with `not_uploaded`.

### Progress, report, list

`GET /v1/knowledge/orgs/:org/imports/:import` (200):

```json
{
  "id": "<import id>",
  "orgId": "<organization id>",
  "targetItemId": "<folder id, or null once that folder is deleted>",
  "sourceKind": "folder",
  "sourceName": "Policies 2026",
  "status": "running",
  "totals": {
    "foldersCreated": 2,
    "filesPlanned": 3,
    "filesWaiting": 1,
    "filesProcessing": 0,
    "filesDone": 2,
    "filesFailed": 0,
    "filesSkipped": 2,
    "bytesPlanned": 5210
  },
  "createdBy": "<user id>",
  "createdByEmail": "ava@acme.test",
  "createdAt": "2026-12-24T07:00:00Z",
  "updatedAt": "2026-12-24T07:00:09Z",
  "finishedAt": null,
  "report": [
    {
      "path": "setup.exe",
      "outcome": "skipped",
      "reason": "unsupported_type",
      "bytes": 900,
      "itemId": null
    }
  ]
}
```

- `status`: `running`, `done` or `canceled`.
- `totals`: `filesPlanned` is fixed at the start. `filesWaiting` are planned and not yet
  announced, `filesProcessing` are uploaded and being read, `filesDone` are searchable,
  `filesFailed` could not be read or were given up. `filesSkipped` are the skips of the start
  (local skips included) plus, after the finish, the files never uploaded. The work is over when `filesWaiting` and
  `filesProcessing` are both 0.
- `report`: every entry that failed or was skipped, in the order of the entries. `outcome` is
  `failed` or `skipped`. `reason` is a skip reason from above, a local skip reason,
  `not_uploaded`, `canceled` (never uploaded because the import was canceled), or the reason a
  file could not be read (see "Files it reads"). `itemId` is set for a failed file that exists.
- An import is visible to the person who started it, and to owners and admins of the
  organization. Anyone else gets `import_not_found` (404).

`GET /v1/knowledge/orgs/:org/imports` (200): `{ "imports": [...] }`, newest first, at most 20,
each as above without `report`. The caller's own imports; owners and admins get the
organization's.

### Finish

`POST /v1/knowledge/orgs/:org/imports/:import/finish` with `{}` or `{ "canceled": true }` (200)
answers the import as in the list (no `report`), with `status` `done` or `canceled` and
`finishedAt` set. Files never uploaded are reported as skipped: with `canceled` when the import
was canceled, with `not_uploaded` otherwise. Files already
uploaded stay and keep being read: canceling removes nothing. Calling it again changes nothing
and answers the same. A `canceled` that is not true or false is `invalid_request`. An import left
running for a day is closed by the sweep, and removed 90 days after it finished.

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
npm ci && npm test                 # readers, splitting and the request checks, no services needed
cd ../login && npm run test:db     # access rules and isolation, needs Postgres with pgvector 0.8+
cd ../login && npm run test:stack  # the whole flow over HTTP against a local Postgres and PostgREST
cd ../login && npm run local -- --reset --seed   # try it by hand at http://localhost:8788
```

## Go live

1. Run migrations `0007_octotek_knowledge.sql` (it enables `vector`),
   `0008_octotek_knowledge_groups_imports.sql` and `0009_octotek_knowledge_housekeeping.sql` in
   the Supabase SQL editor, all as the same role. 0009 goes before the worker that needs it; the
   worker before it keeps working on the new database.
2. `npx wrangler r2 bucket create octotek-knowledge`
3. `npx wrangler queues create octotek-knowledge-ingest` (queues need the Workers Paid plan).
4. Set the secrets: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`.
5. `npx wrangler deploy` here, then deploy the login service (its binding needs this worker to
   exist first).

## Search quality check

On 42 real documents and 54 questions (24 Dec 2026), right file first / right passage first /
right passage in the top 5: keywords only 38 / 24 / 45, voyage-context-4 48 / 39 / 52, with
rerank-3 on top 53 / 51 / 53. The documents and questions are private and not in this repository.
