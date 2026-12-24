-- A stand-in for the parts of a Supabase project the migrations lean on, for the scratch
-- database only. Run by a superuser, before any migration. The cluster-wide roles are created
-- by global-setup.ts first (roles are shared by every database in the cluster).

-- Supabase Auth's schema: only the columns the migrations read.
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz,
  deleted_at timestamptz,
  banned_until timestamptz,
  email_confirmed_at timestamptz
);
create table auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null,
  identity_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz
);
create table auth.mfa_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  factor_type text not null,
  status text not null,
  created_at timestamptz not null default now()
);

-- The same definitions Supabase ships: the Data API puts the verified token claims in a setting.
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;
create function auth.role() returns text language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;

grant usage on schema auth to anon, authenticated, service_role, octotek_test_owner;
grant execute on all functions in schema auth to anon, authenticated, service_role, octotek_test_owner;
-- Supabase's `postgres` role, which owns everything the migrations create, can read the auth
-- tables and point foreign keys at them; it is not a superuser.
grant select, references on all tables in schema auth to octotek_test_owner;

grant usage on schema public to anon, authenticated, service_role;
-- Older Supabase projects hand every new table, function and sequence in `public` to the API
-- roles. Reproduced here so a migration that forgets to revoke fails the catalog checks.
alter default privileges for role octotek_test_owner in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role octotek_test_owner in schema public
  grant all on functions to anon, authenticated, service_role;
alter default privileges for role octotek_test_owner in schema public
  grant all on sequences to anon, authenticated, service_role;

-- Supabase keeps extensions in their own schema; `vector` is installed there by a superuser.
create schema extensions;
create extension vector with schema extensions;
grant usage on schema extensions to anon, authenticated, service_role, octotek_test_owner;

-- Where the suite records what existed before migration 0006, so the checks can find
-- everything 0006 added without a hand-kept list.
create schema octotek_test;
create table octotek_test.baseline (kind text not null, name text not null);
