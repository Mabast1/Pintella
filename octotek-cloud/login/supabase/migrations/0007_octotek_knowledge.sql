-- Organization knowledge: folders, files, access per folder or file, searchable passages.
-- Run once in the Supabase SQL editor after 0006. Safe to run again.
-- Design and API: octotek-cloud/knowledge/README.md. Refusal codes: knowledge/src/errors.ts.
--
-- How the pieces fit:
--   * Same rules as 0006: every row carries org_id, people can only read (row level security),
--     every change is a function that reads auth.uid(), and refusals are P0001 with a code.
--   * Each folder or file points at one access list: its own, or the nearest one above it. A
--     list links to the list above it (parent_list_id); a restricted list has no link. Someone
--     on a list is also on every list linked below it. There are no deny rules.
--   * Every passage carries its file's access list, so a search filters on one column and a
--     change of access applies on the very next search with nothing re-embedded.
--   * Owners and admins get no silent read access. They can manage any folder through these
--     functions, and each such action is written to the audit log as oversight.
--   * The knowledge service (service_role) only runs the octotek_kb_worker_* functions: it
--     stores passages for a file that a person uploaded, and never reads on a person's behalf.

begin;

-- ---------------------------------------------------------------------------------------------
-- 1. Schemas and the vector type
-- ---------------------------------------------------------------------------------------------
-- A schema of its own, so re-running 0006 (which resets every grant in octotek_private) cannot
-- take the policy helper below away from signed-in people.
create schema if not exists octotek_kb_private;
revoke all on schema octotek_kb_private from public, anon, authenticated, service_role;
grant usage on schema octotek_kb_private to authenticated;

create schema if not exists extensions;
create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------------------------

-- One row per place where access is set. item_id is the folder or file that owns the list.
create table if not exists public.octotek_kb_access_lists (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  parent_list_id uuid,
  item_id uuid,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, parent_list_id) references public.octotek_kb_access_lists (org_id, id),
  constraint octotek_kb_access_lists_not_own_parent check (parent_list_id <> id)
);
create index if not exists octotek_kb_access_lists_parent
  on public.octotek_kb_access_lists (org_id, parent_list_id);
create unique index if not exists octotek_kb_access_lists_item
  on public.octotek_kb_access_lists (item_id) where item_id is not null;

-- Who is on a list. level: 1 viewer, 2 editor, 3 manager. 'group' is reserved for stage 2.
create table if not exists public.octotek_kb_access_grants (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  list_id uuid not null,
  principal_type text not null check (principal_type in ('everyone', 'user', 'group')),
  principal_id uuid,
  level smallint not null check (level between 1 and 3),
  granted_by uuid,
  created_at timestamptz not null default now(),
  foreign key (org_id, list_id) references public.octotek_kb_access_lists (org_id, id)
    on delete cascade,
  constraint octotek_kb_access_grants_principal
    check ((principal_type = 'everyone') = (principal_id is null))
);
create unique index if not exists octotek_kb_access_grants_one
  on public.octotek_kb_access_grants
  (list_id, principal_type, coalesce(principal_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists octotek_kb_access_grants_principal
  on public.octotek_kb_access_grants (org_id, principal_type, principal_id);

-- One tree of departments (top level), folders and files.
create table if not exists public.octotek_kb_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  parent_id uuid,
  kind text not null check (kind in ('department', 'folder', 'file')),
  name text not null check (char_length(name) between 1 and 200),
  access_list_id uuid not null,
  has_own_list boolean not null default false,
  depth smallint not null check (depth between 0 and 10),
  status text not null default 'active' check (status in ('active', 'trashed')),
  trashed_at timestamptz,
  trashed_by uuid,
  trash_root_id uuid,
  current_version_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, parent_id) references public.octotek_kb_items (org_id, id),
  foreign key (org_id, access_list_id) references public.octotek_kb_access_lists (org_id, id),
  constraint octotek_kb_items_top check ((kind = 'department') = (parent_id is null)),
  constraint octotek_kb_items_trash check ((status = 'trashed') = (trash_root_id is not null))
);
create unique index if not exists octotek_kb_items_sibling_name
  on public.octotek_kb_items (org_id, coalesce(parent_id, org_id), lower(name))
  where status = 'active';
create index if not exists octotek_kb_items_parent
  on public.octotek_kb_items (org_id, parent_id, status);
create index if not exists octotek_kb_items_list
  on public.octotek_kb_items (org_id, access_list_id);
create index if not exists octotek_kb_items_trash_root
  on public.octotek_kb_items (org_id, trash_root_id) where trash_root_id is not null;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_constraint
                  where conname = 'octotek_kb_access_lists_item_fk') then
    alter table public.octotek_kb_access_lists
      add constraint octotek_kb_access_lists_item_fk
      foreign key (org_id, item_id) references public.octotek_kb_items (org_id, id)
      on delete cascade;
  end if;
end;
$$;

-- Every uploaded version of a file. The bytes live in object storage under storage_key.
create table if not exists public.octotek_kb_versions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  item_id uuid not null,
  version_no integer not null check (version_no >= 1),
  storage_key text not null unique,
  bytes bigint not null check (bytes between 1 and 26214400),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime text not null check (char_length(mime) <= 200),
  extension text not null,
  original_name text not null check (char_length(original_name) <= 200),
  status text not null default 'uploading'
    check (status in ('uploading', 'queued', 'processing', 'ready', 'failed', 'superseded')),
  error_code text check (char_length(error_code) <= 64),
  pages integer,
  chunk_count integer not null default 0,
  embedding_model text check (char_length(embedding_model) <= 64),
  attempts integer not null default 0,
  uploaded_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ready_at timestamptz,
  unique (org_id, id),
  unique (item_id, version_no),
  foreign key (org_id, item_id) references public.octotek_kb_items (org_id, id) on delete cascade
);
create index if not exists octotek_kb_versions_item
  on public.octotek_kb_versions (org_id, item_id, version_no desc);
create index if not exists octotek_kb_versions_status
  on public.octotek_kb_versions (status, updated_at);

-- Searchable passages. Split by organization so no index ever spans every tenant; a large
-- organization can later get a partition of its own. `live` is true only for the current
-- version of a file that is not in Trash, so a search needs no join to decide.
create table if not exists public.octotek_kb_chunks (
  org_id uuid not null,
  id uuid not null default gen_random_uuid(),
  item_id uuid not null,
  version_id uuid not null,
  access_list_id uuid not null,
  chunk_index integer not null check (chunk_index >= 0),
  section_index integer not null default 0 check (section_index >= 0),
  page_from integer,
  page_to integer,
  -- The file's name, kept here so a search for words in the name finds its passages.
  title text check (char_length(title) <= 200),
  heading text check (char_length(heading) <= 1000),
  content text not null check (char_length(content) between 1 and 12000),
  tokens integer,
  live boolean not null default false,
  embedding extensions.halfvec(1024),
  embedding_model text check (char_length(embedding_model) <= 64),
  tsv tsvector generated always as
    (setweight(to_tsvector('english'::regconfig,
       regexp_replace(regexp_replace(coalesce(title, ''), '\.[A-Za-z0-9]{1,5}$', ''),
                      '[._-]+', ' ', 'g')), 'A')
     || setweight(to_tsvector('english'::regconfig, coalesce(heading, '')), 'B')
     || setweight(to_tsvector('english'::regconfig, content), 'D')) stored,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, version_id, chunk_index),
  foreign key (org_id, item_id) references public.octotek_kb_items (org_id, id) on delete cascade,
  foreign key (org_id, version_id) references public.octotek_kb_versions (org_id, id)
    on delete cascade,
  foreign key (org_id, access_list_id) references public.octotek_kb_access_lists (org_id, id)
) partition by hash (org_id);

do $$
begin
  for n in 0..15 loop
    execute format(
      'create table if not exists public.octotek_kb_chunks_p%s partition of public.octotek_kb_chunks
         for values with (modulus 16, remainder %s)', lpad(n::text, 2, '0'), n);
  end loop;
end;
$$;
create index if not exists octotek_kb_chunks_list
  on public.octotek_kb_chunks (org_id, access_list_id) where live;
create index if not exists octotek_kb_chunks_item
  on public.octotek_kb_chunks (org_id, item_id);
create index if not exists octotek_kb_chunks_tsv
  on public.octotek_kb_chunks using gin (tsv);
create index if not exists octotek_kb_chunks_embedding
  on public.octotek_kb_chunks using hnsw (embedding extensions.halfvec_cosine_ops);

-- Running totals, so a limit check never counts rows.
create table if not exists public.octotek_kb_usage (
  org_id uuid primary key references public.octotek_orgs (id) on delete cascade,
  storage_bytes bigint not null default 0 check (storage_bytes >= 0),
  documents integer not null default 0 check (documents >= 0),
  chunks bigint not null default 0 check (chunks >= 0),
  updated_at timestamptz not null default now()
);

-- Who retrieved which documents. The question itself is never stored.
create table if not exists public.octotek_kb_retrievals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  at timestamptz not null default now(),
  user_id uuid not null,
  via text not null check (via in ('app', 'cli', 'agent', 'mcp', 'console')),
  kind text not null check (kind in ('search', 'read', 'download')),
  item_ids uuid[] not null default '{}',
  result_count integer not null default 0
);
create index if not exists octotek_kb_retrievals_org
  on public.octotek_kb_retrievals (org_id, at desc);
create index if not exists octotek_kb_retrievals_user
  on public.octotek_kb_retrievals (org_id, user_id, at desc);

-- Stored files waiting to be removed from object storage. No foreign key: the row must outlive
-- the file, the folder and the organization it came from.
create table if not exists public.octotek_kb_blob_deletes (
  storage_key text primary key,
  org_id uuid not null,
  queued_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- 3. Table privileges
-- ---------------------------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in
    select c.oid::regclass as name, c.relname
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname like 'octotek\_kb\_%'
  loop
    execute format('alter table %s enable row level security', t.name);
    execute format('revoke all on %s from public, anon, authenticated, service_role', t.name);
    -- Partitions are reached through their parent only.
    if t.relname !~ '^octotek_kb_chunks_p[0-9]+$' then
      execute format('grant select on %s to service_role', t.name);
    end if;
  end loop;
end;
$$;

grant select on public.octotek_kb_access_lists, public.octotek_kb_access_grants,
  public.octotek_kb_items, public.octotek_kb_usage to authenticated;
grant select (id, org_id, item_id, version_no, bytes, sha256, mime, extension, original_name,
              status, error_code, pages, chunk_count, uploaded_by, created_at, updated_at, ready_at)
  on public.octotek_kb_versions to authenticated;
grant select (org_id, id, item_id, version_id, access_list_id, chunk_index, section_index,
              page_from, page_to, heading, content, tokens, live, created_at)
  on public.octotek_kb_chunks to authenticated;
grant select on public.octotek_kb_retrievals to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. Access resolution and read policies
-- ---------------------------------------------------------------------------------------------

-- Every list p_user is on in their organizations (or in p_org alone), at p_min_level or above:
-- lists that name them or everyone, and every list linked below those. Guests are never part
-- of "everyone". Membership is read live, so removing someone applies on their next request.
create or replace function octotek_kb_private.lists_for(
  p_user uuid,
  p_org uuid,
  p_min_level integer
) returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  with recursive me as (
    select m.org_id, m.role
      from public.octotek_org_members m
     where m.user_id = p_user and m.status = 'active'
       and (p_org is null or m.org_id = p_org)
  ),
  walk (org_id, list_id, level) as (
    select g.org_id, g.list_id, g.level
      from public.octotek_kb_access_grants g
      join me on me.org_id = g.org_id
     where (g.principal_type = 'user' and g.principal_id = p_user)
        or (g.principal_type = 'everyone' and me.role <> 'guest')
    union
    select l.org_id, l.id, w.level
      from public.octotek_kb_access_lists l
      join walk w on w.org_id = l.org_id and l.parent_list_id = w.list_id
  )
  select w.list_id from walk w group by w.list_id having max(w.level) >= p_min_level
$$;

-- The one helper policies call. Viewer level, across the caller's organizations.
create or replace function octotek_kb_private.my_list_ids() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select octotek_kb_private.lists_for((select auth.uid()), null, 1)
$$;

-- p_user's level on one list: the highest grant on it or on any list it links up to.
create or replace function octotek_kb_private.level_on(
  p_org uuid,
  p_user uuid,
  p_guest boolean,
  p_list uuid
) returns integer
language sql stable security definer
set search_path = ''
as $$
  with recursive up (id, parent) as (
    select l.id, l.parent_list_id
      from public.octotek_kb_access_lists l
     where l.org_id = p_org and l.id = p_list
    union
    select l.id, l.parent_list_id
      from public.octotek_kb_access_lists l
      join up on up.parent = l.id
     where l.org_id = p_org
  )
  select coalesce(max(g.level), 0)::integer
    from public.octotek_kb_access_grants g
    join up on up.id = g.list_id
   where g.org_id = p_org
     and ((g.principal_type = 'user' and g.principal_id = p_user)
       or (g.principal_type = 'everyone' and not p_guest))
$$;

drop policy if exists "kb items: readers" on public.octotek_kb_items;
create policy "kb items: readers" on public.octotek_kb_items
  for select to authenticated
  using (access_list_id = any (array(select octotek_kb_private.my_list_ids())));

drop policy if exists "kb lists: readers" on public.octotek_kb_access_lists;
create policy "kb lists: readers" on public.octotek_kb_access_lists
  for select to authenticated
  using (id = any (array(select octotek_kb_private.my_list_ids())));

drop policy if exists "kb grants: readers" on public.octotek_kb_access_grants;
create policy "kb grants: readers" on public.octotek_kb_access_grants
  for select to authenticated
  using (list_id = any (array(select octotek_kb_private.my_list_ids())));

-- Through the items policy: a version is visible when its file is.
drop policy if exists "kb versions: readers" on public.octotek_kb_versions;
create policy "kb versions: readers" on public.octotek_kb_versions
  for select to authenticated
  using (exists (select 1 from public.octotek_kb_items i
                  where i.org_id = octotek_kb_versions.org_id
                    and i.id = octotek_kb_versions.item_id));

drop policy if exists "kb chunks: readers" on public.octotek_kb_chunks;
create policy "kb chunks: readers" on public.octotek_kb_chunks
  for select to authenticated
  using (live and access_list_id = any (array(select octotek_kb_private.my_list_ids())));

drop policy if exists "kb usage: members" on public.octotek_kb_usage;
create policy "kb usage: members" on public.octotek_kb_usage
  for select to authenticated
  using (org_id = any (array(select octotek_private.my_directory_org_ids())));

drop policy if exists "kb retrievals: own or admins" on public.octotek_kb_retrievals;
create policy "kb retrievals: own or admins" on public.octotek_kb_retrievals
  for select to authenticated
  using (
    (user_id = (select auth.uid())
      and org_id = any (array(select octotek_private.my_org_ids())))
    or org_id = any (array(select octotek_private.my_admin_org_ids()))
  );

-- ---------------------------------------------------------------------------------------------
-- 5. Triggers
-- ---------------------------------------------------------------------------------------------

-- Whatever removes a version (delete forever, a cascade from the folder or the organization),
-- its stored file is queued for removal.
create or replace function octotek_kb_private.queue_blob_delete() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.octotek_kb_blob_deletes (storage_key, org_id)
    values (old.storage_key, old.org_id)
    on conflict (storage_key) do nothing;
  return old;
end;
$$;

drop trigger if exists octotek_kb_versions_blob on public.octotek_kb_versions;
create trigger octotek_kb_versions_blob
  after delete on public.octotek_kb_versions
  for each row execute function octotek_kb_private.queue_blob_delete();

-- ---------------------------------------------------------------------------------------------
-- 6. Shared internals
-- ---------------------------------------------------------------------------------------------

create or replace function octotek_kb_private.level_name(p_level integer) returns text
language sql immutable
set search_path = ''
as $$
  select case p_level when 3 then 'manager' when 2 then 'editor' when 1 then 'viewer' end
$$;

create or replace function octotek_kb_private.level_rank(p_level text) returns integer
language sql immutable
set search_path = ''
as $$
  select case p_level when 'manager' then 3 when 'editor' then 2 when 'viewer' then 1 end
$$;

-- A folder or file name: trimmed, single spaces, no path separators or disguised characters.
create or replace function octotek_kb_private.clean_item_name(p_name text) returns text
language sql immutable
set search_path = ''
as $$
  select case
    when char_length(n) between 1 and 200
     and octotek_private.is_plain_text(n)
     and n !~ '[/\\]'
     and n not in ('.', '..')
    then n end
  from (select case when char_length(p_name) <= 800
                     then regexp_replace(btrim(p_name), '\s+', ' ', 'g') end as n) x
$$;

-- The lower-cased extension when it is a type the service can read, else null.
create or replace function octotek_kb_private.file_extension(p_name text) returns text
language sql immutable
set search_path = ''
as $$
  select case when e in ('pdf', 'docx', 'pptx', 'xlsx', 'csv', 'html', 'htm', 'md', 'markdown', 'txt')
              then e end
  from (select lower(substring(p_name from '\.([A-Za-z0-9]{1,10})$')) as e) x
$$;

-- The start of every knowledge call: who is asking, as a member of p_org. A person's own id
-- names their Personal space, created on first use. Outsiders get org_not_found.
create or replace function octotek_kb_private.enter(
  p_org uuid,
  p_write boolean
) returns octotek_private.actor
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.caller();
  v_status text;
begin
  if p_org is null then
    perform octotek_private.fail('invalid_request');
  end if;
  if p_org = a.id then
    perform octotek_private.ensure_personal(a);
  end if;
  a := octotek_private.user_actor(p_org);
  if p_write then
    select o.status into v_status from public.octotek_orgs o where o.id = p_org;
    if v_status <> 'active' then
      perform octotek_private.fail('org_suspended');
    end if;
    insert into public.octotek_kb_usage (org_id) values (p_org) on conflict (org_id) do nothing;
  end if;
  return a;
end;
$$;

create or replace function octotek_kb_private.is_personal(p_org uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select o.kind = 'personal' from public.octotek_orgs o where o.id = p_org), false)
$$;

-- Owners and admins of a team may manage any folder; each use is logged as oversight.
create or replace function octotek_kb_private.can_oversee(
  p_org uuid,
  a octotek_private.actor
) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select a.rank >= 2 and not octotek_kb_private.is_personal(p_org)
$$;

-- One item, for someone who needs p_min_level on it. Someone with no access at all gets
-- item_not_found, so the existence of a folder is never revealed. `oversight` is true when
-- the caller got in as an owner or admin and not through the access list.
create or replace function octotek_kb_private.open_item(
  p_org uuid,
  a octotek_private.actor,
  p_item uuid,
  p_min_level integer,
  p_oversight_ok boolean,
  p_lock boolean,
  out item public.octotek_kb_items,
  out level integer,
  out oversight boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_lock then
    select * into item from public.octotek_kb_items i
     where i.org_id = p_org and i.id = p_item for update;
  else
    select * into item from public.octotek_kb_items i
     where i.org_id = p_org and i.id = p_item;
  end if;
  if item.id is null then
    perform octotek_private.fail('item_not_found');
  end if;
  level := octotek_kb_private.level_on(p_org, a.id, a.role = 'guest', item.access_list_id);
  oversight := false;
  if level < p_min_level then
    if p_oversight_ok and octotek_kb_private.can_oversee(p_org, a) then
      oversight := true;
    elsif level < 1 then
      perform octotek_private.fail('item_not_found');
    else
      perform octotek_private.fail('forbidden');
    end if;
  end if;
end;
$$;

-- An item and everything under it.
create or replace function octotek_kb_private.subtree(p_org uuid, p_item uuid)
returns setof public.octotek_kb_items
language sql stable security definer
set search_path = ''
as $$
  with recursive tree as (
    select i.* from public.octotek_kb_items i where i.org_id = p_org and i.id = p_item
    union all
    select c.* from public.octotek_kb_items c
      join tree t on c.org_id = p_org and c.parent_id = t.id
  )
  select * from tree
$$;

-- Points everything under p_item that used p_old at p_new: folders and files that inherit,
-- lists that link up, and passages.
create or replace function octotek_kb_private.repoint(
  p_org uuid,
  p_item uuid,
  p_old uuid,
  p_new uuid
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := array(select s.id from octotek_kb_private.subtree(p_org, p_item) s);
begin
  if p_old = p_new then
    return;
  end if;
  update public.octotek_kb_items i
     set access_list_id = p_new
   where i.org_id = p_org and i.id = any (v_ids) and i.access_list_id = p_old;
  update public.octotek_kb_access_lists l
     set parent_list_id = p_new
   where l.org_id = p_org and l.item_id = any (v_ids) and l.parent_list_id = p_old
     and l.id <> p_new;
  update public.octotek_kb_chunks c
     set access_list_id = p_new
   where c.org_id = p_org and c.item_id = any (v_ids) and c.access_list_id = p_old;
end;
$$;

-- Gives p_item a list of its own that links to the list it used until now. Nobody gains or
-- loses access by this alone.
create or replace function octotek_kb_private.ensure_own_list(
  p_org uuid,
  p_item public.octotek_kb_items
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new uuid;
begin
  if p_item.has_own_list then
    return p_item.access_list_id;
  end if;
  insert into public.octotek_kb_access_lists (org_id, parent_list_id, item_id)
    values (p_org, p_item.access_list_id, p_item.id)
    returning id into v_new;
  perform octotek_kb_private.repoint(p_org, p_item.id, p_item.access_list_id, v_new);
  update public.octotek_kb_items i
     set access_list_id = v_new, has_own_list = true, updated_at = now()
   where i.org_id = p_org and i.id = p_item.id;
  return v_new;
end;
$$;

-- Everyone on a list, with where each entry comes from: the list itself or one it links up to.
create or replace function octotek_kb_private.audience_json(
  p_org uuid,
  p_list uuid
) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with recursive up (id, parent, hops) as (
    select l.id, l.parent_list_id, 0
      from public.octotek_kb_access_lists l
     where l.org_id = p_org and l.id = p_list
    union all
    select l.id, l.parent_list_id, up.hops + 1
      from public.octotek_kb_access_lists l
      join up on up.parent = l.id
     where l.org_id = p_org and up.hops < 32
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'principalType', g.principal_type,
      'principalId', g.principal_id,
      'email', (select lower(u.email) from auth.users u where u.id = g.principal_id),
      'level', octotek_kb_private.level_name(g.level),
      'inherited', up.hops > 0,
      'fromItemId', l.item_id,
      'fromItemName', (select i.name from public.octotek_kb_items i where i.id = l.item_id)
    ) order by up.hops, g.principal_type, g.created_at), '[]'::jsonb)
    from up
    join public.octotek_kb_access_lists l on l.id = up.id
    join public.octotek_kb_access_grants g on g.org_id = p_org and g.list_id = up.id
$$;

-- 'restricted' (own list, no link up), 'shared' (own list that also inherits) or 'inherited'.
create or replace function octotek_kb_private.access_mode(i public.octotek_kb_items) returns text
language sql stable security definer
set search_path = ''
as $$
  select case
    when not i.has_own_list then 'inherited'
    when (select l.parent_list_id from public.octotek_kb_access_lists l
           where l.id = i.access_list_id) is null then 'restricted'
    else 'shared' end
$$;

create or replace function octotek_kb_private.version_json(v public.octotek_kb_versions)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', v.id,
    'itemId', v.item_id,
    'versionNo', v.version_no,
    'bytes', v.bytes,
    'mime', v.mime,
    'extension', v.extension,
    'originalName', v.original_name,
    'status', v.status,
    'errorCode', v.error_code,
    'pages', v.pages,
    'chunkCount', v.chunk_count,
    'uploadedBy', v.uploaded_by,
    'createdAt', v.created_at,
    'readyAt', v.ready_at)
$$;

create or replace function octotek_kb_private.item_json(
  i public.octotek_kb_items,
  p_level integer
) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', i.id,
    'orgId', i.org_id,
    'parentId', i.parent_id,
    'kind', i.kind,
    'name', i.name,
    'level', octotek_kb_private.level_name(p_level),
    'access', octotek_kb_private.access_mode(i),
    'open', exists (select 1 from public.octotek_kb_access_grants g
                     where g.list_id = i.access_list_id and g.principal_type = 'everyone'),
    'status', i.status,
    'trashedAt', i.trashed_at,
    'createdAt', i.created_at,
    'updatedAt', i.updated_at,
    'file', case when i.kind = 'file' then (
      select octotek_kb_private.version_json(v)
        from public.octotek_kb_versions v
       where v.org_id = i.org_id and v.item_id = i.id
       order by v.version_no desc limit 1) end,
    'currentVersionId', i.current_version_id)
$$;

-- Names from the top down to p_item's parent. A name the reader cannot see is left out, so a
-- path never reveals a folder they have no access to.
create or replace function octotek_kb_private.visible_path(
  p_org uuid,
  p_item uuid,
  p_lists uuid[]
) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with recursive up (id, parent_id, name, access_list_id, hops) as (
    select i.id, i.parent_id, i.name, i.access_list_id, 0
      from public.octotek_kb_items i where i.org_id = p_org and i.id = p_item
    union all
    select i.id, i.parent_id, i.name, i.access_list_id, up.hops + 1
      from public.octotek_kb_items i
      join up on up.parent_id = i.id
     where i.org_id = p_org and up.hops < 16
  )
  select coalesce(jsonb_agg(up.name order by up.hops desc), '[]'::jsonb)
    from up
   where up.hops > 0 and up.access_list_id = any (p_lists)
$$;

create or replace function octotek_kb_private.log_retrieval(
  p_org uuid,
  p_user uuid,
  p_via text,
  p_kind text,
  p_items uuid[]
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recent integer;
begin
  if p_via is null or p_via not in ('app', 'cli', 'agent', 'mcp', 'console') then
    perform octotek_private.fail('invalid_request');
  end if;
  -- 120 retrievals a minute per person per organization.
  select count(*) into v_recent
    from (select 1 from public.octotek_kb_retrievals r
           where r.org_id = p_org and r.user_id = p_user
             and r.at > now() - interval '1 minute'
           limit 120) x;
  if v_recent >= 120 then
    perform octotek_private.fail('rate_limited');
  end if;
  insert into public.octotek_kb_retrievals (org_id, user_id, via, kind, item_ids, result_count)
    values (p_org, p_user, p_via, p_kind, coalesce(p_items, '{}'), coalesce(cardinality(p_items), 0));
end;
$$;

-- Marks passages live or not for the files under p_item, after Trash or a restore.
create or replace function octotek_kb_private.sync_live(p_org uuid, p_ids uuid[]) returns void
language sql
security definer
set search_path = ''
as $$
  update public.octotek_kb_chunks c
     set live = (i.status = 'active' and c.version_id = i.current_version_id)
    from public.octotek_kb_items i
   where c.org_id = p_org and c.item_id = any (p_ids)
     and i.org_id = p_org and i.id = c.item_id
     and c.live is distinct from (i.status = 'active' and c.version_id = i.current_version_id)
$$;

-- Removes an upload that never arrived: gives its reserved space back and, when it was the
-- file's only version, removes the file too.
create or replace function octotek_kb_private.drop_upload(v public.octotek_kb_versions)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.octotek_kb_versions x where x.id = v.id;
  update public.octotek_kb_usage u
     set storage_bytes = greatest(u.storage_bytes - v.bytes, 0), updated_at = now()
   where u.org_id = v.org_id;
  if not exists (select 1 from public.octotek_kb_versions x
                  where x.org_id = v.org_id and x.item_id = v.item_id) then
    delete from public.octotek_kb_items i
     where i.org_id = v.org_id and i.id = v.item_id and i.kind = 'file';
    if found then
      update public.octotek_kb_usage u
         set documents = greatest(u.documents - 1, 0), updated_at = now()
       where u.org_id = v.org_id;
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 7. For people: browsing
-- ---------------------------------------------------------------------------------------------

-- The folders and files directly under p_parent (null: the departments). With p_oversight an
-- owner or admin sees everything there, and the look is logged.
create or replace function public.octotek_kb_children(
  p_org uuid,
  p_parent uuid default null,
  p_oversight boolean default false,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  v_guest boolean := a.role = 'guest';
  v_all boolean := false;
  v_parent record;
  v_lists uuid[];
  v_result jsonb;
begin
  if coalesce(p_oversight, false) then
    if not octotek_kb_private.can_oversee(p_org, a) then
      perform octotek_private.fail('forbidden');
    end if;
    v_all := true;
    perform octotek_private.audit(p_org, a, 'kb.oversight_viewed', 'kb_item',
      p_parent::text, null, null, null, p_context);
  end if;
  if p_parent is not null then
    select * into v_parent
      from octotek_kb_private.open_item(p_org, a, p_parent, 1, v_all, false);
    if (v_parent.item).kind = 'file' then
      perform octotek_private.fail('not_a_folder');
    end if;
  end if;
  v_lists := array(select octotek_kb_private.lists_for(a.id, p_org, 1));
  select coalesce(jsonb_agg(octotek_kb_private.item_json(
             i, octotek_kb_private.level_on(p_org, a.id, v_guest, i.access_list_id))
           order by (i.kind = 'file'), lower(i.name)), '[]'::jsonb)
    into v_result
    from public.octotek_kb_items i
   where i.org_id = p_org
     and i.parent_id is not distinct from p_parent
     and i.status = 'active'
     and (v_all or i.access_list_id = any (v_lists));
  return jsonb_build_object('items', v_result);
end;
$$;

-- The Trash: what was put there, wherever it lived, and only what the person may see. A
-- trashed folder is one row; its contents come back with it.
create or replace function public.octotek_kb_trash_list(p_org uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  v_guest boolean := a.role = 'guest';
  v_lists uuid[] := array(select octotek_kb_private.lists_for(a.id, p_org, 1));
  v_result jsonb;
begin
  select coalesce(jsonb_agg(octotek_kb_private.item_json(
             i, octotek_kb_private.level_on(p_org, a.id, v_guest, i.access_list_id))
           order by i.trashed_at desc, lower(i.name)), '[]'::jsonb)
    into v_result
    from public.octotek_kb_items i
   where i.org_id = p_org and i.status = 'trashed' and i.trash_root_id = i.id
     and i.access_list_id = any (v_lists);
  return jsonb_build_object('items', v_result);
end;
$$;

-- Items someone can open whose folder they cannot: shown under "Shared with me".
create or replace function public.octotek_kb_shared_with_me(p_org uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  v_guest boolean := a.role = 'guest';
  v_lists uuid[] := array(select octotek_kb_private.lists_for(a.id, p_org, 1));
  v_result jsonb;
begin
  select coalesce(jsonb_agg(octotek_kb_private.item_json(
             i, octotek_kb_private.level_on(p_org, a.id, v_guest, i.access_list_id))
           order by lower(i.name)), '[]'::jsonb)
    into v_result
    from public.octotek_kb_items i
    join public.octotek_kb_items p on p.org_id = i.org_id and p.id = i.parent_id
   where i.org_id = p_org and i.status = 'active'
     and i.access_list_id = any (v_lists)
     and not (p.access_list_id = any (v_lists));
  return jsonb_build_object('items', v_result);
end;
$$;

create or replace function public.octotek_kb_item_get(p_org uuid, p_item uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  r record;
  v_lists uuid[];
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 1, false, false);
  v_lists := array(select octotek_kb_private.lists_for(a.id, p_org, 1));
  return octotek_kb_private.item_json(r.item, r.level)
    || jsonb_build_object('path', octotek_kb_private.visible_path(p_org, p_item, v_lists));
end;
$$;

create or replace function public.octotek_kb_usage_get(p_org uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  u public.octotek_kb_usage;
  v_limits jsonb := octotek_private.org_limits(p_org);
begin
  if a.role = 'guest' then
    perform octotek_private.fail('forbidden');
  end if;
  select * into u from public.octotek_kb_usage where org_id = p_org;
  return jsonb_build_object(
    'storageBytes', coalesce(u.storage_bytes, 0),
    'documents', coalesce(u.documents, 0),
    'passages', coalesce(u.chunks, 0),
    'storageLimitBytes', v_limits -> 'storage_bytes',
    'documentLimit', v_limits -> 'documents',
    'maxFileBytes', 26214400);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 8. For people: folders, moving, Trash
-- ---------------------------------------------------------------------------------------------

-- A department (no parent: owners and admins only) or a folder (Editor on the parent). A
-- department starts with its creator as Manager and, when p_open, everyone as Viewer.
create or replace function public.octotek_kb_folder_create(
  p_org uuid,
  p_parent uuid,
  p_name text,
  p_open boolean default true,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  v_name text := octotek_kb_private.clean_item_name(p_name);
  v_personal boolean := octotek_kb_private.is_personal(p_org);
  r record;
  v_list uuid;
  v_item public.octotek_kb_items;
  v_level integer;
begin
  if v_name is null then
    perform octotek_private.fail('invalid_request');
  end if;
  if p_parent is null then
    if a.rank < 2 then
      perform octotek_private.fail('forbidden');
    end if;
    insert into public.octotek_kb_access_lists (org_id) values (p_org) returning id into v_list;
    insert into public.octotek_kb_access_grants (org_id, list_id, principal_type, principal_id,
                                                level, granted_by)
      values (p_org, v_list, 'user', a.id, 3, a.id);
    if coalesce(p_open, true) and not v_personal then
      insert into public.octotek_kb_access_grants (org_id, list_id, principal_type, level,
                                                  granted_by)
        values (p_org, v_list, 'everyone', 1, a.id);
    end if;
    begin
      insert into public.octotek_kb_items (org_id, parent_id, kind, name, access_list_id,
                                          has_own_list, depth, created_by)
        values (p_org, null, 'department', v_name, v_list, true, 0, a.id)
        returning * into v_item;
    exception when unique_violation then
      perform octotek_private.fail('name_taken');
    end;
    update public.octotek_kb_access_lists set item_id = v_item.id where id = v_list;
    v_level := 3;
  else
    select * into r from octotek_kb_private.open_item(p_org, a, p_parent, 2, true, true);
    if (r.item).kind = 'file' then
      perform octotek_private.fail('not_a_folder');
    end if;
    if (r.item).status <> 'active' then
      perform octotek_private.fail('item_not_found');
    end if;
    if (r.item).depth >= 10 then
      perform octotek_private.fail('too_deep');
    end if;
    begin
      insert into public.octotek_kb_items (org_id, parent_id, kind, name, access_list_id,
                                          depth, created_by)
        values (p_org, p_parent, 'folder', v_name, (r.item).access_list_id,
                (r.item).depth + 1, a.id)
        returning * into v_item;
    exception when unique_violation then
      perform octotek_private.fail('name_taken');
    end;
    v_level := r.level;
  end if;
  perform octotek_private.audit(p_org, a,
    case when p_parent is null then 'kb.department_created' else 'kb.folder_created' end,
    'kb_item', v_item.id::text, v_name, null,
    jsonb_build_object('parentId', p_parent, 'open', p_parent is null and coalesce(p_open, true)),
    p_context);
  return octotek_kb_private.item_json(v_item, v_level);
end;
$$;

create or replace function public.octotek_kb_item_rename(
  p_org uuid,
  p_item uuid,
  p_name text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  v_name text := octotek_kb_private.clean_item_name(p_name);
  r record;
  v_item public.octotek_kb_items;
begin
  if v_name is null then
    perform octotek_private.fail('invalid_request');
  end if;
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 2, true, true);
  v_item := r.item;
  if v_item.kind = 'department' and r.level < 3 and not octotek_kb_private.can_oversee(p_org, a) then
    perform octotek_private.fail('forbidden');
  end if;
  if v_item.kind = 'file'
     and octotek_kb_private.file_extension(v_name)
         is distinct from octotek_kb_private.file_extension(v_item.name) then
    perform octotek_private.fail('unsupported_type');
  end if;
  if v_item.name <> v_name then
    begin
      update public.octotek_kb_items set name = v_name, updated_at = now()
       where org_id = p_org and id = p_item returning * into v_item;
    exception when unique_violation then
      perform octotek_private.fail('name_taken');
    end;
    if v_item.kind = 'file' then
      update public.octotek_kb_chunks set title = v_name
       where org_id = p_org and item_id = p_item;
    end if;
    perform octotek_private.audit(p_org, a, 'kb.item_renamed', 'kb_item', p_item::text, v_name,
      jsonb_build_object('name', (r.item).name),
      jsonb_build_object('name', v_name, 'oversight', r.oversight), p_context);
  end if;
  return octotek_kb_private.item_json(v_item, r.level);
end;
$$;

-- Moves a folder or file. When the move changes who can see it, the caller needs Manager on
-- it, and p_dry_run shows both audiences without moving anything.
create or replace function public.octotek_kb_item_move(
  p_org uuid,
  p_item uuid,
  p_new_parent uuid,
  p_dry_run boolean default false,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  r record;
  d record;
  v_item public.octotek_kb_items;
  v_dest public.octotek_kb_items;
  v_old_link uuid;
  v_changes boolean;
  v_shift integer;
  v_deepest integer;
  v_before jsonb;
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 2, true, true);
  v_item := r.item;
  if v_item.kind = 'department' or p_new_parent is null then
    perform octotek_private.fail('invalid_request');
  end if;
  select * into d from octotek_kb_private.open_item(p_org, a, p_new_parent, 2, true, true);
  v_dest := d.item;
  if v_dest.kind = 'file' then
    perform octotek_private.fail('not_a_folder');
  end if;
  if v_item.status <> 'active' or v_dest.status <> 'active' then
    perform octotek_private.fail('item_not_found');
  end if;
  if exists (select 1 from octotek_kb_private.subtree(p_org, p_item) s where s.id = p_new_parent) then
    perform octotek_private.fail('invalid_request');
  end if;
  v_shift := v_dest.depth + 1 - v_item.depth;
  select max(s.depth) into v_deepest from octotek_kb_private.subtree(p_org, p_item) s;
  if v_deepest + v_shift > 10 then
    perform octotek_private.fail('too_deep');
  end if;

  -- The list this item inherits through: its own list's link, or the list it points at.
  if v_item.has_own_list then
    select l.parent_list_id into v_old_link
      from public.octotek_kb_access_lists l where l.id = v_item.access_list_id;
    v_changes := v_old_link is not null and v_old_link <> v_dest.access_list_id;
  else
    v_old_link := v_item.access_list_id;
    v_changes := v_old_link <> v_dest.access_list_id;
  end if;
  v_before := octotek_kb_private.audience_json(p_org, v_item.access_list_id);
  if v_changes and r.level < 3 and not octotek_kb_private.can_oversee(p_org, a) then
    perform octotek_private.fail('forbidden');
  end if;
  if coalesce(p_dry_run, false) then
    return jsonb_build_object(
      'accessChanges', v_changes,
      'before', v_before,
      'after', case
        when not v_changes then v_before
        when v_item.has_own_list then
          (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(v_before) e
            where not (e ->> 'inherited')::boolean)
          || octotek_kb_private.audience_json(p_org, v_dest.access_list_id)
        else octotek_kb_private.audience_json(p_org, v_dest.access_list_id) end);
  end if;

  begin
    update public.octotek_kb_items set parent_id = p_new_parent, updated_at = now()
     where org_id = p_org and id = p_item;
  exception when unique_violation then
    perform octotek_private.fail('name_taken');
  end;
  if v_shift <> 0 then
    update public.octotek_kb_items i set depth = i.depth + v_shift
     where i.org_id = p_org
       and i.id in (select s.id from octotek_kb_private.subtree(p_org, p_item) s);
  end if;
  if v_changes then
    if v_item.has_own_list then
      update public.octotek_kb_access_lists set parent_list_id = v_dest.access_list_id
       where id = v_item.access_list_id;
    else
      perform octotek_kb_private.repoint(p_org, p_item, v_old_link, v_dest.access_list_id);
    end if;
  end if;
  perform octotek_private.audit(p_org, a, 'kb.item_moved', 'kb_item', p_item::text, v_item.name,
    jsonb_build_object('parentId', v_item.parent_id),
    jsonb_build_object('parentId', p_new_parent, 'accessChanged', v_changes,
                       'oversight', r.oversight or d.oversight), p_context);
  select * into v_item from public.octotek_kb_items where org_id = p_org and id = p_item;
  return octotek_kb_private.item_json(
    v_item, octotek_kb_private.level_on(p_org, a.id, a.role = 'guest', v_item.access_list_id));
end;
$$;

-- To Trash: out of every search at once, kept until restored or deleted for good.
create or replace function public.octotek_kb_item_trash(
  p_org uuid,
  p_item uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  r record;
  v_now public.octotek_kb_items;
  v_ids uuid[];
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 2, true, true);
  if (r.item).kind = 'department' and r.level < 3 and not octotek_kb_private.can_oversee(p_org, a) then
    perform octotek_private.fail('forbidden');
  end if;
  if (r.item).status = 'active' then
    v_ids := array(select s.id from octotek_kb_private.subtree(p_org, p_item) s
                    where s.status = 'active');
    update public.octotek_kb_items i
       set status = 'trashed', trashed_at = now(), trashed_by = a.id, trash_root_id = p_item,
           updated_at = now()
     where i.org_id = p_org and i.id = any (v_ids);
    perform octotek_kb_private.sync_live(p_org, v_ids);
    perform octotek_private.audit(p_org, a, 'kb.item_trashed', 'kb_item', p_item::text,
      (r.item).name, null,
      jsonb_build_object('items', cardinality(v_ids), 'oversight', r.oversight), p_context);
  end if;
  select * into v_now from public.octotek_kb_items where org_id = p_org and id = p_item;
  return octotek_kb_private.item_json(v_now, r.level);
end;
$$;

create or replace function public.octotek_kb_item_restore(
  p_org uuid,
  p_item uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  r record;
  v_now public.octotek_kb_items;
  v_ids uuid[];
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 2, true, true);
  if (r.item).status = 'trashed' then
    if (r.item).trash_root_id <> p_item then
      perform octotek_private.fail('parent_trashed');
    end if;
    v_ids := array(select i.id from public.octotek_kb_items i
                    where i.org_id = p_org and i.trash_root_id = p_item);
    begin
      update public.octotek_kb_items i
         set status = 'active', trashed_at = null, trashed_by = null, trash_root_id = null,
             updated_at = now()
       where i.org_id = p_org and i.id = any (v_ids);
    exception when unique_violation then
      perform octotek_private.fail('name_taken');
    end;
    perform octotek_kb_private.sync_live(p_org, v_ids);
    perform octotek_private.audit(p_org, a, 'kb.item_restored', 'kb_item', p_item::text,
      (r.item).name, null,
      jsonb_build_object('items', cardinality(v_ids), 'oversight', r.oversight), p_context);
  end if;
  select * into v_now from public.octotek_kb_items where org_id = p_org and id = p_item;
  return octotek_kb_private.item_json(v_now, r.level);
end;
$$;

-- Gone for good: the rows, the passages and (through the queue) the stored files.
create or replace function public.octotek_kb_item_delete(
  p_org uuid,
  p_item uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  r record;
  v_ids uuid[];
  v_files integer;
  v_bytes bigint;
  v_chunks bigint;
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 3, true, true);
  -- Only from the Trash, so one wrong call can never remove something in use.
  if (r.item).status <> 'trashed' then
    perform octotek_private.fail('not_in_trash');
  end if;
  perform 1 from public.octotek_kb_usage u where u.org_id = p_org for update;
  v_ids := array(select s.id from octotek_kb_private.subtree(p_org, p_item) s);
  select count(*) into v_files from public.octotek_kb_items i
   where i.org_id = p_org and i.id = any (v_ids) and i.kind = 'file';
  select coalesce(sum(v.bytes), 0) into v_bytes from public.octotek_kb_versions v
   where v.org_id = p_org and v.item_id = any (v_ids);
  select count(*) into v_chunks from public.octotek_kb_chunks c
   where c.org_id = p_org and c.item_id = any (v_ids);
  perform octotek_private.audit(p_org, a, 'kb.item_deleted', 'kb_item', p_item::text,
    (r.item).name, jsonb_build_object('kind', (r.item).kind, 'files', v_files, 'bytes', v_bytes),
    jsonb_build_object('oversight', r.oversight), p_context);
  update public.octotek_kb_items i set current_version_id = null
   where i.org_id = p_org and i.id = any (v_ids) and i.current_version_id is not null;
  delete from public.octotek_kb_items i where i.org_id = p_org and i.id = any (v_ids);
  update public.octotek_kb_usage u
     set storage_bytes = greatest(u.storage_bytes - v_bytes, 0),
         documents = greatest(u.documents - v_files, 0),
         chunks = greatest(u.chunks - v_chunks, 0),
         updated_at = now()
   where u.org_id = p_org;
  return jsonb_build_object('deleted', true, 'files', v_files);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 9. For people: access
-- ---------------------------------------------------------------------------------------------

-- Who is on this folder or file, and where each entry comes from. Managers, owners, admins.
create or replace function public.octotek_kb_access_get(
  p_org uuid,
  p_item uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  r record;
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 3, true, false);
  if r.oversight then
    perform octotek_private.audit(p_org, a, 'kb.oversight_viewed', 'kb_item', p_item::text,
      (r.item).name, null, jsonb_build_object('what', 'access'), p_context);
  end if;
  return jsonb_build_object(
    'itemId', p_item,
    'access', octotek_kb_private.access_mode(r.item),
    'entries', octotek_kb_private.audience_json(p_org, (r.item).access_list_id));
end;
$$;

-- Adds someone (or everyone) to this folder or file, or changes their level. Nothing else
-- changes: the item keeps inheriting from the folder above unless it is restricted.
create or replace function public.octotek_kb_access_share(
  p_org uuid,
  p_item uuid,
  p_principal_type text,
  p_principal_id uuid,
  p_level text,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  v_level integer := octotek_kb_private.level_rank(p_level);
  r record;
  v_now public.octotek_kb_items;
  v_list uuid;
  v_label text;
begin
  if octotek_kb_private.is_personal(p_org) then
    perform octotek_private.fail('personal_org');
  end if;
  if v_level is null or p_principal_type is null
     or p_principal_type not in ('everyone', 'user')
     or (p_principal_type = 'everyone') <> (p_principal_id is null) then
    perform octotek_private.fail('invalid_request');
  end if;
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 3, true, true);
  if (r.item).status <> 'active' then
    perform octotek_private.fail('item_not_found');
  end if;
  if p_principal_type = 'user' then
    select lower(u.email) into v_label
      from public.octotek_org_members m
      join auth.users u on u.id = m.user_id
     where m.org_id = p_org and m.user_id = p_principal_id and m.status = 'active';
    if not found then
      perform octotek_private.fail('member_not_found');
    end if;
  else
    v_label := 'everyone';
  end if;
  v_list := octotek_kb_private.ensure_own_list(p_org, r.item);
  insert into public.octotek_kb_access_grants (org_id, list_id, principal_type, principal_id,
                                              level, granted_by)
    values (p_org, v_list, p_principal_type, p_principal_id, v_level, a.id)
    on conflict (list_id, principal_type,
                 coalesce(principal_id, '00000000-0000-0000-0000-000000000000'::uuid))
    do update set level = excluded.level, granted_by = excluded.granted_by;
  perform octotek_private.audit(p_org, a, 'kb.access_shared', 'kb_item', p_item::text,
    (r.item).name, null,
    jsonb_build_object('principalType', p_principal_type, 'principalId', p_principal_id,
                       'who', v_label, 'level', p_level, 'oversight', r.oversight), p_context);
  select * into v_now from public.octotek_kb_items where org_id = p_org and id = p_item;
  return jsonb_build_object(
    'itemId', p_item,
    'access', octotek_kb_private.access_mode(v_now),
    'entries', octotek_kb_private.audience_json(p_org, (v_now).access_list_id));
end;
$$;

-- Takes an entry off this item's own list. Entries that come from a folder above are removed
-- there, or cut off with octotek_kb_access_restrict.
create or replace function public.octotek_kb_access_unshare(
  p_org uuid,
  p_item uuid,
  p_principal_type text,
  p_principal_id uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  r record;
  g public.octotek_kb_access_grants;
  v_root boolean;
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 3, true, true);
  if not (r.item).has_own_list then
    perform octotek_private.fail('grant_not_found');
  end if;
  select * into g from public.octotek_kb_access_grants x
   where x.org_id = p_org and x.list_id = (r.item).access_list_id
     and x.principal_type = p_principal_type
     and x.principal_id is not distinct from p_principal_id;
  if not found then
    perform octotek_private.fail('grant_not_found');
  end if;
  select l.parent_list_id is null into v_root
    from public.octotek_kb_access_lists l where l.id = (r.item).access_list_id;
  -- A list with no link up must keep a Manager, or nobody but an admin could reach it.
  if v_root and g.level = 3 and not exists (
       select 1 from public.octotek_kb_access_grants x
        where x.list_id = g.list_id and x.level = 3 and x.id <> g.id) then
    perform octotek_private.fail('last_manager');
  end if;
  delete from public.octotek_kb_access_grants x where x.id = g.id;
  perform octotek_private.audit(p_org, a, 'kb.access_removed', 'kb_item', p_item::text,
    (r.item).name,
    jsonb_build_object('principalType', g.principal_type, 'principalId', g.principal_id,
                       'level', octotek_kb_private.level_name(g.level)),
    jsonb_build_object('oversight', r.oversight), p_context);
  return jsonb_build_object(
    'itemId', p_item,
    'access', octotek_kb_private.access_mode(r.item),
    'entries', octotek_kb_private.audience_json(p_org, (r.item).access_list_id));
end;
$$;

-- Stops inheriting. The item's own list starts as a copy of everyone who could see it, so
-- nothing changes until someone is removed. On a department, which has nothing above it, this
-- removes "everyone".
create or replace function public.octotek_kb_access_restrict(
  p_org uuid,
  p_item uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  r record;
  v_now public.octotek_kb_items;
  v_list uuid;
  v_parent uuid;
begin
  if octotek_kb_private.is_personal(p_org) then
    perform octotek_private.fail('personal_org');
  end if;
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 3, true, true);
  if (r.item).status <> 'active' then
    perform octotek_private.fail('item_not_found');
  end if;
  if (r.item).kind = 'department' then
    delete from public.octotek_kb_access_grants g
     where g.list_id = (r.item).access_list_id and g.principal_type = 'everyone';
  else
    v_list := octotek_kb_private.ensure_own_list(p_org, r.item);
    select l.parent_list_id into v_parent from public.octotek_kb_access_lists l where l.id = v_list;
    if v_parent is not null then
      -- Copy what was inherited, at the highest level each entry had, then cut the link.
      insert into public.octotek_kb_access_grants (org_id, list_id, principal_type, principal_id,
                                                  level, granted_by)
        select p_org, v_list, e.principal_type, e.principal_id, max(e.level), a.id
          from (
            with recursive up (id, parent) as (
              select l.id, l.parent_list_id from public.octotek_kb_access_lists l
               where l.org_id = p_org and l.id = v_parent
              union
              select l.id, l.parent_list_id from public.octotek_kb_access_lists l
                join up on up.parent = l.id where l.org_id = p_org
            )
            select g.principal_type, g.principal_id, g.level
              from public.octotek_kb_access_grants g join up on up.id = g.list_id
          ) e
         group by e.principal_type, e.principal_id
        on conflict (list_id, principal_type,
                     coalesce(principal_id, '00000000-0000-0000-0000-000000000000'::uuid))
        do update set level = greatest(public.octotek_kb_access_grants.level, excluded.level);
      update public.octotek_kb_access_lists set parent_list_id = null where id = v_list;
    end if;
  end if;
  perform octotek_private.audit(p_org, a, 'kb.access_restricted', 'kb_item', p_item::text,
    (r.item).name, null, jsonb_build_object('oversight', r.oversight), p_context);
  select * into v_now from public.octotek_kb_items where org_id = p_org and id = p_item;
  return jsonb_build_object(
    'itemId', p_item,
    'access', octotek_kb_private.access_mode(v_now),
    'entries', octotek_kb_private.audience_json(p_org, (v_now).access_list_id));
end;
$$;

-- Back to plain inheritance: the item's own list goes, and it follows the folder above again.
create or replace function public.octotek_kb_access_inherit(
  p_org uuid,
  p_item uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  r record;
  v_now public.octotek_kb_items;
  v_own uuid;
  v_target uuid;
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 3, true, true);
  if (r.item).kind = 'department' then
    perform octotek_private.fail('invalid_request');
  end if;
  if (r.item).has_own_list then
    v_own := (r.item).access_list_id;
    select p.access_list_id into v_target from public.octotek_kb_items p
     where p.org_id = p_org and p.id = (r.item).parent_id;
    update public.octotek_kb_items set access_list_id = v_target, has_own_list = false,
           updated_at = now()
     where org_id = p_org and id = p_item;
    perform octotek_kb_private.repoint(p_org, p_item, v_own, v_target);
    delete from public.octotek_kb_access_lists l where l.id = v_own;
    perform octotek_private.audit(p_org, a, 'kb.access_inherited', 'kb_item', p_item::text,
      (r.item).name, null, jsonb_build_object('oversight', r.oversight), p_context);
  end if;
  select * into v_now from public.octotek_kb_items where org_id = p_org and id = p_item;
  return jsonb_build_object(
    'itemId', p_item,
    'access', octotek_kb_private.access_mode(v_now),
    'entries', octotek_kb_private.audience_json(p_org, (v_now).access_list_id));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 10. For people: uploading and reading files
-- ---------------------------------------------------------------------------------------------

-- Reserves a place for an upload and says where the bytes go. p_item null: a new file in
-- p_parent. p_item set: a new version of that file. Limits are checked and counted here.
-- Not written to the audit log (its hourly cap would stop a large upload): the version row
-- itself records who uploaded what and when, and the limits bound how much can be added.
create or replace function public.octotek_kb_upload_begin(
  p_org uuid,
  p_parent uuid,
  p_item uuid,
  p_name text,
  p_bytes bigint,
  p_mime text,
  p_sha256 text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  v_name text := octotek_kb_private.clean_item_name(p_name);
  v_ext text := octotek_kb_private.file_extension(v_name);
  v_sha text := lower(coalesce(p_sha256, ''));
  v_limits jsonb := octotek_private.org_limits(p_org);
  u public.octotek_kb_usage;
  r record;
  v_item public.octotek_kb_items;
  v_version public.octotek_kb_versions;
  v_no integer;
  v_id uuid := gen_random_uuid();
begin
  if v_name is null or p_bytes is null or p_bytes < 1 or v_sha !~ '^[0-9a-f]{64}$'
     or char_length(coalesce(p_mime, '')) > 200 then
    perform octotek_private.fail('invalid_request');
  end if;
  if v_ext is null then
    perform octotek_private.fail('unsupported_type');
  end if;
  if p_bytes > 26214400 then
    perform octotek_private.fail('file_too_large');
  end if;
  select * into u from public.octotek_kb_usage where org_id = p_org for update;
  if (v_limits ->> 'storage_bytes') is not null
     and u.storage_bytes + p_bytes > (v_limits ->> 'storage_bytes')::numeric then
    perform octotek_private.fail('storage_limit');
  end if;

  if p_item is null then
    if p_parent is null then
      perform octotek_private.fail('invalid_request');
    end if;
    select * into r from octotek_kb_private.open_item(p_org, a, p_parent, 2, false, true);
    if (r.item).kind = 'file' then
      perform octotek_private.fail('not_a_folder');
    end if;
    if (r.item).status <> 'active' then
      perform octotek_private.fail('item_not_found');
    end if;
    if (r.item).depth >= 10 then
      perform octotek_private.fail('too_deep');
    end if;
    if (v_limits ->> 'documents') is not null
       and u.documents + 1 > (v_limits ->> 'documents')::numeric then
      perform octotek_private.fail('document_limit');
    end if;
    -- The same bytes twice in one folder. Other folders are never looked at.
    if exists (
      select 1 from public.octotek_kb_items s
        join public.octotek_kb_versions v on v.org_id = s.org_id and v.item_id = s.id
       where s.org_id = p_org and s.parent_id = p_parent and s.status = 'active'
         and v.sha256 = v_sha and v.status not in ('failed', 'superseded')) then
      perform octotek_private.fail('duplicate_file');
    end if;
    begin
      insert into public.octotek_kb_items (org_id, parent_id, kind, name, access_list_id,
                                          depth, created_by)
        values (p_org, p_parent, 'file', v_name, (r.item).access_list_id,
                (r.item).depth + 1, a.id)
        returning * into v_item;
    exception when unique_violation then
      perform octotek_private.fail('name_taken');
    end;
    v_no := 1;
    update public.octotek_kb_usage set documents = documents + 1 where org_id = p_org;
  else
    select * into r from octotek_kb_private.open_item(p_org, a, p_item, 2, false, true);
    v_item := r.item;
    if v_item.kind <> 'file' or v_item.status <> 'active' then
      perform octotek_private.fail('item_not_found');
    end if;
    if octotek_kb_private.file_extension(v_item.name) <> v_ext then
      perform octotek_private.fail('unsupported_type');
    end if;
    if exists (select 1 from public.octotek_kb_versions v
                where v.id = v_item.current_version_id and v.sha256 = v_sha) then
      perform octotek_private.fail('duplicate_file');
    end if;
    select coalesce(max(v.version_no), 0) + 1 into v_no
      from public.octotek_kb_versions v where v.org_id = p_org and v.item_id = p_item;
  end if;

  insert into public.octotek_kb_versions
      (id, org_id, item_id, version_no, storage_key, bytes, sha256, mime, extension,
       original_name, uploaded_by)
    values (v_id, p_org, v_item.id, v_no,
            'org/' || p_org::text || '/' || v_item.id::text || '/' || v_id::text,
            p_bytes, v_sha, coalesce(nullif(btrim(p_mime), ''), 'application/octet-stream'),
            v_ext, v_name, a.id)
    returning * into v_version;
  update public.octotek_kb_usage
     set storage_bytes = storage_bytes + p_bytes, updated_at = now()
   where org_id = p_org;
  return jsonb_build_object(
    'item', octotek_kb_private.item_json(v_item, r.level),
    'version', octotek_kb_private.version_json(v_version),
    'storageKey', v_version.storage_key);
end;
$$;

-- The uploader says the bytes are stored; the file joins the queue to be read.
create or replace function public.octotek_kb_upload_complete(
  p_org uuid,
  p_version uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  v public.octotek_kb_versions;
begin
  select * into v from public.octotek_kb_versions x
   where x.org_id = p_org and x.id = p_version and x.uploaded_by = a.id for update;
  if not found then
    perform octotek_private.fail('version_not_found');
  end if;
  if v.status = 'uploading' then
    update public.octotek_kb_versions set status = 'queued', updated_at = now()
     where id = p_version returning * into v;
  end if;
  return octotek_kb_private.version_json(v);
end;
$$;

-- What the service needs to accept the bytes of an upload: only its uploader, only while it
-- is still waiting for them.
create or replace function public.octotek_kb_upload_get(
  p_org uuid,
  p_version uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  v public.octotek_kb_versions;
begin
  select * into v from public.octotek_kb_versions x
   where x.org_id = p_org and x.id = p_version and x.uploaded_by = a.id;
  if not found or v.status <> 'uploading' then
    perform octotek_private.fail('version_not_found');
  end if;
  return octotek_kb_private.version_json(v)
    || jsonb_build_object('storageKey', v.storage_key, 'sha256', v.sha256);
end;
$$;

-- The uploader gives up on an upload (or its bytes did not match what was announced).
create or replace function public.octotek_kb_upload_abort(
  p_org uuid,
  p_version uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  v public.octotek_kb_versions;
begin
  perform 1 from public.octotek_kb_usage u where u.org_id = p_org for update;
  select * into v from public.octotek_kb_versions x
   where x.org_id = p_org and x.id = p_version and x.uploaded_by = a.id for update;
  if not found or v.status <> 'uploading' then
    perform octotek_private.fail('version_not_found');
  end if;
  perform octotek_kb_private.drop_upload(v);
  return jsonb_build_object('aborted', true);
end;
$$;

-- Where the current version of a file is stored, for a Viewer who opens or downloads it.
create or replace function public.octotek_kb_file_get(
  p_org uuid,
  p_item uuid,
  p_via text default 'app'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  r record;
  v public.octotek_kb_versions;
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 1, false, false);
  if (r.item).kind <> 'file' or (r.item).status <> 'active' then
    perform octotek_private.fail('item_not_found');
  end if;
  select * into v from public.octotek_kb_versions x
   where x.org_id = p_org and x.id = (r.item).current_version_id;
  if not found then
    perform octotek_private.fail('version_not_found');
  end if;
  perform octotek_kb_private.log_retrieval(p_org, a.id, p_via, 'download', array[p_item]);
  return jsonb_build_object(
    'item', octotek_kb_private.item_json(r.item, r.level),
    'version', octotek_kb_private.version_json(v),
    'storageKey', v.storage_key);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 11. For people: search
-- ---------------------------------------------------------------------------------------------

-- Search in one organization, by meaning (p_embedding, made by the knowledge service from the
-- question) and by keywords (p_query), fused by rank. Only live passages on lists the caller
-- is on are ever looked at. A small organization is scanned exactly; a large one uses the
-- index and keeps scanning until it has enough passages the caller may see.
create or replace function public.octotek_kb_search(
  p_org uuid,
  p_query text,
  p_embedding text default null,
  p_model text default null,
  p_limit integer default 8,
  p_via text default 'app',
  p_min_similarity double precision default 0
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  v_limit integer := least(greatest(coalesce(p_limit, 8), 1), 30);
  v_query text := btrim(coalesce(p_query, ''));
  v_lists uuid[];
  v_q extensions.halfvec(1024);
  v_total bigint;
  v_vec uuid[] := '{}';
  v_kw uuid[] := '{}';
  v_max_distance double precision := 1 - coalesce(p_min_similarity, 0);
  v_results jsonb;
  v_items uuid[];
  v_ts tsquery;
begin
  if char_length(v_query) = 0 or char_length(v_query) > 1000
     or char_length(coalesce(p_model, '')) > 64 then
    perform octotek_private.fail('invalid_request');
  end if;
  if p_embedding is not null then
    if p_model is null or char_length(p_embedding) > 40000 then
      perform octotek_private.fail('invalid_request');
    end if;
    begin
      v_q := p_embedding::extensions.halfvec(1024);
    exception when others then
      perform octotek_private.fail('invalid_request');
    end;
  end if;
  v_lists := array(select octotek_kb_private.lists_for(a.id, p_org, 1));

  if v_q is not null and cardinality(v_lists) > 0 then
    select u.chunks into v_total from public.octotek_kb_usage u where u.org_id = p_org;
    if coalesce(v_total, 0) <= 20000 then
      -- offset 0 keeps the planner from pushing the order into the index: an exact scan.
      v_vec := array(
        select x.id from (
          select c.id, c.embedding operator(extensions.<=>) v_q as distance
            from public.octotek_kb_chunks c
           where c.org_id = p_org and c.live and c.access_list_id = any (v_lists)
             and c.embedding_model = p_model and c.embedding is not null
          offset 0) x
         where x.distance <= v_max_distance
         order by x.distance limit 50);
    else
      begin
        perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
        perform set_config('hnsw.ef_search', '100', true);
      exception when others then
        null;
      end;
      v_vec := array(
        select x.id from (
          select c.id, c.embedding operator(extensions.<=>) v_q as distance
            from public.octotek_kb_chunks c
           where c.org_id = p_org and c.live and c.access_list_id = any (v_lists)
             and c.embedding_model = p_model
           order by c.embedding operator(extensions.<=>) v_q
           limit 50) x
         where x.distance <= v_max_distance
         order by x.distance);
    end if;
  end if;

  -- A question rarely has all of its words in one passage, so any word may match and the
  -- ranking prefers passages that hold more of them, close together. A query that excludes
  -- a word (-word) keeps its strict meaning.
  v_ts := websearch_to_tsquery('english'::regconfig, v_query);
  if position('!' in v_ts::text) = 0 then
    v_ts := replace(v_ts::text, ' & ', ' | ')::tsquery;
  end if;
  if cardinality(v_lists) > 0 and numnode(v_ts) > 0 then
    v_kw := array(
      select c.id
        from public.octotek_kb_chunks c
       where c.org_id = p_org and c.live and c.access_list_id = any (v_lists)
         and c.tsv @@ v_ts
       order by ts_rank_cd('{0.4, 0.4, 0.7, 0.9}'::real[], c.tsv, v_ts, 1) desc, c.id
       limit 50);
  end if;

  with v as (select t.id, t.ord from unnest(v_vec) with ordinality t (id, ord)),
       k as (select t.id, t.ord from unnest(v_kw) with ordinality t (id, ord)),
       fused as (
         select coalesce(v.id, k.id) as id,
                coalesce(1.0 / (60 + v.ord), 0) + coalesce(1.0 / (60 + k.ord), 0) as score,
                v.ord is not null as by_meaning,
                k.ord is not null as by_keyword
           from v full join k on k.id = v.id
          order by 2 desc
          limit v_limit),
       hits as (
         select f.score, f.by_meaning, f.by_keyword, c.*, i.name as item_name,
                i.updated_at as item_updated_at, ver.version_no
           from fused f
           join public.octotek_kb_chunks c on c.org_id = p_org and c.id = f.id
           join public.octotek_kb_items i on i.org_id = p_org and i.id = c.item_id
           join public.octotek_kb_versions ver on ver.org_id = p_org and ver.id = c.version_id)
  select coalesce(jsonb_agg(jsonb_build_object(
           'chunkId', h.id,
           'itemId', h.item_id,
           'title', h.item_name,
           'path', octotek_kb_private.visible_path(p_org, h.item_id, v_lists),
           'heading', h.heading,
           'pageFrom', h.page_from,
           'pageTo', h.page_to,
           'chunkIndex', h.chunk_index,
           'sectionIndex', h.section_index,
           'content', h.content,
           'score', round(h.score::numeric, 6),
           'similarity', case when v_q is not null and h.embedding is not null
             then round((1 - (h.embedding operator(extensions.<=>) v_q))::numeric, 4) end,
           'byMeaning', h.by_meaning,
           'byKeyword', h.by_keyword,
           'versionNo', h.version_no,
           'updatedAt', h.item_updated_at) order by h.score desc, h.chunk_index), '[]'::jsonb),
         coalesce(array_agg(distinct h.item_id), '{}')
    into v_results, v_items
    from hits h;

  perform octotek_kb_private.log_retrieval(p_org, a.id, p_via, 'search', v_items);
  return jsonb_build_object('results', v_results);
end;
$$;

-- The passages around one passage of a file, in order, so an agent can read a whole section.
create or replace function public.octotek_kb_section_read(
  p_org uuid,
  p_item uuid,
  p_chunk_index integer,
  p_before integer default 2,
  p_after integer default 4,
  p_via text default 'app'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  r record;
  v_from integer := greatest(coalesce(p_chunk_index, 0) - least(greatest(coalesce(p_before, 2), 0), 10), 0);
  v_to integer := coalesce(p_chunk_index, 0) + least(greatest(coalesce(p_after, 4), 0), 10);
  v_lists uuid[];
  v_passages jsonb;
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 1, false, false);
  if (r.item).kind <> 'file' or (r.item).status <> 'active' then
    perform octotek_private.fail('item_not_found');
  end if;
  v_lists := array(select octotek_kb_private.lists_for(a.id, p_org, 1));
  select coalesce(jsonb_agg(jsonb_build_object(
           'chunkId', c.id,
           'chunkIndex', c.chunk_index,
           'sectionIndex', c.section_index,
           'heading', c.heading,
           'pageFrom', c.page_from,
           'pageTo', c.page_to,
           'content', c.content) order by c.chunk_index), '[]'::jsonb)
    into v_passages
    from public.octotek_kb_chunks c
   where c.org_id = p_org and c.item_id = p_item and c.live
     and c.chunk_index between v_from and v_to;
  perform octotek_kb_private.log_retrieval(p_org, a.id, p_via, 'read', array[p_item]);
  return jsonb_build_object(
    'itemId', p_item,
    'title', (r.item).name,
    'path', octotek_kb_private.visible_path(p_org, p_item, v_lists),
    'passages', v_passages);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 12. For the knowledge service (service_role only)
-- ---------------------------------------------------------------------------------------------

-- Takes a queued version for reading. A version already being read can be taken again after
-- p_stale_minutes, so a crashed run is retried; after five tries it is marked failed.
create or replace function public.octotek_kb_worker_claim(
  p_version uuid,
  p_stale_minutes integer default 15
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.octotek_kb_versions;
  i public.octotek_kb_items;
begin
  select * into v from public.octotek_kb_versions x where x.id = p_version for update;
  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'version_not_found');
  end if;
  if v.status = 'processing'
     and v.updated_at > now() - make_interval(mins => greatest(coalesce(p_stale_minutes, 15), 1)) then
    return jsonb_build_object('claimed', false, 'reason', 'in_progress');
  end if;
  if v.status not in ('queued', 'processing') then
    return jsonb_build_object('claimed', false, 'reason', v.status);
  end if;
  if v.attempts >= 5 then
    update public.octotek_kb_versions
       set status = 'failed', error_code = 'too_many_attempts', updated_at = now()
     where id = p_version;
    delete from public.octotek_kb_chunks c where c.org_id = v.org_id and c.version_id = p_version;
    return jsonb_build_object('claimed', false, 'reason', 'too_many_attempts');
  end if;
  update public.octotek_kb_versions
     set status = 'processing', attempts = attempts + 1, error_code = null, updated_at = now()
   where id = p_version returning * into v;
  select * into i from public.octotek_kb_items x where x.org_id = v.org_id and x.id = v.item_id;
  return jsonb_build_object(
    'claimed', true,
    'orgId', v.org_id,
    'itemId', v.item_id,
    'versionId', v.id,
    'versionNo', v.version_no,
    'storageKey', v.storage_key,
    'bytes', v.bytes,
    'mime', v.mime,
    'extension', v.extension,
    'name', i.name,
    'attempt', v.attempts);
end;
$$;

-- Stores passages of a version being read. Sending the same passage again replaces it, so a
-- retried step leaves no duplicates. Each passage takes the file's access list as it is now.
create or replace function public.octotek_kb_worker_chunks_put(
  p_version uuid,
  p_model text,
  p_chunks jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.octotek_kb_versions;
  i public.octotek_kb_items;
  v_count integer;
begin
  select * into v from public.octotek_kb_versions x where x.id = p_version for update;
  if not found or v.status <> 'processing' then
    perform octotek_private.fail('version_not_found');
  end if;
  if jsonb_typeof(p_chunks) <> 'array' or jsonb_array_length(p_chunks) > 200
     or p_model is null or char_length(p_model) > 64 then
    perform octotek_private.fail('invalid_request');
  end if;
  -- Held against a change of access until this transaction ends.
  select * into i from public.octotek_kb_items x
   where x.org_id = v.org_id and x.id = v.item_id for share;
  insert into public.octotek_kb_chunks
      (org_id, item_id, version_id, access_list_id, title, chunk_index, section_index, page_from,
       page_to, heading, content, tokens, embedding, embedding_model)
    select v.org_id, v.item_id, v.id, i.access_list_id, i.name,
           (e ->> 'index')::integer,
           coalesce((e ->> 'section')::integer, 0),
           (e ->> 'pageFrom')::integer,
           (e ->> 'pageTo')::integer,
           left(e ->> 'heading', 1000),
           e ->> 'content',
           (e ->> 'tokens')::integer,
           (e ->> 'embedding')::extensions.halfvec(1024),
           p_model
      from jsonb_array_elements(p_chunks) e
    on conflict (org_id, version_id, chunk_index) do update
      set section_index = excluded.section_index, page_from = excluded.page_from,
          page_to = excluded.page_to, heading = excluded.heading, content = excluded.content,
          tokens = excluded.tokens, embedding = excluded.embedding,
          embedding_model = excluded.embedding_model, access_list_id = excluded.access_list_id,
          title = excluded.title;
  get diagnostics v_count = row_count;
  update public.octotek_kb_versions set updated_at = now() where id = p_version;
  return jsonb_build_object('stored', v_count);
end;
$$;

-- The version is fully read: it becomes the file's current version in one step, so a search
-- never sees a gap or two versions at once.
create or replace function public.octotek_kb_worker_finish(
  p_version uuid,
  p_chunk_count integer,
  p_pages integer,
  p_model text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.octotek_kb_versions;
  i public.octotek_kb_items;
  cur public.octotek_kb_versions;
  v_have integer;
  v_removed bigint := 0;
begin
  select * into v from public.octotek_kb_versions x where x.id = p_version for update;
  if not found or v.status <> 'processing' then
    perform octotek_private.fail('version_not_found');
  end if;
  select * into i from public.octotek_kb_items x
   where x.org_id = v.org_id and x.id = v.item_id for update;
  perform 1 from public.octotek_kb_usage u where u.org_id = v.org_id for update;
  -- Passages beyond the reported count are left over from an earlier, longer attempt.
  delete from public.octotek_kb_chunks c
   where c.org_id = v.org_id and c.version_id = p_version and c.chunk_index >= p_chunk_count;
  select count(*) into v_have from public.octotek_kb_chunks c
   where c.org_id = v.org_id and c.version_id = p_version;
  if v_have <> p_chunk_count or p_chunk_count < 1 then
    perform octotek_private.fail('chunk_mismatch');
  end if;
  select * into cur from public.octotek_kb_versions x where x.id = i.current_version_id;
  if cur.id is not null and cur.version_no > v.version_no then
    -- A newer version was read first; this one only joins the history.
    delete from public.octotek_kb_chunks c where c.org_id = v.org_id and c.version_id = p_version;
    update public.octotek_kb_versions
       set status = 'superseded', pages = p_pages, chunk_count = 0, embedding_model = p_model,
           ready_at = now(), updated_at = now()
     where id = p_version;
    return jsonb_build_object('status', 'superseded');
  end if;
  with gone as (
    delete from public.octotek_kb_chunks c
     where c.org_id = v.org_id and c.item_id = v.item_id and c.version_id <> p_version
    returning 1)
  select count(*) into v_removed from gone;
  update public.octotek_kb_versions
     set status = 'superseded', chunk_count = 0, updated_at = now()
   where org_id = v.org_id and item_id = v.item_id and id <> p_version and status = 'ready';
  update public.octotek_kb_versions
     set status = 'ready', pages = p_pages, chunk_count = p_chunk_count,
         embedding_model = p_model, error_code = null, ready_at = now(), updated_at = now()
   where id = p_version;
  update public.octotek_kb_items set current_version_id = p_version, updated_at = now()
   where org_id = v.org_id and id = v.item_id;
  update public.octotek_kb_chunks c
     set live = (i.status = 'active'), access_list_id = i.access_list_id
   where c.org_id = v.org_id and c.version_id = p_version;
  insert into public.octotek_kb_usage (org_id) values (v.org_id) on conflict (org_id) do nothing;
  update public.octotek_kb_usage u
     set chunks = greatest(u.chunks + p_chunk_count - v_removed, 0), updated_at = now()
   where u.org_id = v.org_id;
  return jsonb_build_object('status', 'ready');
end;
$$;

create or replace function public.octotek_kb_worker_fail(
  p_version uuid,
  p_code text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.octotek_kb_versions;
begin
  select * into v from public.octotek_kb_versions x where x.id = p_version for update;
  if not found then
    perform octotek_private.fail('version_not_found');
  end if;
  if v.status in ('queued', 'processing') then
    delete from public.octotek_kb_chunks c where c.org_id = v.org_id and c.version_id = p_version;
    update public.octotek_kb_versions
       set status = 'failed', error_code = left(coalesce(p_code, 'failed'), 64), updated_at = now()
     where id = p_version;
  end if;
  return jsonb_build_object('status', 'failed');
end;
$$;

-- A run hit something that may pass (the embedding service was busy): back in the queue.
create or replace function public.octotek_kb_worker_release(p_version uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.octotek_kb_versions
     set status = 'queued', updated_at = now()
   where id = p_version and status = 'processing';
  return jsonb_build_object('released', found);
end;
$$;

-- Housekeeping for the scheduled run: versions waiting to be read, uploads that never arrived
-- (their reserved space is given back), and stored files waiting to be removed.
create or replace function public.octotek_kb_worker_sweep(
  p_limit integer default 50
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_waiting jsonb;
  v_blobs jsonb;
  x public.octotek_kb_versions;
begin
  for x in
    select v.* from public.octotek_kb_versions v
     where v.status = 'uploading' and v.created_at < now() - interval '1 hour'
     order by v.created_at
     limit v_limit
     for update skip locked
  loop
    perform octotek_kb_private.drop_upload(x);
  end loop;
  select coalesce(jsonb_agg(w.id), '[]'::jsonb) into v_waiting
    from (select v.id from public.octotek_kb_versions v
           where v.status = 'queued'
              or (v.status = 'processing' and v.updated_at < now() - interval '15 minutes')
           order by v.updated_at limit v_limit) w;
  select coalesce(jsonb_agg(b.storage_key), '[]'::jsonb) into v_blobs
    from (select d.storage_key from public.octotek_kb_blob_deletes d
           order by d.queued_at limit v_limit) b;
  return jsonb_build_object('waiting', v_waiting, 'blobDeletes', v_blobs);
end;
$$;

create or replace function public.octotek_kb_worker_blobs_deleted(p_keys text[]) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.octotek_kb_blob_deletes d where d.storage_key = any (p_keys);
  get diagnostics v_count = row_count;
  return jsonb_build_object('removed', v_count);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 13. Who may run what
-- ---------------------------------------------------------------------------------------------
-- As in 0006: take everything from everyone, then give each function to exactly one role.
-- People functions to `authenticated`, octotek_kb_worker_* to `service_role`, the one policy
-- helper to `authenticated`, the rest of octotek_kb_private to nobody.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as signature, n.nspname as schema_name, p.proname as name
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'octotek_kb_private'
        or (n.nspname = 'public' and p.proname like 'octotek\_kb\_%')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',
      f.signature);
    if f.schema_name = 'public' and f.name like 'octotek\_kb\_worker\_%' then
      execute format('grant execute on function %s to service_role', f.signature);
    elsif f.schema_name = 'public' then
      execute format('grant execute on function %s to authenticated', f.signature);
    elsif f.name = 'my_list_ids' then
      execute format('grant execute on function %s to authenticated', f.signature);
    end if;
  end loop;
end;
$$;

commit;
