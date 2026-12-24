# Organizations, plans and seats (phase 1)

Phase 1 of the organization knowledge base (PINTELLA-11). It gives every organization its own private
organization with seats and roles, keeps each person's Personal space apart, and gives OctoTEK
staff a console to create organizations and set seats. Folders, documents, search and importers are
phase 2 (PINTELLA-12) and build on the tenant key defined here.

Product plan: https://claude.ai/artifact/25Fxf5janpjJY47XS8at24

## Decisions this is built on (Mabast, 2026-12-09 and 2026-12-23)

- Plans work like Claude's: an Individual plan for one person, a Team plan tied to one
  organization with as many members as it has seats.
- No organization can see another organization's space. No individual can see another's.
- Seat counts are set by OctoTEK staff in the staff console. Invoicing is manual for now.
- One login can hold a Personal space and an organization seat, fully apart. When someone leaves,
  the organization keeps its data and the person loses access at once.
- OctoTEK staff access to an organization is off by default. An organization owner or admin turns it on for
  a limited time. Everything staff do is in the organization's audit log.
- Invite only. Owners and admins invite; members do not.
- Sign-in is the existing email code, Google and GitHub. Single sign-on comes when a client asks.

## Approaches considered

1. **Pooled tables with a tenant key and database-enforced rules (chosen).** One database, every
   organization row carries `org_id`, Postgres row level security decides what each person sees, and
   all changes go through database functions that check the caller's role. This is what
   Supabase, Microsoft and AWS recommend to start with, costs nothing extra per organization, and a
   large customer can later be moved to a dedicated database because every row already carries
   its tenant key.
2. **A schema or database per organization.** Strongest physical separation, but every migration runs
   once per organization, onboarding needs automation we do not have, and Supabase bills per project.
   Kept as the escape hatch for a customer that contractually needs it.
3. **Authorization only in the worker, with the service key.** Simplest to write, but one missed
   check leaks across organizations and nothing in the database would stop it. Rejected: the service
   key is used only by the staff console and the invite preview.

## Data model

All tables live in `public` with row level security on, no grants to `anon`, and explicit
grants (new Supabase projects no longer grant by default). Helper functions used inside policies
live in schema `octotek_private`, which the Data API does not expose.

| Table                        | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `octotek_plans`              | Plan catalog: `key`, `name`, `kind` (individual, team), default `limits` (jsonb numbers: seats, storage_bytes, documents), `features` (jsonb), `sort`, `active`. Seeded with `individual` and `team`.                                                                                                                                                                                                                                 |
| `octotek_orgs`               | One row per tenant. `kind` personal or team. A Personal space is a row whose `id` equals the user id (the id the app already uses for Personal), with `owner_user_id` set and `seat_limit` 1. Team rows have a unique `slug`. Also: `plan_key`, `seat_limit`, `limit_overrides` jsonb, `status`, `delete_after`, `billing_email`, `notes` (staff only), `external_id`, `stripe_customer_id`, `data_region`, `created_by`, timestamps. |
| `octotek_org_members`        | `(org_id, user_id)` primary key, `role`, `is_primary_owner` (at most one per org), `status` (active, suspended, removed), `provisioned_by` (invite, staff, scim, jit, system), `directory_external_id`, `invited_by`, timestamps. Rows are never deleted, so history and re-adding work.                                                                                                                                              |
| `octotek_org_invites`        | `email` (lower case), `role`, `make_primary_owner`, `token_hash` (sha256 of the link secret), `status`, `invited_by`, `invited_by_staff`, `expires_at`, `accepted_by`, `last_sent_at`, `send_count`. One pending invite per email per org.                                                                                                                                                                                            |
| `octotek_org_domains`        | Reserved for verified organization domains and domain joining. No UI yet.                                                                                                                                                                                                                                                                                                                                                             |
| `octotek_org_support_grants` | Time-boxed OctoTEK Support access: `granted_by`, `reason`, `starts_at`, `expires_at`, `revoked_at`, `revoked_by`.                                                                                                                                                                                                                                                                                                                     |
| `octotek_org_audit`          | Append only: `org_id`, `at`, `actor_type` (user, staff, system), `actor_id`, `actor_email`, `action` (dotted), `target_type`, `target_id`, `target_label`, `before`, `after`, `context` (ip, user agent, request id). Update, delete and truncate are revoked and also blocked by a trigger.                                                                                                                                          |

Forward compatibility: `external_id` and `stripe_customer_id` on the organization, `provisioned_by`
and `directory_external_id` on memberships, and the domains table mean single sign-on, directory
sync, domain joining and Stripe per-seat billing (seat limit maps to subscription quantity) can
be added without reshaping tables. Limits are resolved as plan defaults plus per-organization
overrides by one function, so plans can change without a migration.

Every later tenant table (folders, documents, chunks) must carry `org_id not null`, lead its
indexes with it, and reference its parent with a composite `(org_id, id)` foreign key so a row
in one organization can never point at a row in another.

## Seats

- Seats used = active members who are not guests + unexpired pending invites for a non-guest
  role. A pending invite holds its seat (Claude, GitHub and Atlassian do the same).
- Guests do not take a seat. Suspended and removed members free theirs.
- At the limit, inviting is refused with `seat_limit_reached`; the console says to contact
  OctoTEK for more seats.
- Staff cannot set the seat limit below current use (`seats_below_usage`).
- Every seat check locks the organization row first, so two invites racing for the last seat
  cannot both succeed.

## Roles

Owner, Admin, Member, Guest. One owner is the primary owner.

- Owners and admins invite, change roles, suspend and remove. Members and guests cannot.
- Nobody acts on, or grants, a role above their own (an admin cannot touch an owner or make one).
- An organization always keeps at least one active owner.
- The primary owner cannot be removed, suspended or demoted until they transfer primary
  ownership. After a transfer the previous primary owner stays an owner.
- Guests see only their own membership, not the directory.
- Membership is looked up live on every request, never read from a token claim, so removal
  applies on the very next request.

## What OctoTEK staff can do

Staff always see an organization's name, plan, seat numbers, owner email and their own actions, since
they set seats and invoice. Member names, pending invites and the organization's audit log are
returned by `octotek_staff_org` only while the organization has support access switched on; the same
grant is required, in the database, for every staff action on members.

With a grant staff act at admin level, not owner level: they cannot change or remove an owner,
make anyone an owner or invite one. The one exception is the first owner's invite, which staff
send when they create the organization or while it still has no active owner.

## Row level security

Read policies only, all `to authenticated`, all through `octotek_private` helpers wrapped in
`(select ...)` so Postgres evaluates them once per statement:

- `octotek_orgs`: organizations where the caller has an active membership.
- `octotek_org_members`: owners and admins read every row of their organization; other
  non-guest members read the active rows only (the same list the roster function gives them);
  everyone reads their own rows. Guests read only their own.
- `octotek_org_invites`, `octotek_org_audit`, `octotek_org_support_grants`: organizations where
  the caller is an active owner or admin.
- `octotek_plans`: any signed-in person.

There are no write policies. Every change goes through a `security definer` function with
`set search_path = ''` that reads `auth.uid()`, checks the caller's role, locks what it must and
writes the audit row in the same transaction. Functions meant for people are granted to
`authenticated` only; functions for the staff console are granted to `service_role` only.

Refusals are raised with `errcode = 'P0001'` and the message set to one of the codes in
`src/orgs/types.ts` (`OrgErrorCode`). A person who is not a member always gets `org_not_found`,
so the existence of an organization is never revealed. A Supabase anonymous sign-in (the
`is_anonymous` claim) is treated as not signed in: it gets no Personal space and can call nothing.

## Functions

For signed-in people (names are part of the contract with `src/orgs/supabase-store.ts`):

`octotek_my_orgs()`, `octotek_org_get(p_org)`, `octotek_org_get_by_slug(p_slug)`,
`octotek_org_rename(p_org, p_name, p_context)`, `octotek_org_roster(p_org)`,
`octotek_org_invite_create(p_org, p_email, p_role, p_token_hash, p_expires_at, p_context)`,
`octotek_org_invite_resend(p_org, p_invite, p_token_hash, p_expires_at, p_context)`,
`octotek_org_invite_revoke(p_org, p_invite, p_context)`,
`octotek_org_invite_accept(p_token_hash, p_context)`,
`octotek_org_member_set_role(p_org, p_user, p_role, p_context)`,
`octotek_org_member_set_status(p_org, p_user, p_status, p_context)`,
`octotek_org_leave(p_org, p_context)`, `octotek_org_transfer_primary(p_org, p_user, p_context)`,
`octotek_org_support_get(p_org)`, `octotek_org_support_grant(p_org, p_hours, p_reason, p_context)`,
`octotek_org_support_revoke(p_org, p_context)`, `octotek_org_audit_list(p_org, p_limit, p_before_id)`.

For the staff console (service role only, each takes `p_staff_user` and `p_staff_email`):

`octotek_staff_plans()`, `octotek_staff_orgs(p_search, p_limit, p_offset)`,
`octotek_staff_org(p_org)`, `octotek_staff_org_create(...)`, `octotek_staff_org_update(...)`,
`octotek_staff_org_set_status(...)`, `octotek_staff_org_invite_owner(...)`,
`octotek_staff_org_invite_member(...)`, `octotek_staff_org_member_set_role(...)`,
`octotek_staff_org_member_set_status(...)`, `octotek_staff_invite_preview(p_token_hash)`.

The three staff member functions refuse with `support_access_required` unless the organization has a
live support grant. Staff actions are written to the organization's audit log with actor type `staff`
and to the platform log (`octotek_admin_audit`).

Both sets share internal functions in `octotek_private` that take the actor explicitly, so the
rules (seats, role order, last owner, primary owner) exist once.

All functions return `jsonb` in the camelCase shapes of `src/orgs/types.ts`.

## Limits

The worker rate limits invite calls, but anyone with a token can call the functions directly
through the Data API, so the bounds that matter live in the database. None adds an error code:
the first reuses `seat_limit_reached`, the others `rate_limited`.

| Limit                                       | Value                                                        | Applies to                                                         |
| ------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------ |
| Guests plus unexpired pending guest invites | the larger of 10 and twice the seat limit                    | inviting a guest, changing a member to guest, reactivating a guest |
| Invites to one address in one organization  | 5 per 24 hours                                               | people (staff are exempt)                                          |
| Invites created in one organization         | the larger of 50 and five times the seat limit, per 24 hours | people (staff are exempt)                                          |
| Resends of one invite                       | 3 per UTC day                                                | everyone                                                           |
| Support access grants per organization      | 10 per 24 hours                                              | people                                                             |
| Changes by one person in one organization   | 2,000 per hour                                               | people (staff and system are exempt)                               |

Pending non-guest invites need no cap of their own: each holds a seat. The audit log grows only
with successful changes, so the last limit also bounds it: one person can add at most 2,000
rows an hour to one organization. Free text is length checked before any pattern runs on it
(email 320, names 400, support reason 500 characters), and names, emails and the support reason
refuse control and text direction characters.

The audit `context` (ip, user agent, request id) is whatever the caller sent. Through the worker
that is the address Cloudflare saw; a direct Data API call can put anything there. It is trimmed
to those three keys and to a fixed length, stored as "as reported by the client", and must never
be shown or used as evidence of where a change came from. The actor, action, target and time are
set by the database and can be trusted.

## Invites

- The link is `https://portal.octotek.io/join/<secret>`. Only the sha256 of the secret is stored.
- Single use, bound to the invited email (the signed-in email must match), valid 14 days.
  Resending issues a new secret and the old link stops working.
- Accepting creates or reactivates the membership. An invite marked `make_primary_owner` (the
  first owner invite staff create) makes that person primary owner if the organization has none.
- Email goes out through Resend when `RESEND_API_KEY` is set on the worker; either way the
  consoles show the link so it can be sent by hand.

## Groups

A group is a named set of people in one organization (migration
`0008_octotek_knowledge_groups_imports.sql`). Knowledge folders and files can be shared with a
group (see `knowledge/README.md`). Personal spaces have no groups (`personal_org`).

- Owners and admins create, rename, describe and delete groups and choose their members. Any
  active member of the organization can be in a group, guests included.
- Limits: 200 groups in an organization, 1,000 people in a group, 200 people per call
  (`limit_reached`, `invalid_request`). Names are 1 to 80 characters and unique in the
  organization without regard to case (`name_taken`); descriptions are up to 300 characters.
- Deleting a group removes its memberships and every knowledge share that names it. Someone who is
  suspended or removed from the organization leaves every group at once.
- Every change is written to the organization's audit log (`group.created`, `group.updated`,
  `group.deleted`, `group.members_added`, `group.members_removed`).

JSON API, with the person's bearer token like the rest of `/v1/orgs`. The capability flag
`octotek.groups` tells the app these routes exist.

| Route                                                           | Does                                                                                                 |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `GET /v1/orgs/:org/groups`                                      | `{ groups: [group] }`, by name. Members get no member lists; guests get only the groups they are in. |
| `POST /v1/orgs/:org/groups` `{ name, description? }`            | 201 `{ group }`.                                                                                     |
| `PATCH /v1/orgs/:org/groups/:group` `{ name?, description? }`   | 200 `{ group }`. At least one field; a field left out keeps its value; `description: ""` clears it.  |
| `DELETE /v1/orgs/:org/groups/:group`                            | 200 `{ deleted: true, grantsRemoved }`: how many knowledge shares went with it.                      |
| `POST /v1/orgs/:org/groups/:group/members` `{ userIds }`        | 200 `{ group, added }`. 1 to 200 user ids; people already in are skipped and not counted.            |
| `POST /v1/orgs/:org/groups/:group/members/remove` `{ userIds }` | 200 `{ group, removed }`. Ids that are not in the group are ignored.                                 |

A group is `{ id, orgId, name, description, memberCount, mine, members, createdAt, updatedAt }`.
`memberCount` counts active members, `mine` says whether the caller is in it, and `members` is
`[{ userId, email, name, role }]` for owners and admins and `null` for everyone else.

Refusals (`{ error }`): `invalid_request` 400, `personal_org` 400, `not_signed_in` 401,
`forbidden` 403 (not an owner or admin), `org_suspended` 403, `org_not_found` 404,
`group_not_found` 404, `member_not_found` 404 (adding someone who is not an active member),
`name_taken` 409, `limit_reached` 409, `method_not_allowed` 405. The routes answer 404
`not_found` when groups are not wired.

In the organization console, owners and admins get a Groups tab (`/company/<slug>/groups`): the
list with member counts and a form for a new group; and a page per group to rename and describe
it, add people picked from the organization's active members, remove people, and delete it after
a confirmation that says its knowledge shares are removed.

## Web and API surface

- **JSON API** under `/v1/orgs` and `/v1/invites/accept`, with the person's bearer token. For
  the desktop app in the next phase, and usable by tests today.
- **Organization console** at `/company` (and `/join/<secret>`): overview, members and invites,
  settings (name, support access, transfer ownership, leave), audit log. Any member can sign in;
  owners and admins see the management pages.
- **Staff console**: an Organizations section in the existing staff portal: list, create, seats,
  plan, suspend, owner invite, and (only while the organization allows it) member actions.

Everything is behind `OCTOTEK_ORGS_ENABLED`. With it off, the new routes answer 404 and sign-in,
settings sync, phone pairing and share links behave exactly as before. The desktop app's own
organization list is not changed in this phase.

## Testing

- `test/db/`: real Postgres. Applies every migration to a scratch database with a stub `auth`
  schema, then proves isolation with two companies: every table refuses cross-company reads,
  every function refuses cross-company calls, anonymous callers get nothing, a removed member
  loses access immediately, the last seat cannot be taken twice by concurrent invites, and
  catalog checks fail the run if any public table lacks row level security or any definer
  function lacks a fixed `search_path` or is callable by `anon`.
  `hardening.dbtest.ts` covers the limits above, oversized input and the races (accept against
  revoke, two owners leaving at once, transfer against removal, seats lowered against an invite).
- `test/orgs-*.test.ts`: the API and both consoles against an in-memory store
  (`test/orgs-fakes.ts`). The SQL is the source of truth and the store mirrors it: same checks in
  the same order, same audit actions, same limits, and a refused call changes nothing.
- `test/orgs-parity.ts`: one long scenario with fixed expectations, run against the in-memory
  store by `npm test` and against the real functions through `src/orgs/supabase-store.ts` by
  `npm run test:db`. When the two drift, one of the runs fails. Known gap: the in-memory store
  takes the staff actor on trust, where the database checks `octotek_staff`.
- `scripts/local-stack/` (`npm run local`): the real worker code, real Postgres and real
  PostgREST, with a small stand-in for Supabase Auth, so the whole flow runs in a browser against
  the real database rules. `npm run test:stack` boots it on free ports and drives it over HTTP:
  staff create two organizations, an owner joins and invites until seats run out, the other
  company's owner gets 404 on every route, a removed member is shut out with the token they
  still hold, and a member's token sent straight to PostgREST reads nothing of the other organization
  and cannot call a staff function. It is not a substitute for a Supabase test project.
- `test/db/perf/perf.mjs`: not part of any test run. Seeds 2,000 organizations, 100,000 memberships
  and 200,000 audit rows and prints timings of the hot paths. On a laptop-class machine every
  per-request path is under 3 ms except the roster of a 5,000 person organization (45 ms, bound by
  the size of the answer: it needs paging before organizations get that large), inviting into that
  organization (8 ms) and the staff list and search (14 to 38 ms, a scan of all companies: add a
  `pg_trgm` index when there are tens of thousands).

## Security review notes (2026-12-23)

An independent review found no cross-tenant or privilege holes. Fixed from it: staff reads
gated on the grant (above), staff capped at admin level, a five-try limit on the organization
console's sign-in code, the invite email names the inviter by verified email only, organization
names cannot hold links, the audit page always shows the actor's email, `context` and
`actor_id` are no longer readable from the audit table, and sealed cookies require a full
16-byte tag.

Known and left for later: pending invites sent by someone who is later removed stay valid
until an owner revokes them; a banned login keeps direct read access until its token expires;
email binding relies on Supabase requiring confirmed emails; the functions are callable through
the Data API as soon as the migration runs, whatever the worker's flag says.

A suspended organization (or one scheduled for deletion) is frozen, not hidden: its members can
still read the roster and its admins the audit log, and an owner or admin can still end
support access, so suspending an organization never holds a support grant open. Scheduling deletion
only records the date; nothing removes the organization's rows yet, so that step is manual until a
cleanup job exists. The database accepts an invite lifetime of at most 15 days (the worker
always asks for 14).

## Not in this phase

Folders, documents, search, importers (PINTELLA-12). The app's organization switcher. Card
billing. Single sign-on and directory sync. Domain joining. Copying source file permissions on
import (tracked in Jira). Month partitions and retention for the audit table.
