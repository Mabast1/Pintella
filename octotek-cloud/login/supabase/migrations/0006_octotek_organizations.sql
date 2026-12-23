-- OctoTEK organizations, plans and seats (phase 1 of the company knowledge base).
-- Run once in the Supabase SQL editor after 0001 to 0005. Safe to run again.
-- Design: docs/organizations-design.md. Shapes and refusal codes: src/orgs/types.ts.
--
-- How the pieces fit:
--   * Every company row carries org_id. Row level security lets a signed-in person read only
--     the organizations they are an active member of. There are no write policies at all.
--   * Every change goes through a function here. Functions for people read auth.uid(), never a
--     passed-in user id, and are granted to `authenticated` only. Functions for the staff console
--     are granted to `service_role` only.
--   * Refusals are raised with errcode P0001 and one of the codes in src/orgs/types.ts as the
--     message. Someone who is not a member always gets org_not_found, so the existence of a
--     company is never revealed.
--   * Anyone holding a sign-in token can call the people functions directly, without going
--     through the login service. So every rule and every input check lives here, not there.

-- All or nothing: a half-applied run could leave a new function open to everyone, because the
-- grants are only tightened at the very end.
begin;

-- ---------------------------------------------------------------------------------------------
-- 1. Private schema
-- ---------------------------------------------------------------------------------------------
-- Helpers used inside policies and the shared rules. The Data API does not expose this schema.
-- `authenticated` gets usage because a policy that calls a helper runs as the person querying;
-- only the three policy helpers are executable by it (see the grants at the end).
create schema if not exists octotek_private;
revoke all on schema octotek_private from public, anon, authenticated;
grant usage on schema octotek_private to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------------------------

-- Plan catalog. Limits are defaults; an organization's own overrides sit on top (see org_limits).
create table if not exists public.octotek_plans (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,31}$'),
  name text not null check (char_length(name) between 1 and 80),
  kind text not null check (kind in ('individual', 'team')),
  limits jsonb not null default '{}'::jsonb check (jsonb_typeof(limits) = 'object'),
  features jsonb not null default '{}'::jsonb check (jsonb_typeof(features) = 'object'),
  sort integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Seats on the team plan come from the organization, so the plan itself names none.
insert into public.octotek_plans (key, name, kind, limits, sort) values
  ('individual', 'Individual', 'individual',
   '{"seats": 1, "storage_bytes": 1073741824, "documents": 500}'::jsonb, 10),
  ('team', 'Team', 'team',
   '{"storage_bytes": 107374182400, "documents": 50000}'::jsonb, 20)
on conflict (key) do nothing;

-- One row per tenant. A Personal space is the row whose id equals the user id (the id the app
-- already uses for Personal). Team rows have a slug, the web address part.
create table if not exists public.octotek_orgs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('personal', 'team')),
  name text not null check (char_length(name) between 1 and 80),
  slug text unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  owner_user_id uuid references auth.users (id) on delete cascade,
  plan_key text not null references public.octotek_plans (key),
  seat_limit integer not null check (seat_limit between 1 and 100000),
  limit_overrides jsonb not null default '{}'::jsonb check (jsonb_typeof(limit_overrides) = 'object'),
  status text not null default 'active' check (status in ('active', 'suspended', 'scheduled_deletion')),
  delete_after timestamptz,
  billing_email text check (billing_email = lower(billing_email) and char_length(billing_email) <= 254),
  -- Staff only: who the contact is, invoice reference. Never shown to the company.
  notes text check (char_length(notes) <= 2000),
  external_id text,
  stripe_customer_id text,
  data_region text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint octotek_orgs_shape check (
    (kind = 'personal' and owner_user_id is not null and id = owner_user_id
       and slug is null and seat_limit = 1)
    or (kind = 'team' and owner_user_id is null and slug is not null)
  )
);
create index if not exists octotek_orgs_created on public.octotek_orgs (created_at desc);
create index if not exists octotek_orgs_plan on public.octotek_orgs (plan_key);
create unique index if not exists octotek_orgs_external_id
  on public.octotek_orgs (external_id) where external_id is not null;
create unique index if not exists octotek_orgs_stripe_customer
  on public.octotek_orgs (stripe_customer_id) where stripe_customer_id is not null;

-- Memberships. Rows are never deleted by the service (status says where someone stands), so
-- history and re-adding work. Deleting the login itself removes its memberships.
create table if not exists public.octotek_org_members (
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member', 'guest')),
  is_primary_owner boolean not null default false,
  status text not null default 'active' check (status in ('active', 'suspended', 'removed')),
  provisioned_by text not null default 'invite'
    check (provisioned_by in ('invite', 'staff', 'scim', 'jit', 'system')),
  directory_external_id text,
  invited_by uuid,
  joined_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, user_id),
  constraint octotek_org_members_primary check (
    not is_primary_owner or (role = 'owner' and status = 'active')
  )
);
-- At most one primary owner per organization.
create unique index if not exists octotek_org_members_one_primary
  on public.octotek_org_members (org_id) where is_primary_owner;
-- "Which organizations am I in" is asked on every request, by user.
create index if not exists octotek_org_members_user
  on public.octotek_org_members (user_id, status, org_id);
create index if not exists octotek_org_members_org_status
  on public.octotek_org_members (org_id, status, role);

-- Invites. Only the sha256 of the link secret is stored. One pending invite per email per org.
create table if not exists public.octotek_org_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  role text not null check (role in ('owner', 'admin', 'member', 'guest')),
  make_primary_owner boolean not null default false,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  invited_by uuid,
  invited_by_email text,
  invited_by_staff boolean not null default false,
  expires_at timestamptz not null,
  accepted_by uuid,
  accepted_at timestamptz,
  revoked_at timestamptz,
  last_sent_at timestamptz not null default now(),
  send_count integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint octotek_org_invites_primary check (not make_primary_owner or role = 'owner')
);
create unique index if not exists octotek_org_invites_one_pending
  on public.octotek_org_invites (org_id, email) where status = 'pending';
create index if not exists octotek_org_invites_org_status
  on public.octotek_org_invites (org_id, status, expires_at);
-- Resends are capped per invite per UTC day (see invite_resend).
alter table public.octotek_org_invites add column if not exists resend_day date;
alter table public.octotek_org_invites
  add column if not exists resend_day_count integer not null default 0;
-- "How many invites went to this address today" is asked on every invite (see invite_create).
create index if not exists octotek_org_invites_org_email
  on public.octotek_org_invites (org_id, email, created_at desc);

-- Reserved for verified company domains and domain joining. No UI and no access for people yet.
create table if not exists public.octotek_org_domains (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  domain text not null check (domain = lower(domain) and char_length(domain) between 3 and 253),
  verification_token_hash text,
  verified_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (org_id, domain)
);
-- A verified domain belongs to one organization only.
create unique index if not exists octotek_org_domains_verified
  on public.octotek_org_domains (domain) where verified_at is not null;

-- Time-boxed OctoTEK Support access, switched on by a company owner or admin.
create table if not exists public.octotek_org_support_grants (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  granted_by uuid not null,
  granted_by_email text not null,
  reason text check (char_length(reason) <= 500),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid,
  created_at timestamptz not null default now(),
  constraint octotek_org_support_grants_window check (expires_at > starts_at)
);
create index if not exists octotek_org_support_grants_org
  on public.octotek_org_support_grants (org_id, expires_at desc);

-- The company's audit log. Append only. org_id deliberately has no foreign key: the log must
-- outlive whatever it describes, and a cascade would try to delete rows the trigger protects
-- (which would block deleting a login together with its Personal space).
create table if not exists public.octotek_org_audit (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  at timestamptz not null default now(),
  actor_type text not null check (actor_type in ('user', 'staff', 'system')),
  actor_id uuid,
  actor_email text,
  action text not null check (action ~ '^[a-z_]+\.[a-z_]+$'),
  target_type text,
  target_id text,
  target_label text,
  before jsonb,
  after jsonb,
  context jsonb
);
create index if not exists octotek_org_audit_org on public.octotek_org_audit (org_id, id desc);
-- "How much has this person changed here lately" is asked on every change (see audit).
create index if not exists octotek_org_audit_actor
  on public.octotek_org_audit (org_id, actor_id, id desc) include (at);
comment on column public.octotek_org_audit.context is
  'ip, userAgent and requestId as reported by the client. Anyone with a sign-in token can call '
  'the functions directly and send any value here, so this is a hint for support, never '
  'evidence. The login service''s own request logs are the record of where a call came from.';

-- ---------------------------------------------------------------------------------------------
-- 3. Table privileges
-- ---------------------------------------------------------------------------------------------
-- Row level security is on everywhere. Nobody gets insert, update, delete or truncate: the
-- functions below run as the owner. People get select only, and only on columns that are safe
-- to show a member (so no staff notes, billing details or invite token hashes), which means a
-- direct read must name its columns. The staff console reads through functions; service_role
-- gets select for support queries and nothing else.
alter table public.octotek_plans enable row level security;
alter table public.octotek_orgs enable row level security;
alter table public.octotek_org_members enable row level security;
alter table public.octotek_org_invites enable row level security;
alter table public.octotek_org_domains enable row level security;
alter table public.octotek_org_support_grants enable row level security;
alter table public.octotek_org_audit enable row level security;

revoke all on public.octotek_plans, public.octotek_orgs, public.octotek_org_members,
  public.octotek_org_invites, public.octotek_org_domains, public.octotek_org_support_grants,
  public.octotek_org_audit
  from public, anon, authenticated, service_role;
revoke all on sequence public.octotek_org_audit_id_seq from public, anon, authenticated, service_role;

grant select on public.octotek_plans, public.octotek_orgs, public.octotek_org_members,
  public.octotek_org_invites, public.octotek_org_domains, public.octotek_org_support_grants,
  public.octotek_org_audit
  to service_role;

grant select on public.octotek_plans to authenticated;
grant select (id, kind, name, slug, owner_user_id, plan_key, seat_limit, status, delete_after,
              data_region, created_at, updated_at)
  on public.octotek_orgs to authenticated;
grant select (org_id, user_id, role, is_primary_owner, status, provisioned_by, invited_by,
              joined_at, created_at, updated_at)
  on public.octotek_org_members to authenticated;
grant select (id, org_id, email, role, make_primary_owner, status, invited_by, invited_by_email,
              invited_by_staff, expires_at, accepted_by, accepted_at, revoked_at, last_sent_at,
              send_count, created_at, updated_at)
  on public.octotek_org_invites to authenticated;
grant select on public.octotek_org_support_grants to authenticated;
grant select (id, org_id, at, actor_type, actor_email, action, target_type, target_id, target_label,
              before, after)
  on public.octotek_org_audit to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. Policy helpers and read policies
-- ---------------------------------------------------------------------------------------------
-- Membership is looked up live on every statement, never read from a token claim, so removing
-- someone applies on their very next request. The helpers are security definer because the
-- membership table itself is behind the policies that call them.

create or replace function octotek_private.my_org_ids() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.org_id from public.octotek_org_members m
   where m.user_id = (select auth.uid()) and m.status = 'active'
$$;

-- Organizations whose directory the caller may see: every active member except guests.
create or replace function octotek_private.my_directory_org_ids() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.org_id from public.octotek_org_members m
   where m.user_id = (select auth.uid()) and m.status = 'active' and m.role <> 'guest'
$$;

create or replace function octotek_private.my_admin_org_ids() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.org_id from public.octotek_org_members m
   where m.user_id = (select auth.uid()) and m.status = 'active' and m.role in ('owner', 'admin')
$$;

-- array(select ...) makes Postgres run the helper once per statement, not once per row.
drop policy if exists "plans: read" on public.octotek_plans;
create policy "plans: read" on public.octotek_plans
  for select to authenticated using (true);

drop policy if exists "orgs: members read" on public.octotek_orgs;
create policy "orgs: members read" on public.octotek_orgs
  for select to authenticated
  using (id = any (array(select octotek_private.my_org_ids())));

-- The same three levels as octotek_org_roster: owners and admins see everyone, including
-- suspended and removed people; members see active people; guests see only themselves.
-- Everyone always sees their own rows, so the console can tell a suspended or removed person
-- what happened.
drop policy if exists "members: directory read" on public.octotek_org_members;
create policy "members: directory read" on public.octotek_org_members
  for select to authenticated
  using (
    org_id = any (array(select octotek_private.my_admin_org_ids()))
    or (status = 'active'
        and org_id = any (array(select octotek_private.my_directory_org_ids())))
    or user_id = (select auth.uid())
  );

drop policy if exists "invites: admins read" on public.octotek_org_invites;
create policy "invites: admins read" on public.octotek_org_invites
  for select to authenticated
  using (org_id = any (array(select octotek_private.my_admin_org_ids())));

drop policy if exists "support grants: admins read" on public.octotek_org_support_grants;
create policy "support grants: admins read" on public.octotek_org_support_grants
  for select to authenticated
  using (org_id = any (array(select octotek_private.my_admin_org_ids())));

drop policy if exists "audit: admins read" on public.octotek_org_audit;
create policy "audit: admins read" on public.octotek_org_audit
  for select to authenticated
  using (org_id = any (array(select octotek_private.my_admin_org_ids())));

-- octotek_org_domains has no policy and no grant: nobody but the owner can read it yet.

-- ---------------------------------------------------------------------------------------------
-- 5. Audit log is append only
-- ---------------------------------------------------------------------------------------------
-- Privileges already allow no changes; the triggers also stop the table owner, which is what
-- the security definer functions run as.
create or replace function octotek_private.audit_is_append_only() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'octotek_org_audit is append only' using errcode = '55000';
end;
$$;

drop trigger if exists octotek_org_audit_no_change on public.octotek_org_audit;
create trigger octotek_org_audit_no_change
  before update or delete on public.octotek_org_audit
  for each row execute function octotek_private.audit_is_append_only();

drop trigger if exists octotek_org_audit_no_truncate on public.octotek_org_audit;
create trigger octotek_org_audit_no_truncate
  before truncate on public.octotek_org_audit
  for each statement execute function octotek_private.audit_is_append_only();

-- ---------------------------------------------------------------------------------------------
-- 6. Shared internals: who is acting, refusals, small lookups
-- ---------------------------------------------------------------------------------------------

-- Who is making a change. `rank` is the role order (owner 3, admin 2, member 1, guest 0);
-- staff act with owner rank. The shared rules take this explicitly, so they exist once.
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_type t
      join pg_catalog.pg_namespace n on n.oid = t.typnamespace
     where n.nspname = 'octotek_private' and t.typname = 'actor'
  ) then
    create type octotek_private.actor as (
      kind text,
      id uuid,
      email text,
      role text,
      rank integer,
      is_primary boolean
    );
  end if;
end;
$$;

create or replace function octotek_private.fail(p_code text) returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'P0001', message = p_code;
end;
$$;

-- Null for anything that is not a role, which callers treat as invalid_request.
create or replace function octotek_private.role_rank(p_role text) returns integer
language sql immutable
set search_path = ''
as $$
  select case p_role when 'owner' then 3 when 'admin' then 2 when 'member' then 1 when 'guest' then 0 end
$$;

-- Control, bidi and invisible characters could disguise a name or address in a console, the
-- log or an email.
create or replace function octotek_private.is_plain_text(p_text text) returns boolean
language sql immutable
set search_path = ''
as $$
  select p_text !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]'
$$;

-- Lower-cased address, or null when it is not one. The length is checked before any pattern
-- runs, so an oversized input costs nothing.
create or replace function octotek_private.clean_email(p_email text) returns text
language sql immutable
set search_path = ''
as $$
  select case
    when e ~ '^[^\s@<>"'',;]+@[^\s@<>"'',;]+\.[^\s@<>"'',;]+$'
     and char_length(e) <= 254
     and octotek_private.is_plain_text(e)
    then e end
  from (select case when char_length(p_email) <= 320 then lower(btrim(p_email)) end as e) x
$$;

-- Trimmed name with single spaces, or null when it is empty, too long or disguised.
create or replace function octotek_private.clean_name(p_name text) returns text
language sql immutable
set search_path = ''
as $$
  select case
    when char_length(n) between 1 and 80 and octotek_private.is_plain_text(n) then n end
  from (select case when char_length(p_name) <= 400
                     then regexp_replace(btrim(p_name), '\s+', ' ', 'g') end as n) x
$$;

-- Keeps only the three known keys, as short strings, so a caller cannot stuff the log. The
-- values are whatever the caller sent: see the comment on octotek_org_audit.context.
create or replace function octotek_private.clean_context(p_context jsonb) returns jsonb
language sql immutable
set search_path = ''
as $$
  select nullif(jsonb_strip_nulls(jsonb_build_object(
    'ip', case when jsonb_typeof(p_context -> 'ip') = 'string'
               then left(p_context ->> 'ip', 64) end,
    'userAgent', case when jsonb_typeof(p_context -> 'userAgent') = 'string'
                      then left(p_context ->> 'userAgent', 512) end,
    'requestId', case when jsonb_typeof(p_context -> 'requestId') = 'string'
                      then left(p_context ->> 'requestId', 128) end
  )), '{}'::jsonb)
$$;

create or replace function octotek_private.audit(
  p_org uuid,
  a octotek_private.actor,
  p_action text,
  p_target_type text,
  p_target_id text,
  p_target_label text,
  p_before jsonb,
  p_after jsonb,
  p_context jsonb
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  -- Every change a person makes writes a row here, so this one check bounds how fast anyone
  -- can grow any table by calling the functions in a loop: 2,000 changes per person per
  -- organization per hour. It counts one person's rows only, so nobody can use up the
  -- allowance of the owners who would remove them. Staff and the system are not limited.
  if a.kind = 'user' then
    select e.at into v_at
      from public.octotek_org_audit e
     where e.org_id = p_org and e.actor_id = a.id
     order by e.id desc
     offset 1999 limit 1;
    if found and v_at > now() - interval '1 hour' then
      perform octotek_private.fail('rate_limited');
    end if;
  end if;
  insert into public.octotek_org_audit
    (org_id, actor_type, actor_id, actor_email, action, target_type, target_id, target_label,
     before, after, context)
  values
    (p_org, a.kind, a.id, a.email, p_action, p_target_type, p_target_id,
     left(p_target_label, 320), p_before, p_after, octotek_private.clean_context(p_context));
end;
$$;

-- The signed-in person, from the token only. A deleted, banned or anonymous login counts as
-- signed out.
create or replace function octotek_private.caller() returns octotek_private.actor
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  a octotek_private.actor;
begin
  -- Anonymous sign-ins (off by default in Supabase) have no address to invite and would let
  -- anyone create Personal spaces without limit.
  if uid is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'true' then
    perform octotek_private.fail('not_signed_in');
  end if;
  select 'user', u.id, lower(u.email), null, null, false
    into a
    from auth.users u
   where u.id = uid
     and u.deleted_at is null
     and (u.banned_until is null or u.banned_until <= now());
  if not found then
    perform octotek_private.fail('not_signed_in');
  end if;
  return a;
end;
$$;

-- The caller as a member of p_org. Anyone who is not an active member gets org_not_found,
-- whether or not the organization exists.
create or replace function octotek_private.user_actor(p_org uuid) returns octotek_private.actor
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.caller();
  m record;
begin
  select mm.role, mm.is_primary_owner into m
    from public.octotek_org_members mm
   where mm.org_id = p_org and mm.user_id = a.id and mm.status = 'active';
  if not found then
    perform octotek_private.fail('org_not_found');
  end if;
  a.role := m.role;
  a.rank := octotek_private.role_rank(m.role);
  a.is_primary := m.is_primary_owner;
  return a;
end;
$$;

-- A staff member, checked against the staff table again here even though only the service
-- key can call the staff functions.
create or replace function octotek_private.staff_actor(p_staff_user uuid, p_staff_email text)
returns octotek_private.actor
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor;
begin
  select 'staff', s.user_id, lower(s.email), 'admin', 2, false
    into a
    from public.octotek_staff s
   where s.user_id = p_staff_user and lower(s.email) = lower(btrim(coalesce(p_staff_email, '')));
  if not found then
    perform octotek_private.fail('forbidden');
  end if;
  return a;
end;
$$;

create or replace function octotek_private.staff_log(
  a octotek_private.actor,
  p_action text,
  p_detail text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.octotek_admin_audit (staff_user_id, staff_email, action, target_user_id, detail)
    values (a.id, a.email, p_action, null, left(p_detail, 500));
end;
$$;

-- Pending invites past their date stop counting everywhere; this also records it on the row.
create or replace function octotek_private.expire_invites(p_org uuid) returns void
language sql
security definer
set search_path = ''
as $$
  update public.octotek_org_invites
     set status = 'expired', updated_at = now()
   where org_id = p_org and status = 'pending' and expires_at <= now()
$$;

-- When OctoTEK Support access ends, or null when it is off.
create or replace function octotek_private.support_until(p_org uuid) returns timestamptz
language sql stable
security definer
set search_path = ''
as $$
  select max(g.expires_at)
    from public.octotek_org_support_grants g
   where g.org_id = p_org and g.revoked_at is null
     and g.starts_at <= now() and g.expires_at > now()
$$;

-- Seats used = active members who are not guests + unexpired pending invites for a non-guest
-- role. Guests are free; suspended and removed members free their seat.
create or replace function octotek_private.seat_usage(p_org uuid) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'limit', o.seat_limit,
    'members', c.members,
    'pendingInvites', c.invites,
    'used', c.members + c.invites,
    'available', greatest(o.seat_limit - c.members - c.invites, 0),
    'guests', c.guests)
  from public.octotek_orgs o
  cross join lateral (
    select
      (select count(*) from public.octotek_org_members m
        where m.org_id = o.id and m.status = 'active' and m.role <> 'guest')::integer as members,
      (select count(*) from public.octotek_org_members m
        where m.org_id = o.id and m.status = 'active' and m.role = 'guest')::integer as guests,
      (select count(*) from public.octotek_org_invites i
        where i.org_id = o.id and i.status = 'pending' and i.expires_at > now()
          and i.role <> 'guest')::integer as invites
  ) c
  where o.id = p_org
$$;

-- Refuses when every seat is taken. Callers hold the organization row lock.
create or replace function octotek_private.require_free_seat(p_org uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  usage jsonb := octotek_private.seat_usage(p_org);
begin
  if (usage ->> 'used')::integer >= (usage ->> 'limit')::integer then
    perform octotek_private.fail('seat_limit_reached');
  end if;
end;
$$;

-- Guests take no seat, so they get their own ceiling: guests plus unexpired pending guest
-- invites stay at or under max(10, 2 x seat limit). Without it anyone who may invite could add
-- rows without end. Refused with the same code as a full organization, because the way out is
-- the same: more seats. Callers hold the organization row lock.
create or replace function octotek_private.require_free_guest_place(p_org uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_used integer;
begin
  select greatest(10, 2 * o.seat_limit) into v_limit
    from public.octotek_orgs o where o.id = p_org;
  select (select count(*) from public.octotek_org_members m
           where m.org_id = p_org and m.status = 'active' and m.role = 'guest')
       + (select count(*) from public.octotek_org_invites i
           where i.org_id = p_org and i.status = 'pending' and i.expires_at > now()
             and i.role = 'guest')
    into v_used;
  if v_used >= v_limit then
    perform octotek_private.fail('seat_limit_reached');
  end if;
end;
$$;

create or replace function octotek_private.active_owner_count(p_org uuid) returns integer
language sql stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.octotek_org_members m
   where m.org_id = p_org and m.status = 'active' and m.role = 'owner'
$$;

-- Plan defaults, then the organization's numeric overrides, then its own seat limit.
create or replace function octotek_private.org_limits(p_org uuid) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select coalesce(p.limits, '{}'::jsonb)
      || coalesce((select jsonb_object_agg(e.key, e.value)
                     from jsonb_each(o.limit_overrides) e
                    where jsonb_typeof(e.value) = 'number'), '{}'::jsonb)
      || jsonb_build_object('seats', o.seat_limit)
    from public.octotek_orgs o
    left join public.octotek_plans p on p.key = o.plan_key
   where o.id = p_org
$$;

-- ---------------------------------------------------------------------------------------------
-- 7. Shared internals: the camelCase shapes of src/orgs/types.ts
-- ---------------------------------------------------------------------------------------------

create or replace function octotek_private.org_summary_json(
  o public.octotek_orgs,
  p_role text,
  p_is_primary boolean
) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  return jsonb_build_object(
    'id', o.id,
    'kind', o.kind,
    'name', o.name,
    'slug', o.slug,
    'status', o.status,
    'planKey', o.plan_key,
    'planName', (select p.name from public.octotek_plans p where p.key = o.plan_key),
    'role', p_role,
    'isPrimaryOwner', coalesce(p_is_primary, false),
    'supportAccessUntil', octotek_private.support_until(o.id));
end;
$$;

-- Seat numbers are for owners and admins only.
create or replace function octotek_private.org_detail_json(
  o public.octotek_orgs,
  a octotek_private.actor
) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  return octotek_private.org_summary_json(o, a.role, a.is_primary) || jsonb_build_object(
    'createdAt', o.created_at,
    'seats', case when a.rank >= 2 then octotek_private.seat_usage(o.id) end,
    'limits', octotek_private.org_limits(o.id));
end;
$$;

create or replace function octotek_private.member_json(p_org uuid, p_user uuid) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'userId', m.user_id,
    'email', coalesce(lower(u.email), ''),
    'name', nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name',
                                  u.raw_user_meta_data ->> 'name',
                                  u.raw_user_meta_data ->> 'user_name', '')), ''),
    'role', m.role,
    'isPrimaryOwner', m.is_primary_owner,
    'status', m.status,
    'joinedAt', m.joined_at)
  from public.octotek_org_members m
  join auth.users u on u.id = m.user_id
  where m.org_id = p_org and m.user_id = p_user
$$;

-- Never includes the token hash. A pending invite past its date reads as expired.
create or replace function octotek_private.invite_json(i public.octotek_org_invites) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  return jsonb_build_object(
    'id', i.id,
    'email', i.email,
    'role', i.role,
    'status', case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
    'invitedByEmail', i.invited_by_email,
    'invitedByStaff', i.invited_by_staff,
    'createdAt', i.created_at,
    'expiresAt', i.expires_at,
    'lastSentAt', i.last_sent_at);
end;
$$;

create or replace function octotek_private.grant_json(g public.octotek_org_support_grants)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  return jsonb_build_object(
    'id', g.id,
    'grantedByEmail', g.granted_by_email,
    'reason', g.reason,
    'startsAt', g.starts_at,
    'expiresAt', g.expires_at,
    'revokedAt', g.revoked_at);
end;
$$;

-- The live grant, or null when support access is off.
create or replace function octotek_private.live_grant_json(p_org uuid) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select octotek_private.grant_json(g)
    from public.octotek_org_support_grants g
   where g.org_id = p_org and g.revoked_at is null
     and g.starts_at <= now() and g.expires_at > now()
   order by g.expires_at desc
   limit 1
$$;

create or replace function octotek_private.audit_json(e public.octotek_org_audit) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  return jsonb_build_object(
    'id', e.id,
    'at', e.at,
    'actorType', e.actor_type,
    'actorEmail', e.actor_email,
    'action', e.action,
    'targetType', e.target_type,
    'targetLabel', e.target_label,
    'before', e.before,
    'after', e.after);
end;
$$;

create or replace function octotek_private.audit_page_json(
  p_org uuid,
  p_limit integer,
  p_before_id bigint
) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(octotek_private.audit_json(e) order by e.id desc), '[]'::jsonb)
    from public.octotek_org_audit e
   where e.id in (
      select x.id from public.octotek_org_audit x
       where x.org_id = p_org and (p_before_id is null or x.id < p_before_id)
       order by x.id desc
       limit least(greatest(coalesce(p_limit, 50), 1), 200))
$$;

-- p_level 2 (owners, admins, staff): everyone including suspended and removed people, plus
-- pending invites. 1 (members): active people only. 0 (guests): only the caller's own row.
-- The member shape is the one of member_json, built here from the rows in hand so that a
-- roster of thousands does not look every person up a second time.
create or replace function octotek_private.roster_json(
  p_org uuid,
  p_level integer,
  p_self uuid
) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
                 'userId', m.user_id,
                 'email', coalesce(lower(u.email), ''),
                 'name', nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name',
                                               u.raw_user_meta_data ->> 'name',
                                               u.raw_user_meta_data ->> 'user_name', '')), ''),
                 'role', m.role,
                 'isPrimaryOwner', m.is_primary_owner,
                 'status', m.status,
                 'joinedAt', m.joined_at)
               order by m.is_primary_owner desc,
                        case m.role when 'owner' then 3 when 'admin' then 2 when 'member' then 1 else 0 end desc,
                        lower(u.email), m.user_id)
        from public.octotek_org_members m
        join auth.users u on u.id = m.user_id
       where m.org_id = p_org
         and case
               when p_level >= 2 then true
               when p_level = 1 then m.status = 'active'
               else m.user_id = p_self
             end), '[]'::jsonb),
    'invites', coalesce((
      select jsonb_agg(octotek_private.invite_json(i) order by i.created_at desc, i.id)
        from public.octotek_org_invites i
       where p_level >= 2 and i.org_id = p_org
         and i.status = 'pending' and i.expires_at > now()), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------------------------------------
-- 8. Shared internals: entering an organization
-- ---------------------------------------------------------------------------------------------

-- Creates the caller's Personal space on first use. Safe to call twice at once: the second
-- call waits on the first and then finds nothing left to do.
create or replace function octotek_private.ensure_personal(a octotek_private.actor) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  created integer;
begin
  if exists (select 1 from public.octotek_org_members m
              where m.org_id = a.id and m.user_id = a.id) then
    return;
  end if;
  insert into public.octotek_orgs (id, kind, name, plan_key, seat_limit, owner_user_id, created_by)
    values (a.id, 'personal', 'Personal', 'individual', 1, a.id, a.id)
    on conflict (id) do nothing;
  get diagnostics created = row_count;
  insert into public.octotek_org_members
      (org_id, user_id, role, is_primary_owner, status, provisioned_by)
    values (a.id, a.id, 'owner', true, 'active', 'system')
    on conflict (org_id, user_id) do nothing;
  if created > 0 then
    perform octotek_private.audit(a.id, a, 'org.created', 'org', a.id::text, 'Personal',
      null, jsonb_build_object('kind', 'personal', 'planKey', 'individual'), null);
  end if;
end;
$$;

-- The start of every change a person makes. Membership is checked before the lock, so an
-- outsider never holds a lock on someone else's organization, and again after it, because it
-- may have changed while waiting. Then: Personal spaces have nothing to manage, a suspended
-- organization accepts no changes, and the role must be high enough. Ending support access is
-- the one change a suspended organization still accepts (p_allow_inactive), so staff can never
-- hold a company's support access open by suspending it.
create or replace function octotek_private.begin_change(
  p_org uuid,
  p_min_rank integer,
  p_allow_inactive boolean default false
) returns octotek_private.actor
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.user_actor(p_org);
  o public.octotek_orgs;
begin
  select * into o from public.octotek_orgs where id = p_org for update;
  if not found then
    perform octotek_private.fail('org_not_found');
  end if;
  a := octotek_private.user_actor(p_org);
  if o.kind = 'personal' then
    perform octotek_private.fail('personal_org');
  end if;
  if o.status <> 'active' and not p_allow_inactive then
    perform octotek_private.fail('org_suspended');
  end if;
  if a.rank < p_min_rank then
    perform octotek_private.fail('forbidden');
  end if;
  perform octotek_private.expire_invites(p_org);
  return a;
end;
$$;

-- The start of every read. Reads still work on a suspended organization so the console can
-- explain what happened.
create or replace function octotek_private.begin_read(
  p_org uuid,
  p_min_rank integer,
  p_team_only boolean
) returns octotek_private.actor
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.user_actor(p_org);
begin
  if p_team_only and exists (
    select 1 from public.octotek_orgs o where o.id = p_org and o.kind = 'personal'
  ) then
    perform octotek_private.fail('personal_org');
  end if;
  if a.rank < p_min_rank then
    perform octotek_private.fail('forbidden');
  end if;
  return a;
end;
$$;

-- The start of every change staff make: checks the staff member, locks the organization, and
-- when asked, requires that the company has switched support access on.
create or replace function octotek_private.begin_staff_change(
  p_staff_user uuid,
  p_staff_email text,
  p_org uuid,
  p_need_grant boolean
) returns octotek_private.actor
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.staff_actor(p_staff_user, p_staff_email);
  o public.octotek_orgs;
begin
  select * into o from public.octotek_orgs where id = p_org for update;
  if not found then
    perform octotek_private.fail('org_not_found');
  end if;
  if o.kind = 'personal' then
    perform octotek_private.fail('personal_org');
  end if;
  if p_need_grant and octotek_private.support_until(p_org) is null then
    perform octotek_private.fail('support_access_required');
  end if;
  perform octotek_private.expire_invites(p_org);
  return a;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 9. Shared rules: invites, roles and status
-- ---------------------------------------------------------------------------------------------
-- Each of these expects the organization row to be locked already (begin_change or
-- begin_staff_change), and takes the actor explicitly so people and staff share one set of rules.

create or replace function octotek_private.invite_create(
  p_org uuid,
  a octotek_private.actor,
  p_email text,
  p_role text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_make_primary boolean,
  p_context jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := octotek_private.clean_email(p_email);
  i public.octotek_org_invites;
begin
  if v_email is null or octotek_private.role_rank(p_role) is null
     or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_expires_at is null or p_expires_at <= now()
     or p_expires_at > now() + interval '15 days' then
    perform octotek_private.fail('invalid_request');
  end if;
  if octotek_private.role_rank(p_role) > a.rank then
    perform octotek_private.fail('role_not_allowed');
  end if;
  if exists (
    select 1 from public.octotek_org_members m
      join auth.users u on u.id = m.user_id
     where m.org_id = p_org and m.status in ('active', 'suspended') and lower(u.email) = v_email
  ) then
    perform octotek_private.fail('already_member');
  end if;
  if exists (
    select 1 from public.octotek_org_invites x
     where x.org_id = p_org and x.email = v_email
       and x.status = 'pending' and x.expires_at > now()
  ) then
    perform octotek_private.fail('already_invited');
  end if;
  -- Each invite can send an email, so one address gets at most 5 invites per organization per
  -- 24 hours from the company's people, however often they are revoked and sent again.
  if a.kind = 'user' and (
    select count(*) from public.octotek_org_invites x
     where x.org_id = p_org and x.email = v_email
       and x.created_at > now() - interval '24 hours') >= 5 then
    perform octotek_private.fail('rate_limited');
  end if;
  -- And one company sends at most max(50, 5 x seat limit) invites per 24 hours in total.
  if a.kind = 'user' and (
    select count(*) from public.octotek_org_invites x
     where x.org_id = p_org and x.created_at > now() - interval '24 hours')
     >= greatest(50, 5 * (select o.seat_limit from public.octotek_orgs o where o.id = p_org)) then
    perform octotek_private.fail('rate_limited');
  end if;
  if p_role <> 'guest' then
    perform octotek_private.require_free_seat(p_org);
  else
    perform octotek_private.require_free_guest_place(p_org);
  end if;

  begin
    insert into public.octotek_org_invites
        (org_id, email, role, make_primary_owner, token_hash, invited_by, invited_by_email,
         invited_by_staff, expires_at)
      values
        (p_org, v_email, p_role, coalesce(p_make_primary, false) and p_role = 'owner',
         p_token_hash, a.id, a.email, a.kind = 'staff', p_expires_at)
      returning * into i;
  exception when unique_violation then
    -- Only a reused token hash can collide here; say nothing more about it.
    perform octotek_private.fail('invalid_request');
  end;

  perform octotek_private.audit(p_org, a, 'member.invited', 'invite', i.id::text, i.email,
    null, jsonb_build_object('role', i.role), p_context);
  return octotek_private.invite_json(i);
end;
$$;

-- A live pending invite of this organization, locked. Anything else is invite_not_found.
-- Nobody touches an invite for a role above their own.
create or replace function octotek_private.pending_invite(
  p_org uuid,
  a octotek_private.actor,
  p_invite uuid
) returns public.octotek_org_invites
language plpgsql
security definer
set search_path = ''
as $$
declare
  i public.octotek_org_invites;
begin
  select * into i from public.octotek_org_invites x
   where x.id = p_invite and x.org_id = p_org
     and x.status = 'pending' and x.expires_at > now()
   for update;
  if not found then
    perform octotek_private.fail('invite_not_found');
  end if;
  if octotek_private.role_rank(i.role) > a.rank then
    perform octotek_private.fail('role_not_allowed');
  end if;
  return i;
end;
$$;

-- A fresh link: the old hash is overwritten, so the old link stops working.
create or replace function octotek_private.invite_resend(
  p_org uuid,
  a octotek_private.actor,
  p_invite uuid,
  p_token_hash text,
  p_expires_at timestamptz,
  p_context jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  i public.octotek_org_invites;
  v_today date := (now() at time zone 'utc')::date;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_expires_at is null or p_expires_at <= now()
     or p_expires_at > now() + interval '15 days' then
    perform octotek_private.fail('invalid_request');
  end if;
  i := octotek_private.pending_invite(p_org, a, p_invite);
  -- Each resend can send an email: at most 3 per invite per UTC day.
  if i.resend_day = v_today and i.resend_day_count >= 3 then
    perform octotek_private.fail('rate_limited');
  end if;
  begin
    update public.octotek_org_invites
       set token_hash = p_token_hash, expires_at = p_expires_at, last_sent_at = now(),
           send_count = send_count + 1, updated_at = now(),
           resend_day = v_today,
           resend_day_count = case when resend_day = v_today then resend_day_count + 1 else 1 end
     where id = i.id
     returning * into i;
  exception when unique_violation then
    perform octotek_private.fail('invalid_request');
  end;
  perform octotek_private.audit(p_org, a, 'invite.resent', 'invite', i.id::text, i.email,
    null, jsonb_build_object('role', i.role, 'sendCount', i.send_count), p_context);
  return octotek_private.invite_json(i);
end;
$$;

create or replace function octotek_private.invite_revoke(
  p_org uuid,
  a octotek_private.actor,
  p_invite uuid,
  p_context jsonb
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  i public.octotek_org_invites := octotek_private.pending_invite(p_org, a, p_invite);
begin
  update public.octotek_org_invites
     set status = 'revoked', revoked_at = now(), updated_at = now()
   where id = i.id;
  perform octotek_private.audit(p_org, a, 'invite.revoked', 'invite', i.id::text, i.email,
    jsonb_build_object('role', i.role), null, p_context);
end;
$$;

-- Role rules: nobody acts on, or grants, a role above their own; the primary owner stays an
-- owner until they transfer; the organization keeps at least one active owner; a guest who
-- becomes anything else needs a free seat, and anyone who becomes a guest a free guest place.
create or replace function octotek_private.member_set_role(
  p_org uuid,
  a octotek_private.actor,
  p_user uuid,
  p_role text,
  p_context jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.octotek_org_members;
  v_email text;
begin
  if octotek_private.role_rank(p_role) is null then
    perform octotek_private.fail('invalid_request');
  end if;
  select * into m from public.octotek_org_members x
   where x.org_id = p_org and x.user_id = p_user and x.status <> 'removed'
   for update;
  if not found then
    perform octotek_private.fail('member_not_found');
  end if;
  if octotek_private.role_rank(m.role) > a.rank or octotek_private.role_rank(p_role) > a.rank then
    perform octotek_private.fail('role_not_allowed');
  end if;
  if m.role = p_role then
    return octotek_private.member_json(p_org, p_user);
  end if;
  if m.is_primary_owner then
    perform octotek_private.fail('primary_owner_protected');
  end if;
  if m.role = 'owner' and m.status = 'active'
     and octotek_private.active_owner_count(p_org) <= 1 then
    perform octotek_private.fail('last_owner');
  end if;
  if m.role = 'guest' and m.status = 'active' then
    perform octotek_private.require_free_seat(p_org);
  end if;
  if p_role = 'guest' and m.status = 'active' then
    perform octotek_private.require_free_guest_place(p_org);
  end if;

  update public.octotek_org_members
     set role = p_role, updated_at = now()
   where org_id = p_org and user_id = p_user;
  select lower(u.email) into v_email from auth.users u where u.id = p_user;
  perform octotek_private.audit(p_org, a, 'member.role_changed', 'member', p_user::text, v_email,
    jsonb_build_object('role', m.role), jsonb_build_object('role', p_role), p_context);
  return octotek_private.member_json(p_org, p_user);
end;
$$;

-- Status rules: nobody changes their own status (leaving is its own action) or touches a role
-- above their own; the primary owner and the last owner are protected; bringing someone back
-- into a seat-taking role needs a free seat.
create or replace function octotek_private.member_set_status(
  p_org uuid,
  a octotek_private.actor,
  p_user uuid,
  p_status text,
  p_context jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.octotek_org_members;
  v_email text;
  v_invite public.octotek_org_invites;
begin
  if p_status is null or p_status not in ('active', 'suspended', 'removed') then
    perform octotek_private.fail('invalid_request');
  end if;
  if a.kind = 'user' and p_user = a.id then
    perform octotek_private.fail('forbidden');
  end if;
  select * into m from public.octotek_org_members x
   where x.org_id = p_org and x.user_id = p_user
   for update;
  if not found then
    perform octotek_private.fail('member_not_found');
  end if;
  if octotek_private.role_rank(m.role) > a.rank then
    perform octotek_private.fail('role_not_allowed');
  end if;
  if m.status = p_status then
    return octotek_private.member_json(p_org, p_user);
  end if;
  -- Someone who was removed can only be brought back, not suspended.
  if m.status = 'removed' and p_status = 'suspended' then
    perform octotek_private.fail('invalid_request');
  end if;
  if m.is_primary_owner then
    perform octotek_private.fail('primary_owner_protected');
  end if;
  if m.role = 'owner' and m.status = 'active'
     and octotek_private.active_owner_count(p_org) <= 1 then
    perform octotek_private.fail('last_owner');
  end if;

  select lower(u.email) into v_email from auth.users u where u.id = p_user;
  if p_status = 'active' then
    -- A pending invite to the same person would count them twice; it is no longer needed.
    for v_invite in
      select * from public.octotek_org_invites x
       where x.org_id = p_org and x.email = v_email and x.status = 'pending'
       for update
    loop
      if octotek_private.role_rank(v_invite.role) > a.rank then
        perform octotek_private.fail('role_not_allowed');
      end if;
      update public.octotek_org_invites
         set status = 'revoked', revoked_at = now(), updated_at = now()
       where id = v_invite.id;
      perform octotek_private.audit(p_org, a, 'invite.revoked', 'invite', v_invite.id::text,
        v_invite.email, jsonb_build_object('role', v_invite.role),
        jsonb_build_object('reason', 'member_reactivated'), p_context);
    end loop;
    if m.role <> 'guest' then
      perform octotek_private.require_free_seat(p_org);
    else
      perform octotek_private.require_free_guest_place(p_org);
    end if;
  end if;

  update public.octotek_org_members
     set status = p_status, updated_at = now()
   where org_id = p_org and user_id = p_user;
  perform octotek_private.audit(p_org, a,
    case p_status when 'active' then 'member.reactivated'
                  when 'suspended' then 'member.suspended'
                  else 'member.removed' end,
    'member', p_user::text, v_email,
    jsonb_build_object('status', m.status, 'role', m.role),
    jsonb_build_object('status', p_status), p_context);
  return octotek_private.member_json(p_org, p_user);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 10. Functions for signed-in people
-- ---------------------------------------------------------------------------------------------
-- Names and argument names are the contract with src/orgs/supabase-store.ts.

-- Also creates the caller's Personal space on first use. Personal first, then by name.
create or replace function public.octotek_my_orgs() returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.caller();
begin
  perform octotek_private.ensure_personal(a);
  return coalesce((
    select jsonb_agg(octotek_private.org_summary_json(o, m.role, m.is_primary_owner)
             order by (o.kind = 'personal') desc, lower(o.name), o.id)
      from public.octotek_org_members m
      join public.octotek_orgs o on o.id = m.org_id
     where m.user_id = a.id and m.status = 'active'), '[]'::jsonb);
end;
$$;

create or replace function public.octotek_org_get(p_org uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.caller();
  o public.octotek_orgs;
begin
  if p_org = a.id then
    perform octotek_private.ensure_personal(a);
  end if;
  a := octotek_private.user_actor(p_org);
  select * into o from public.octotek_orgs where id = p_org;
  return octotek_private.org_detail_json(o, a);
end;
$$;

-- Null when the address is unknown or the caller is not a member; the two look the same.
create or replace function public.octotek_org_get_by_slug(p_slug text) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.caller();
  o public.octotek_orgs;
begin
  select x.* into o
    from public.octotek_orgs x
    join public.octotek_org_members m on m.org_id = x.id
   where x.slug = lower(btrim(coalesce(p_slug, '')))
     and m.user_id = a.id and m.status = 'active';
  if not found then
    return null;
  end if;
  a := octotek_private.user_actor(o.id);
  return octotek_private.org_detail_json(o, a);
end;
$$;

create or replace function public.octotek_org_rename(
  p_org uuid,
  p_name text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
  v_name text := octotek_private.clean_name(p_name);
  o public.octotek_orgs;
begin
  if v_name is null then
    perform octotek_private.fail('invalid_request');
  end if;
  select * into o from public.octotek_orgs where id = p_org;
  if o.name <> v_name then
    perform octotek_private.audit(p_org, a, 'org.renamed', 'org', p_org::text, v_name,
      jsonb_build_object('name', o.name), jsonb_build_object('name', v_name), p_context);
    update public.octotek_orgs set name = v_name, updated_at = now() where id = p_org
      returning * into o;
  end if;
  return octotek_private.org_detail_json(o, a);
end;
$$;

create or replace function public.octotek_org_roster(p_org uuid) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_read(p_org, 0, true);
begin
  return octotek_private.roster_json(p_org, a.rank, a.id);
end;
$$;

create or replace function public.octotek_org_invite_create(
  p_org uuid,
  p_email text,
  p_role text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
begin
  return octotek_private.invite_create(p_org, a, p_email, p_role, p_token_hash, p_expires_at,
    false, p_context);
end;
$$;

create or replace function public.octotek_org_invite_resend(
  p_org uuid,
  p_invite uuid,
  p_token_hash text,
  p_expires_at timestamptz,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
begin
  return octotek_private.invite_resend(p_org, a, p_invite, p_token_hash, p_expires_at, p_context);
end;
$$;

create or replace function public.octotek_org_invite_revoke(
  p_org uuid,
  p_invite uuid,
  p_context jsonb default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
begin
  perform octotek_private.invite_revoke(p_org, a, p_invite, p_context);
end;
$$;

-- Single use and bound to the invited address: the caller's own confirmed sign-in email must
-- match. Creates the membership, or brings a removed one back with the invite's role.
create or replace function public.octotek_org_invite_accept(
  p_token_hash text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.caller();
  v_org uuid;
  v_confirmed boolean;
  o public.octotek_orgs;
  i public.octotek_org_invites;
  m public.octotek_org_members;
  v_is_member boolean;
  v_primary boolean;
begin
  select x.org_id into v_org from public.octotek_org_invites x where x.token_hash = p_token_hash;
  if not found then
    perform octotek_private.fail('invite_not_found');
  end if;
  select * into o from public.octotek_orgs where id = v_org for update;
  -- Read again under the lock: a resend or revoke may have won the race.
  select * into i from public.octotek_org_invites x
   where x.token_hash = p_token_hash and x.org_id = v_org
     and x.status = 'pending' and x.expires_at > now()
   for update;
  if not found then
    perform octotek_private.fail('invite_not_found');
  end if;
  select u.email_confirmed_at is not null into v_confirmed from auth.users u where u.id = a.id;
  if a.email is null or a.email <> i.email or not coalesce(v_confirmed, false) then
    perform octotek_private.fail('invite_email_mismatch');
  end if;
  if o.status <> 'active' then
    perform octotek_private.fail('org_suspended');
  end if;

  select * into m from public.octotek_org_members x
   where x.org_id = v_org and x.user_id = a.id
   for update;
  v_is_member := found;
  if v_is_member and m.status = 'suspended' then
    -- An invite is not a way around a suspension.
    perform octotek_private.fail('forbidden');
  end if;

  update public.octotek_org_invites
     set status = 'accepted', accepted_by = a.id, accepted_at = now(), updated_at = now()
   where id = i.id;

  if v_is_member and m.status = 'active' then
    -- Already in: the invite is used up and their role stays as it is.
    return octotek_private.org_summary_json(o, m.role, m.is_primary_owner);
  end if;

  v_primary := i.make_primary_owner and i.role = 'owner' and not exists (
    select 1 from public.octotek_org_members x where x.org_id = v_org and x.is_primary_owner);
  insert into public.octotek_org_members
      (org_id, user_id, role, is_primary_owner, status, provisioned_by, invited_by)
    values (v_org, a.id, i.role, v_primary, 'active', 'invite', i.invited_by)
    on conflict (org_id, user_id) do update
      set role = excluded.role, is_primary_owner = excluded.is_primary_owner, status = 'active',
          provisioned_by = 'invite', invited_by = excluded.invited_by, joined_at = now(),
          updated_at = now();

  perform octotek_private.audit(v_org, a, 'member.joined', 'member', a.id::text, a.email,
    null, jsonb_build_object('role', i.role, 'isPrimaryOwner', v_primary, 'inviteId', i.id),
    p_context);
  return octotek_private.org_summary_json(o, i.role, v_primary);
end;
$$;

create or replace function public.octotek_org_member_set_role(
  p_org uuid,
  p_user uuid,
  p_role text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
begin
  return octotek_private.member_set_role(p_org, a, p_user, p_role, p_context);
end;
$$;

create or replace function public.octotek_org_member_set_status(
  p_org uuid,
  p_user uuid,
  p_status text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
begin
  return octotek_private.member_set_status(p_org, a, p_user, p_status, p_context);
end;
$$;

-- The company keeps its data; the person loses access at once.
create or replace function public.octotek_org_leave(
  p_org uuid,
  p_context jsonb default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 0);
begin
  if a.is_primary then
    perform octotek_private.fail('primary_owner_protected');
  end if;
  if a.role = 'owner' and octotek_private.active_owner_count(p_org) <= 1 then
    perform octotek_private.fail('last_owner');
  end if;
  update public.octotek_org_members
     set status = 'removed', updated_at = now()
   where org_id = p_org and user_id = a.id;
  perform octotek_private.audit(p_org, a, 'member.left', 'member', a.id::text, a.email,
    jsonb_build_object('status', 'active', 'role', a.role),
    jsonb_build_object('status', 'removed'), p_context);
end;
$$;

-- Primary owner only (or any owner when the organization has lost its primary owner). The new
-- primary owner becomes an owner if they were not; the previous one stays an owner.
create or replace function public.octotek_org_transfer_primary(
  p_org uuid,
  p_user uuid,
  p_context jsonb default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 3);
  old_primary public.octotek_org_members;
  target public.octotek_org_members;
  v_old_email text;
  v_new_email text;
begin
  select * into old_primary from public.octotek_org_members x
   where x.org_id = p_org and x.is_primary_owner
   for update;
  if found and old_primary.user_id <> a.id then
    perform octotek_private.fail('forbidden');
  end if;
  select * into target from public.octotek_org_members x
   where x.org_id = p_org and x.user_id = p_user and x.status = 'active'
   for update;
  if not found then
    perform octotek_private.fail('member_not_found');
  end if;
  if target.is_primary_owner then
    perform octotek_private.fail('invalid_request');
  end if;
  if target.role = 'guest' then
    perform octotek_private.require_free_seat(p_org);
  end if;

  select lower(u.email) into v_old_email from auth.users u where u.id = old_primary.user_id;
  select lower(u.email) into v_new_email from auth.users u where u.id = p_user;
  update public.octotek_org_members
     set is_primary_owner = false, updated_at = now()
   where org_id = p_org and is_primary_owner;
  update public.octotek_org_members
     set role = 'owner', is_primary_owner = true, updated_at = now()
   where org_id = p_org and user_id = p_user;
  perform octotek_private.audit(p_org, a, 'owner.primary_transferred', 'member', p_user::text,
    v_new_email,
    jsonb_build_object('primaryOwner', v_old_email, 'role', target.role),
    jsonb_build_object('primaryOwner', v_new_email, 'role', 'owner'), p_context);
end;
$$;

create or replace function public.octotek_org_support_get(p_org uuid) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_read(p_org, 2, true);
begin
  return octotek_private.live_grant_json(p_org);
end;
$$;

-- 1, 7 or 28 days. Granting while one is live replaces it. At most 10 grants per organization
-- per 24 hours.
create or replace function public.octotek_org_support_grant(
  p_org uuid,
  p_hours integer,
  p_reason text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_previous timestamptz;
  g public.octotek_org_support_grants;
begin
  if p_hours is null or p_hours not in (24, 168, 672) or char_length(v_reason) > 500 then
    perform octotek_private.fail('invalid_request');
  end if;
  -- Line breaks and tabs are fine in a reason; other control, bidi and invisible characters
  -- could disguise it in the consoles and the log.
  if v_reason is not null
     and not octotek_private.is_plain_text(translate(v_reason, E'\n\r\t', '')) then
    perform octotek_private.fail('invalid_request');
  end if;
  -- Every grant adds a row for good: at most 10 per organization per 24 hours.
  if (select count(*) from public.octotek_org_support_grants x
       where x.org_id = p_org and x.expires_at > now()
         and x.created_at > now() - interval '24 hours') >= 10 then
    perform octotek_private.fail('rate_limited');
  end if;
  v_previous := octotek_private.support_until(p_org);
  update public.octotek_org_support_grants
     set revoked_at = now(), revoked_by = a.id
   where org_id = p_org and revoked_at is null and expires_at > now();
  insert into public.octotek_org_support_grants
      (org_id, granted_by, granted_by_email, reason, starts_at, expires_at)
    values (p_org, a.id, coalesce(a.email, ''), v_reason, now(),
            now() + make_interval(hours => p_hours))
    returning * into g;
  perform octotek_private.audit(p_org, a, 'support_access.granted', 'support_grant', g.id::text,
    'OctoTEK Support',
    case when v_previous is not null then jsonb_build_object('expiresAt', v_previous) end,
    jsonb_build_object('hours', p_hours, 'expiresAt', g.expires_at, 'reason', g.reason),
    p_context);
  return octotek_private.grant_json(g);
end;
$$;

-- Does nothing when support access is already off.
create or replace function public.octotek_org_support_revoke(
  p_org uuid,
  p_context jsonb default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2, true);
  v_previous timestamptz := octotek_private.support_until(p_org);
begin
  if v_previous is null then
    return;
  end if;
  update public.octotek_org_support_grants
     set revoked_at = now(), revoked_by = a.id
   where org_id = p_org and revoked_at is null and expires_at > now();
  perform octotek_private.audit(p_org, a, 'support_access.revoked', 'support_grant', null,
    'OctoTEK Support', jsonb_build_object('expiresAt', v_previous), null, p_context);
end;
$$;

-- Newest first; p_before_id pages backwards. Owners and admins.
create or replace function public.octotek_org_audit_list(
  p_org uuid,
  p_limit integer default 50,
  p_before_id bigint default null
) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_read(p_org, 2, false);
begin
  return octotek_private.audit_page_json(p_org, p_limit, p_before_id);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 11. Functions for the staff console (service role only)
-- ---------------------------------------------------------------------------------------------
-- Reads take no staff member (the console has already checked who is signed in). Every change
-- names the staff member, is checked against octotek_staff again, and is written to both the
-- company's audit log (actor type staff) and the platform log (octotek_admin_audit).

create or replace function octotek_private.staff_org_row(o public.octotek_orgs) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  usage jsonb := octotek_private.seat_usage(o.id);
  v_primary text;
  v_pending text;
begin
  select lower(u.email) into v_primary
    from public.octotek_org_members m
    join auth.users u on u.id = m.user_id
   where m.org_id = o.id and m.is_primary_owner;
  if v_primary is null then
    select i.email into v_pending
      from public.octotek_org_invites i
     where i.org_id = o.id and i.role = 'owner' and i.status = 'pending' and i.expires_at > now()
     order by i.make_primary_owner desc, i.created_at desc
     limit 1;
  end if;
  return jsonb_build_object(
    'id', o.id,
    'name', o.name,
    'slug', o.slug,
    'status', o.status,
    'planKey', o.plan_key,
    'planName', (select p.name from public.octotek_plans p where p.key = o.plan_key),
    'seatLimit', o.seat_limit,
    'seatsUsed', (usage ->> 'used')::integer,
    'members', (usage ->> 'members')::integer + (usage ->> 'guests')::integer,
    'primaryOwnerEmail', v_primary,
    'pendingOwnerEmail', v_pending,
    'supportAccessUntil', octotek_private.support_until(o.id),
    'createdAt', o.created_at);
end;
$$;

create or replace function octotek_private.staff_org_detail(p_org uuid) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select octotek_private.staff_org_row(o) || jsonb_build_object(
    'seats', octotek_private.seat_usage(o.id),
    'billingEmail', o.billing_email,
    'notes', o.notes,
    'limits', octotek_private.org_limits(o.id),
    'roster', case when octotek_private.support_until(o.id) is not null
                   then octotek_private.roster_json(o.id, 2, null)
                   else jsonb_build_object(
                     'members', '[]'::jsonb,
                     'invites', coalesce((
                       select jsonb_agg(octotek_private.invite_json(i) order by i.created_at desc, i.id)
                         from public.octotek_org_invites i
                        where i.org_id = o.id and i.invited_by_staff
                          and i.status = 'pending' and i.expires_at > now()), '[]'::jsonb))
              end,
    'supportGrant', octotek_private.live_grant_json(o.id),
    'recentAudit', case when octotek_private.support_until(o.id) is not null
                        then octotek_private.audit_page_json(o.id, 20, null)
                        else coalesce((
                          select jsonb_agg(octotek_private.audit_json(e) order by e.id desc)
                            from (select * from public.octotek_org_audit x
                                   where x.org_id = o.id and x.actor_type = 'staff'
                                   order by x.id desc limit 20) e), '[]'::jsonb)
                   end)
  from public.octotek_orgs o
  where o.id = p_org and o.kind = 'team'
$$;

create or replace function public.octotek_staff_plans() returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'key', p.key, 'name', p.name, 'kind', p.kind, 'limits', p.limits)
      order by p.sort, p.key), '[]'::jsonb)
    from public.octotek_plans p
   where p.active
$$;

-- One page of companies, newest first, matched on name, address part or an owner's email
-- (the address of an active owner, or of a pending owner invite). The match is a plain
-- "contains", ignoring case, so typed % and _ are matched as themselves. Written as three
-- separate lookups so that the email one can start from the companies' owners once there are
-- far more logins than companies.
create or replace function public.octotek_staff_orgs(
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_needle text := lower(btrim(left(coalesce(p_search, ''), 200)));
  v_total bigint;
  v_orgs jsonb;
begin
  with matched as (
    select o.id, o.created_at
      from public.octotek_orgs o
     where o.kind = 'team'
       and (v_needle = ''
            or strpos(lower(o.name), v_needle) > 0
            or strpos(o.slug, v_needle) > 0)
    union
    select o.id, o.created_at
      from public.octotek_orgs o
      join public.octotek_org_members m
        on m.org_id = o.id and m.status = 'active' and m.role = 'owner'
      join auth.users u on u.id = m.user_id
     where o.kind = 'team' and v_needle <> '' and strpos(lower(u.email), v_needle) > 0
    union
    select o.id, o.created_at
      from public.octotek_org_invites i
      join public.octotek_orgs o on o.id = i.org_id
     where o.kind = 'team' and v_needle <> ''
       and i.role = 'owner' and i.status = 'pending' and strpos(i.email, v_needle) > 0
  ),
  page as (
    select m.id from matched m
     order by m.created_at desc, m.id
     limit least(greatest(coalesce(p_limit, 50), 1), 200)
     offset greatest(coalesce(p_offset, 0), 0)
  )
  select (select count(*) from matched),
         coalesce((select jsonb_agg(octotek_private.staff_org_row(o) order by o.created_at desc, o.id)
                     from public.octotek_orgs o
                    where o.id in (select id from page)), '[]'::jsonb)
    into v_total, v_orgs;
  return jsonb_build_object('total', v_total, 'orgs', v_orgs);
end;
$$;

-- Null for an unknown id or a Personal space.
create or replace function public.octotek_staff_org(p_org uuid) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select octotek_private.staff_org_detail(p_org)
$$;

-- Creates a Team organization and its first owner invite in one step. The invite makes that
-- person primary owner when they accept.
create or replace function public.octotek_staff_org_create(
  p_staff_user uuid,
  p_staff_email text,
  p_name text,
  p_slug text,
  p_plan_key text,
  p_seat_limit integer,
  p_owner_email text,
  p_billing_email text,
  p_notes text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.staff_actor(p_staff_user, p_staff_email);
  v_name text := octotek_private.clean_name(p_name);
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_billing text := nullif(btrim(coalesce(p_billing_email, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  o public.octotek_orgs;
begin
  if v_billing is not null then
    v_billing := octotek_private.clean_email(v_billing);
    if v_billing is null then
      perform octotek_private.fail('invalid_request');
    end if;
  end if;
  if v_name is null
     or v_slug !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'
     or p_seat_limit is null or p_seat_limit not between 1 and 100000
     or char_length(v_notes) > 2000
     or not exists (select 1 from public.octotek_plans p
                     where p.key = p_plan_key and p.active and p.kind = 'team') then
    perform octotek_private.fail('invalid_request');
  end if;
  -- Addresses the service itself uses, or that would read as OctoTEK speaking.
  if v_slug in ('admin', 'api', 'app', 'join', 'login', 'company', 'octotek', 'pintella',
                'support', 'www', 'staff', 'personal', 'settings', 'new', 'static', 'assets') then
    perform octotek_private.fail('slug_taken');
  end if;

  begin
    insert into public.octotek_orgs
        (kind, name, slug, plan_key, seat_limit, billing_email, notes, created_by)
      values ('team', v_name, v_slug, p_plan_key, p_seat_limit, v_billing, v_notes, a.id)
      returning * into o;
  exception when unique_violation then
    perform octotek_private.fail('slug_taken');
  end;
  perform 1 from public.octotek_orgs where id = o.id for update;

  perform octotek_private.audit(o.id, a, 'org.created', 'org', o.id::text, o.name, null,
    jsonb_build_object('name', o.name, 'slug', o.slug, 'planKey', o.plan_key,
                       'seatLimit', o.seat_limit), p_context);
  a.role := 'owner';
  a.rank := 3;
  perform octotek_private.invite_create(o.id, a, p_owner_email, 'owner', p_token_hash,
    p_expires_at, true, p_context);
  perform octotek_private.staff_log(a, 'org.create', o.name || ' (' || o.slug || ')');
  return octotek_private.staff_org_detail(o.id);
end;
$$;

-- Partial update. p_changes holds only the keys to change: name, planKey, seatLimit,
-- billingEmail, notes. A key that is present with null clears billingEmail or notes; a key
-- that is absent leaves the value alone. Notes are staff only, so a change to them goes to the
-- platform log and not to the company's audit log.
create or replace function public.octotek_staff_org_update(
  p_staff_user uuid,
  p_staff_email text,
  p_org uuid,
  p_changes jsonb,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor :=
    octotek_private.begin_staff_change(p_staff_user, p_staff_email, p_org, false);
  o public.octotek_orgs;
  v_name text;
  v_plan text;
  v_seats numeric;
  v_billing text;
  v_notes text;
  v_done text[] := '{}';
begin
  select * into o from public.octotek_orgs where id = p_org;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or exists (
    select 1 from jsonb_object_keys(p_changes) k
     where k not in ('name', 'planKey', 'seatLimit', 'billingEmail', 'notes')
  ) then
    perform octotek_private.fail('invalid_request');
  end if;

  if p_changes ? 'name' then
    v_name := octotek_private.clean_name(p_changes ->> 'name');
    if jsonb_typeof(p_changes -> 'name') <> 'string' or v_name is null then
      perform octotek_private.fail('invalid_request');
    end if;
    if v_name <> o.name then
      perform octotek_private.audit(p_org, a, 'org.renamed', 'org', p_org::text, v_name,
        jsonb_build_object('name', o.name), jsonb_build_object('name', v_name), p_context);
      v_done := v_done || ('name: ' || v_name);
    end if;
  else
    v_name := o.name;
  end if;

  if p_changes ? 'planKey' then
    v_plan := p_changes ->> 'planKey';
    if jsonb_typeof(p_changes -> 'planKey') <> 'string' or not exists (
      select 1 from public.octotek_plans p where p.key = v_plan and p.active and p.kind = 'team'
    ) then
      perform octotek_private.fail('invalid_request');
    end if;
    if v_plan <> o.plan_key then
      perform octotek_private.audit(p_org, a, 'org.plan_changed', 'org', p_org::text, o.name,
        jsonb_build_object('planKey', o.plan_key), jsonb_build_object('planKey', v_plan),
        p_context);
      v_done := v_done || ('plan: ' || v_plan);
    end if;
  else
    v_plan := o.plan_key;
  end if;

  if p_changes ? 'seatLimit' then
    if jsonb_typeof(p_changes -> 'seatLimit') <> 'number' then
      perform octotek_private.fail('invalid_request');
    end if;
    v_seats := (p_changes ->> 'seatLimit')::numeric;
    if v_seats <> trunc(v_seats) or v_seats not between 1 and 100000 then
      perform octotek_private.fail('invalid_request');
    end if;
    if v_seats < (octotek_private.seat_usage(p_org) ->> 'used')::integer then
      perform octotek_private.fail('seats_below_usage');
    end if;
    if v_seats <> o.seat_limit then
      perform octotek_private.audit(p_org, a, 'org.seats_changed', 'org', p_org::text, o.name,
        jsonb_build_object('seatLimit', o.seat_limit), jsonb_build_object('seatLimit', v_seats),
        p_context);
      v_done := v_done || ('seats: ' || o.seat_limit || ' to ' || v_seats);
    end if;
  else
    v_seats := o.seat_limit;
  end if;

  if p_changes ? 'billingEmail' then
    if jsonb_typeof(p_changes -> 'billingEmail') = 'null' then
      v_billing := null;
    else
      v_billing := octotek_private.clean_email(p_changes ->> 'billingEmail');
      if jsonb_typeof(p_changes -> 'billingEmail') <> 'string' or v_billing is null then
        perform octotek_private.fail('invalid_request');
      end if;
    end if;
    if v_billing is distinct from o.billing_email then
      perform octotek_private.audit(p_org, a, 'org.billing_changed', 'org', p_org::text, o.name,
        jsonb_build_object('billingEmail', o.billing_email),
        jsonb_build_object('billingEmail', v_billing), p_context);
      v_done := v_done || 'billing email'::text;
    end if;
  else
    v_billing := o.billing_email;
  end if;

  if p_changes ? 'notes' then
    if jsonb_typeof(p_changes -> 'notes') = 'null' then
      v_notes := null;
    else
      v_notes := nullif(btrim(p_changes ->> 'notes'), '');
      if jsonb_typeof(p_changes -> 'notes') <> 'string' or char_length(v_notes) > 2000 then
        perform octotek_private.fail('invalid_request');
      end if;
    end if;
    if v_notes is distinct from o.notes then
      v_done := v_done || 'notes'::text;
    end if;
  else
    v_notes := o.notes;
  end if;

  if cardinality(v_done) > 0 then
    update public.octotek_orgs
       set name = v_name, plan_key = v_plan, seat_limit = v_seats::integer,
           billing_email = v_billing, notes = v_notes, updated_at = now()
     where id = p_org;
    perform octotek_private.staff_log(a, 'org.update',
      o.name || ' (' || o.slug || '): ' || array_to_string(v_done, ', '));
  end if;
  return octotek_private.staff_org_detail(p_org);
end;
$$;

-- Suspending blocks every change by the company's people; reads keep working so the console
-- can explain. Scheduling deletion records a date 30 days out; nothing is deleted here.
create or replace function public.octotek_staff_org_set_status(
  p_staff_user uuid,
  p_staff_email text,
  p_org uuid,
  p_status text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor :=
    octotek_private.begin_staff_change(p_staff_user, p_staff_email, p_org, false);
  o public.octotek_orgs;
begin
  if p_status is null or p_status not in ('active', 'suspended', 'scheduled_deletion') then
    perform octotek_private.fail('invalid_request');
  end if;
  select * into o from public.octotek_orgs where id = p_org;
  if o.status <> p_status then
    update public.octotek_orgs
       set status = p_status,
           delete_after = case when p_status = 'scheduled_deletion'
                               then now() + interval '30 days' end,
           updated_at = now()
     where id = p_org;
    perform octotek_private.audit(p_org, a, 'org.status_changed', 'org', p_org::text, o.name,
      jsonb_build_object('status', o.status), jsonb_build_object('status', p_status), p_context);
    perform octotek_private.staff_log(a, 'org.status',
      o.name || ' (' || o.slug || '): ' || o.status || ' to ' || p_status);
  end if;
  return octotek_private.staff_org_detail(p_org);
end;
$$;

-- A fresh owner invite. While the company has no active owner this needs no support access
-- (there is nobody to grant it) and replaces any earlier owner invite staff sent. Once the
-- company has an owner, staff need support access like for any other member action.
create or replace function public.octotek_staff_org_invite_owner(
  p_staff_user uuid,
  p_staff_email text,
  p_org uuid,
  p_email text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor :=
    octotek_private.begin_staff_change(p_staff_user, p_staff_email, p_org, false);
  o public.octotek_orgs;
  i public.octotek_org_invites;
  result jsonb;
begin
  select * into o from public.octotek_orgs where id = p_org;
  if octotek_private.active_owner_count(p_org) > 0 then
    if octotek_private.support_until(p_org) is null then
      perform octotek_private.fail('support_access_required');
    end if;
  else
    -- Staff act at admin level; the first owner's invite is the one exception.
    a.role := 'owner';
    a.rank := 3;
    for i in
      select * from public.octotek_org_invites x
       where x.org_id = p_org and x.status = 'pending' and x.role = 'owner' and x.invited_by_staff
       for update
    loop
      perform octotek_private.invite_revoke(p_org, a, i.id, p_context);
    end loop;
  end if;
  result := octotek_private.invite_create(p_org, a, p_email, 'owner', p_token_hash, p_expires_at,
    true, p_context);
  perform octotek_private.staff_log(a, 'org.invite_owner',
    o.name || ' (' || o.slug || '): ' || (result ->> 'email'));
  return result;
end;
$$;

-- The next three work only while the company has support access switched on, and follow the
-- same rules as the company's own owners: seats, last owner and primary owner still hold.
create or replace function public.octotek_staff_org_invite_member(
  p_staff_user uuid,
  p_staff_email text,
  p_org uuid,
  p_email text,
  p_role text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor :=
    octotek_private.begin_staff_change(p_staff_user, p_staff_email, p_org, true);
  o public.octotek_orgs;
  result jsonb;
begin
  select * into o from public.octotek_orgs where id = p_org;
  result := octotek_private.invite_create(p_org, a, p_email, p_role, p_token_hash, p_expires_at,
    false, p_context);
  perform octotek_private.staff_log(a, 'org.invite_member',
    o.name || ' (' || o.slug || '): ' || (result ->> 'email') || ' as ' || (result ->> 'role'));
  return result;
end;
$$;

create or replace function public.octotek_staff_org_member_set_role(
  p_staff_user uuid,
  p_staff_email text,
  p_org uuid,
  p_user uuid,
  p_role text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor :=
    octotek_private.begin_staff_change(p_staff_user, p_staff_email, p_org, true);
  o public.octotek_orgs;
  result jsonb;
begin
  select * into o from public.octotek_orgs where id = p_org;
  result := octotek_private.member_set_role(p_org, a, p_user, p_role, p_context);
  perform octotek_private.staff_log(a, 'org.member_role',
    o.name || ' (' || o.slug || '): ' || (result ->> 'email') || ' to ' || (result ->> 'role'));
  return result;
end;
$$;

create or replace function public.octotek_staff_org_member_set_status(
  p_staff_user uuid,
  p_staff_email text,
  p_org uuid,
  p_user uuid,
  p_status text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor :=
    octotek_private.begin_staff_change(p_staff_user, p_staff_email, p_org, true);
  o public.octotek_orgs;
  result jsonb;
begin
  select * into o from public.octotek_orgs where id = p_org;
  result := octotek_private.member_set_status(p_org, a, p_user, p_status, p_context);
  perform octotek_private.staff_log(a, 'org.member_status',
    o.name || ' (' || o.slug || '): ' || (result ->> 'email') || ' to ' || (result ->> 'status'));
  return result;
end;
$$;

-- What the join page shows before the visitor signs in. Null for an unknown link. The caller
-- already holds the link secret, so this tells them nothing the email did not.
create or replace function public.octotek_staff_invite_preview(p_token_hash text) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'orgName', o.name,
    'orgSlug', o.slug,
    'email', i.email,
    'role', i.role,
    'status', case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
    'expiresAt', i.expires_at)
  from public.octotek_org_invites i
  join public.octotek_orgs o on o.id = i.org_id
  where i.token_hash = p_token_hash
$$;

-- ---------------------------------------------------------------------------------------------
-- 12. Who may run what
-- ---------------------------------------------------------------------------------------------
-- Postgres lets everyone run a new function by default, and older Supabase projects also grant
-- new functions in `public` to anon and authenticated. So: take everything away from everyone,
-- then give each function to exactly one role. People functions go to `authenticated`, staff
-- functions to `service_role`, the three policy helpers to `authenticated`, and the rest of
-- octotek_private to nobody (the functions above run as the owner).
do $$
declare
  f record;
  people text[] := array[
    'octotek_my_orgs', 'octotek_org_get', 'octotek_org_get_by_slug', 'octotek_org_rename',
    'octotek_org_roster', 'octotek_org_invite_create', 'octotek_org_invite_resend',
    'octotek_org_invite_revoke', 'octotek_org_invite_accept', 'octotek_org_member_set_role',
    'octotek_org_member_set_status', 'octotek_org_leave', 'octotek_org_transfer_primary',
    'octotek_org_support_get', 'octotek_org_support_grant', 'octotek_org_support_revoke',
    'octotek_org_audit_list'];
  staff text[] := array[
    'octotek_staff_plans', 'octotek_staff_orgs', 'octotek_staff_org', 'octotek_staff_org_create',
    'octotek_staff_org_update', 'octotek_staff_org_set_status', 'octotek_staff_org_invite_owner',
    'octotek_staff_org_invite_member', 'octotek_staff_org_member_set_role',
    'octotek_staff_org_member_set_status', 'octotek_staff_invite_preview'];
  policy_helpers text[] := array['my_org_ids', 'my_directory_org_ids', 'my_admin_org_ids'];
begin
  for f in
    select p.oid::regprocedure as signature, n.nspname as schema_name, p.proname as name
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'octotek_private'
        or (n.nspname = 'public' and p.proname = any (people || staff))
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',
      f.signature);
    if f.schema_name = 'public' and f.name = any (people) then
      execute format('grant execute on function %s to authenticated', f.signature);
    elsif f.schema_name = 'public' then
      execute format('grant execute on function %s to service_role', f.signature);
    elsif f.name = any (policy_helpers) then
      execute format('grant execute on function %s to authenticated', f.signature);
    end if;
  end loop;
end;
$$;

commit;
