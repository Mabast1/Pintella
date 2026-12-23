# Organizations, plans and seats (phase 1)

Phase 1 of the company knowledge base (PINTELLA-11). It gives every company its own private
organization with seats and roles, keeps each person's Personal space apart, and gives OctoTEK
staff a console to create companies and set seats. Folders, documents, search and importers are
phase 2 (PINTELLA-12) and build on the tenant key defined here.

Product plan: https://claude.ai/artifact/25Fxf5janpjJY47XS8at24

## Decisions this is built on (Mabast, 2026-12-09 and 2026-12-23)

- Plans work like Claude's: an Individual plan for one person, a Team plan tied to one
  organization with as many members as it has seats.
- No company can see another company's space. No individual can see another's.
- Seat counts are set by OctoTEK staff in the staff console. Invoicing is manual for now.
- One login can hold a Personal space and a company seat, fully apart. When someone leaves,
  the company keeps its data and the person loses access at once.
- OctoTEK staff access to a company is off by default. A company owner or admin turns it on for
  a limited time. Everything staff do is in the company's audit log.
- Invite only. Owners and admins invite; members do not.
- Sign-in is the existing email code, Google and GitHub. Single sign-on comes when a client asks.

## Approaches considered

1. **Pooled tables with a tenant key and database-enforced rules (chosen).** One database, every
   company row carries `org_id`, Postgres row level security decides what each person sees, and
   all changes go through database functions that check the caller's role. This is what
   Supabase, Microsoft and AWS recommend to start with, costs nothing extra per company, and a
   large customer can later be moved to a dedicated database because every row already carries
   its tenant key.
2. **A schema or database per company.** Strongest physical separation, but every migration runs
   once per company, onboarding needs automation we do not have, and Supabase bills per project.
   Kept as the escape hatch for a customer that contractually needs it.
3. **Authorization only in the worker, with the service key.** Simplest to write, but one missed
   check leaks across companies and nothing in the database would stop it. Rejected: the service
   key is used only by the staff console and the invite preview.

## Data model

All tables live in `public` with row level security on, no grants to `anon`, and explicit
grants (new Supabase projects no longer grant by default). Helper functions used inside policies
live in schema `octotek_private`, which the Data API does not expose.

| Table | Purpose |
| --- | --- |
| `octotek_plans` | Plan catalog: `key`, `name`, `kind` (individual, team), default `limits` (jsonb numbers: seats, storage_bytes, documents), `features` (jsonb), `sort`, `active`. Seeded with `individual` and `team`. |
| `octotek_orgs` | One row per tenant. `kind` personal or team. A Personal space is a row whose `id` equals the user id (the id the app already uses for Personal), with `owner_user_id` set and `seat_limit` 1. Team rows have a unique `slug`. Also: `plan_key`, `seat_limit`, `limit_overrides` jsonb, `status`, `delete_after`, `billing_email`, `notes` (staff only), `external_id`, `stripe_customer_id`, `data_region`, `created_by`, timestamps. |
| `octotek_org_members` | `(org_id, user_id)` primary key, `role`, `is_primary_owner` (at most one per org), `status` (active, suspended, removed), `provisioned_by` (invite, staff, scim, jit, system), `directory_external_id`, `invited_by`, timestamps. Rows are never deleted, so history and re-adding work. |
| `octotek_org_invites` | `email` (lower case), `role`, `make_primary_owner`, `token_hash` (sha256 of the link secret), `status`, `invited_by`, `invited_by_staff`, `expires_at`, `accepted_by`, `last_sent_at`, `send_count`. One pending invite per email per org. |
| `octotek_org_domains` | Reserved for verified company domains and domain joining. No UI yet. |
| `octotek_org_support_grants` | Time-boxed OctoTEK Support access: `granted_by`, `reason`, `starts_at`, `expires_at`, `revoked_at`, `revoked_by`. |
| `octotek_org_audit` | Append only: `org_id`, `at`, `actor_type` (user, staff, system), `actor_id`, `actor_email`, `action` (dotted), `target_type`, `target_id`, `target_label`, `before`, `after`, `context` (ip, user agent, request id). Update, delete and truncate are revoked and also blocked by a trigger. |

Forward compatibility: `external_id` and `stripe_customer_id` on the organization, `provisioned_by`
and `directory_external_id` on memberships, and the domains table mean single sign-on, directory
sync, domain joining and Stripe per-seat billing (seat limit maps to subscription quantity) can
be added without reshaping tables. Limits are resolved as plan defaults plus per-organization
overrides by one function, so plans can change without a migration.

Every later tenant table (folders, documents, chunks) must carry `org_id not null`, lead its
indexes with it, and reference its parent with a composite `(org_id, id)` foreign key so a row
in one company can never point at a row in another.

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

## Row level security

Read policies only, all `to authenticated`, all through `octotek_private` helpers wrapped in
`(select ...)` so Postgres evaluates them once per statement:

- `octotek_orgs`: organizations where the caller has an active membership.
- `octotek_org_members`: rows of organizations where the caller is an active non-guest member,
  plus the caller's own rows.
- `octotek_org_invites`, `octotek_org_audit`, `octotek_org_support_grants`: organizations where
  the caller is an active owner or admin.
- `octotek_plans`: any signed-in person.

There are no write policies. Every change goes through a `security definer` function with
`set search_path = ''` that reads `auth.uid()`, checks the caller's role, locks what it must and
writes the audit row in the same transaction. Functions meant for people are granted to
`authenticated` only; functions for the staff console are granted to `service_role` only.

Refusals are raised with `errcode = 'P0001'` and the message set to one of the codes in
`src/orgs/types.ts` (`OrgErrorCode`). A person who is not a member always gets `org_not_found`,
so the existence of a company is never revealed.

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

The three staff member functions refuse with `support_access_required` unless the company has a
live support grant. Staff actions are written to the company's audit log with actor type `staff`
and to the platform log (`octotek_admin_audit`).

Both sets share internal functions in `octotek_private` that take the actor explicitly, so the
rules (seats, role order, last owner, primary owner) exist once.

All functions return `jsonb` in the camelCase shapes of `src/orgs/types.ts`.

## Invites

- The link is `https://portal.octotek.io/join/<secret>`. Only the sha256 of the secret is stored.
- Single use, bound to the invited email (the signed-in email must match), valid 14 days.
  Resending issues a new secret and the old link stops working.
- Accepting creates or reactivates the membership. An invite marked `make_primary_owner` (the
  first owner invite staff create) makes that person primary owner if the organization has none.
- Email goes out through Resend when `RESEND_API_KEY` is set on the worker; either way the
  consoles show the link so it can be sent by hand.

## Web and API surface

- **JSON API** under `/v1/orgs` and `/v1/invites/accept`, with the person's bearer token. For
  the desktop app in the next phase, and usable by tests today.
- **Company console** at `/company` (and `/join/<secret>`): overview, members and invites,
  settings (name, support access, transfer ownership, leave), audit log. Any member can sign in;
  owners and admins see the management pages.
- **Staff console**: a Companies section in the existing staff portal: list, create, seats,
  plan, suspend, owner invite, and (only while the company allows it) member actions.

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
- `test/orgs-*.test.ts`: the API and both consoles against an in-memory store.
- `scripts/local-stack/`: Postgres, PostgREST and a small stand-in for Supabase Auth, so the
  whole flow (staff creates a company, owner joins, invites until seats run out, a second
  company sees nothing) runs in a browser against the real database rules.

## Not in this phase

Folders, documents, search, importers (PINTELLA-12). The app's organization switcher. Card
billing. Single sign-on and directory sync. Domain joining. Copying source file permissions on
import (tracked in Jira). Month partitions and retention for the audit table.
