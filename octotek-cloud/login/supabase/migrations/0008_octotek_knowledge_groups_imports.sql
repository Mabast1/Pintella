-- Organization groups, groups on knowledge access lists, and bulk imports of folders and ZIP files.
-- Run once in the Supabase SQL editor after 0007. Safe to run again.
-- Run this file again after any re-run of 0006 or 0007: they restore older versions of functions changed here.
-- Same rules as 0006 and 0007: org_id on every row, people only read, every change is a function.

begin;

-- ---------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------

-- A named set of people in one organization. Knowledge access lists can name a group.
create table if not exists public.octotek_org_groups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id)
);
create unique index if not exists octotek_org_groups_name
  on public.octotek_org_groups (org_id, lower(name));

-- Who is in a group. The membership key keeps every row inside one organization.
create table if not exists public.octotek_org_group_members (
  org_id uuid not null,
  group_id uuid not null,
  user_id uuid not null,
  added_by uuid,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id),
  foreign key (org_id, group_id) references public.octotek_org_groups (org_id, id)
    on delete cascade,
  foreign key (org_id, user_id) references public.octotek_org_members (org_id, user_id)
    on delete cascade
);
create index if not exists octotek_org_group_members_user
  on public.octotek_org_group_members (org_id, user_id);

-- One import of a folder or ZIP file into a knowledge folder.
create table if not exists public.octotek_kb_imports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  target_item_id uuid,
  source_kind text not null check (source_kind in ('folder', 'zip')),
  source_name text not null check (char_length(source_name) between 1 and 200),
  status text not null default 'running' check (status in ('running', 'done', 'canceled')),
  folders_created integer not null default 0 check (folders_created >= 0),
  files_planned integer not null default 0 check (files_planned >= 0),
  files_done integer not null default 0 check (files_done >= 0),
  files_failed integer not null default 0 check (files_failed >= 0),
  files_skipped integer not null default 0 check (files_skipped >= 0),
  bytes_planned bigint not null default 0 check (bytes_planned >= 0),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, target_item_id) references public.octotek_kb_items (org_id, id)
    on delete set null (target_item_id)
);
create index if not exists octotek_kb_imports_creator
  on public.octotek_kb_imports (org_id, created_by, created_at desc);
create index if not exists octotek_kb_imports_org
  on public.octotek_kb_imports (org_id, created_at desc);
create index if not exists octotek_kb_imports_finished
  on public.octotek_kb_imports (finished_at) where finished_at is not null;

-- One row per file the import was told about: what happened to it and why.
create table if not exists public.octotek_kb_import_entries (
  import_id uuid not null,
  seq integer not null check (seq >= 1),
  org_id uuid not null,
  rel_path text not null check (char_length(rel_path) between 1 and 1000),
  parent_id uuid,
  name text check (char_length(name) <= 200),
  item_id uuid,
  outcome text not null default 'planned'
    check (outcome in ('planned', 'uploaded', 'ready', 'failed', 'skipped')),
  reason text check (char_length(reason) <= 64),
  bytes bigint not null default 0 check (bytes >= 0),
  primary key (import_id, seq),
  foreign key (org_id, import_id) references public.octotek_kb_imports (org_id, id)
    on delete cascade,
  foreign key (org_id, parent_id) references public.octotek_kb_items (org_id, id)
    on delete set null (parent_id),
  foreign key (org_id, item_id) references public.octotek_kb_items (org_id, id)
    on delete set null (item_id)
);
create index if not exists octotek_kb_import_entries_item
  on public.octotek_kb_import_entries (org_id, item_id) where item_id is not null;
create index if not exists octotek_kb_import_entries_parent
  on public.octotek_kb_import_entries (org_id, parent_id) where parent_id is not null;

-- ---------------------------------------------------------------------------------------------
-- 2. Table privileges and read policies
-- ---------------------------------------------------------------------------------------------
alter table public.octotek_org_groups enable row level security;
alter table public.octotek_org_group_members enable row level security;
alter table public.octotek_kb_imports enable row level security;
alter table public.octotek_kb_import_entries enable row level security;

revoke all on public.octotek_org_groups, public.octotek_org_group_members,
  public.octotek_kb_imports, public.octotek_kb_import_entries
  from public, anon, authenticated, service_role;
grant select on public.octotek_org_groups, public.octotek_org_group_members,
  public.octotek_kb_imports, public.octotek_kb_import_entries
  to authenticated, service_role;

-- The directory rule of 0006: every active member except guests.
drop policy if exists "groups: directory read" on public.octotek_org_groups;
create policy "groups: directory read" on public.octotek_org_groups
  for select to authenticated
  using (org_id = any (array(select octotek_private.my_directory_org_ids())));

-- Guests see only their own rows.
drop policy if exists "group members: directory read" on public.octotek_org_group_members;
create policy "group members: directory read" on public.octotek_org_group_members
  for select to authenticated
  using (
    org_id = any (array(select octotek_private.my_directory_org_ids()))
    or (user_id = (select auth.uid())
        and org_id = any (array(select octotek_private.my_org_ids())))
  );

drop policy if exists "kb imports: own or admins" on public.octotek_kb_imports;
create policy "kb imports: own or admins" on public.octotek_kb_imports
  for select to authenticated
  using (
    (created_by = (select auth.uid())
      and org_id = any (array(select octotek_private.my_org_ids())))
    or org_id = any (array(select octotek_private.my_admin_org_ids()))
  );

-- Through the imports policy: an entry is visible when its import is.
drop policy if exists "kb import entries: own or admins" on public.octotek_kb_import_entries;
create policy "kb import entries: own or admins" on public.octotek_kb_import_entries
  for select to authenticated
  using (exists (select 1 from public.octotek_kb_imports i
                  where i.org_id = octotek_kb_import_entries.org_id
                    and i.id = octotek_kb_import_entries.import_id));

-- ---------------------------------------------------------------------------------------------
-- 3. Groups: triggers and shared internals
-- ---------------------------------------------------------------------------------------------

-- Someone who stops being an active member leaves every group at once.
create or replace function octotek_private.group_memberships_drop() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.octotek_org_group_members gm
   where gm.org_id = new.org_id and gm.user_id = new.user_id;
  return new;
end;
$$;

drop trigger if exists octotek_org_members_groups on public.octotek_org_members;
create trigger octotek_org_members_groups
  after update of status on public.octotek_org_members
  for each row when (old.status = 'active' and new.status <> 'active')
  execute function octotek_private.group_memberships_drop();

-- Whatever removes a group, the knowledge grants that name it go with it.
create or replace function octotek_kb_private.group_grants_drop() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_list uuid;
begin
  for v_list in
    with gone as (
      delete from public.octotek_kb_access_grants g
       where g.org_id = old.org_id and g.principal_type = 'group' and g.principal_id = old.id
      returning g.list_id)
    select distinct gone.list_id from gone
  loop
    -- Not while the whole organization is being removed: its items go by themselves.
    if exists (select 1 from public.octotek_orgs o where o.id = old.org_id) then
      perform octotek_kb_private.fold_empty_list(old.org_id, v_list);
    end if;
  end loop;
  return old;
end;
$$;

drop trigger if exists octotek_org_groups_grants on public.octotek_org_groups;
create trigger octotek_org_groups_grants
  after delete on public.octotek_org_groups
  for each row execute function octotek_kb_private.group_grants_drop();

-- Only active members are counted, even if a membership row were left behind.
create or replace function octotek_private.group_member_count(p_org uuid, p_group uuid)
returns integer
language sql stable security definer
set search_path = ''
as $$
  select count(*)::integer
    from public.octotek_org_group_members gm
    join public.octotek_org_members m
      on m.org_id = gm.org_id and m.user_id = gm.user_id and m.status = 'active'
   where gm.org_id = p_org and gm.group_id = p_group
$$;

-- One group. The member list is included only when p_members is true.
create or replace function octotek_private.group_json(
  g public.octotek_org_groups,
  p_members boolean,
  p_self uuid
) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', g.id,
    'orgId', g.org_id,
    'name', g.name,
    'description', g.description,
    'memberCount', octotek_private.group_member_count(g.org_id, g.id),
    'mine', exists (select 1 from public.octotek_org_group_members gm
                     where gm.group_id = g.id and gm.user_id = p_self),
    'members', case when p_members then coalesce((
      select jsonb_agg(jsonb_build_object(
                 'userId', m.user_id,
                 'email', coalesce(lower(u.email), ''),
                 'name', nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name',
                                               u.raw_user_meta_data ->> 'name',
                                               u.raw_user_meta_data ->> 'user_name', '')), ''),
                 'role', m.role)
               order by lower(u.email), m.user_id)
        from public.octotek_org_group_members gm
        join public.octotek_org_members m
          on m.org_id = gm.org_id and m.user_id = gm.user_id and m.status = 'active'
        join auth.users u on u.id = gm.user_id
       where gm.org_id = g.org_id and gm.group_id = g.id), '[]'::jsonb) end,
    'createdAt', g.created_at,
    'updatedAt', g.updated_at)
$$;

-- A description: trimmed, single spaces, at most 300 plain characters. Null when it is not.
create or replace function octotek_private.clean_description(p_text text) returns text
language sql immutable
set search_path = ''
as $$
  select case
    when char_length(n) <= 300 and octotek_private.is_plain_text(n) then n end
  from (select case when char_length(coalesce(p_text, '')) <= 1200
                     then regexp_replace(btrim(coalesce(p_text, '')), '\s+', ' ', 'g') end as n) x
$$;

-- The distinct ids of a call, or a refusal when there are none or more than 200.
create or replace function octotek_private.group_user_ids(p_users uuid[]) returns uuid[]
language plpgsql immutable
set search_path = ''
as $$
declare
  v_users uuid[];
begin
  if p_users is null or coalesce(array_ndims(p_users), 0) <> 1 or cardinality(p_users) > 200 then
    perform octotek_private.fail('invalid_request');
  end if;
  v_users := array(select distinct u from unnest(p_users) u where u is not null);
  if cardinality(v_users) = 0 then
    perform octotek_private.fail('invalid_request');
  end if;
  return v_users;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. Groups: functions for signed-in people
-- ---------------------------------------------------------------------------------------------

-- Owners and admins get every group with its members. Others get names, counts and `mine`.
create or replace function public.octotek_org_group_list(p_org uuid) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_read(p_org, 0, true);
begin
  -- Guests are not part of the directory: they see only the groups they are in.
  return coalesce((
    select jsonb_agg(octotek_private.group_json(g, a.rank >= 2, a.id) order by lower(g.name), g.id)
      from public.octotek_org_groups g
     where g.org_id = p_org
       and (a.rank >= 1 or exists (select 1 from public.octotek_org_group_members gm
                                    where gm.group_id = g.id and gm.user_id = a.id))),
    '[]'::jsonb);
end;
$$;

create or replace function public.octotek_org_group_create(
  p_org uuid,
  p_name text,
  p_description text default null,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
  v_name text := octotek_private.clean_name(p_name);
  v_description text := octotek_private.clean_description(p_description);
  g public.octotek_org_groups;
begin
  if v_name is null or v_description is null then
    perform octotek_private.fail('invalid_request');
  end if;
  if (select count(*) from public.octotek_org_groups x where x.org_id = p_org) >= 200 then
    perform octotek_private.fail('limit_reached');
  end if;
  begin
    insert into public.octotek_org_groups (org_id, name, description, created_by)
      values (p_org, v_name, v_description, a.id)
      returning * into g;
  exception when unique_violation then
    perform octotek_private.fail('name_taken');
  end;
  perform octotek_private.audit(p_org, a, 'group.created', 'group', g.id::text, g.name,
    null, jsonb_build_object('name', g.name, 'description', g.description), p_context);
  return octotek_private.group_json(g, true, a.id);
end;
$$;

-- A null name or description is left as it is.
create or replace function public.octotek_org_group_update(
  p_org uuid,
  p_group uuid,
  p_name text default null,
  p_description text default null,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
  g public.octotek_org_groups;
  v_name text;
  v_description text;
  v_before jsonb;
begin
  select * into g from public.octotek_org_groups x
   where x.org_id = p_org and x.id = p_group for update;
  if not found then
    perform octotek_private.fail('group_not_found');
  end if;
  v_name := case when p_name is null then g.name else octotek_private.clean_name(p_name) end;
  v_description := case when p_description is null then g.description
                        else octotek_private.clean_description(p_description) end;
  if v_name is null or v_description is null then
    perform octotek_private.fail('invalid_request');
  end if;
  if v_name <> g.name or v_description <> g.description then
    v_before := jsonb_build_object('name', g.name, 'description', g.description);
    begin
      update public.octotek_org_groups
         set name = v_name, description = v_description, updated_at = now()
       where id = g.id returning * into g;
    exception when unique_violation then
      perform octotek_private.fail('name_taken');
    end;
    perform octotek_private.audit(p_org, a, 'group.updated', 'group', g.id::text, g.name,
      v_before, jsonb_build_object('name', g.name, 'description', g.description), p_context);
  end if;
  return octotek_private.group_json(g, true, a.id);
end;
$$;

-- Removes the group, its memberships and every knowledge grant that names it.
create or replace function public.octotek_org_group_delete(
  p_org uuid,
  p_group uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
  g public.octotek_org_groups;
  v_members integer;
  v_grants integer;
begin
  select * into g from public.octotek_org_groups x
   where x.org_id = p_org and x.id = p_group for update;
  if not found then
    perform octotek_private.fail('group_not_found');
  end if;
  v_members := octotek_private.group_member_count(p_org, p_group);
  select count(*) into v_grants from public.octotek_kb_access_grants x
   where x.org_id = p_org and x.principal_type = 'group' and x.principal_id = p_group;
  -- The trigger on the table removes the grants in the same transaction.
  delete from public.octotek_org_groups x where x.id = g.id;
  perform octotek_private.audit(p_org, a, 'group.deleted', 'group', g.id::text, g.name,
    jsonb_build_object('name', g.name, 'members', v_members, 'grants', v_grants), null, p_context);
  return jsonb_build_object('deleted', true, 'grantsRemoved', v_grants);
end;
$$;

-- Adds active members of the organization (guests included). People already in are skipped.
create or replace function public.octotek_org_group_members_add(
  p_org uuid,
  p_group uuid,
  p_users uuid[],
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
  v_users uuid[] := octotek_private.group_user_ids(p_users);
  g public.octotek_org_groups;
  v_new uuid[];
begin
  select * into g from public.octotek_org_groups x
   where x.org_id = p_org and x.id = p_group for update;
  if not found then
    perform octotek_private.fail('group_not_found');
  end if;
  if exists (select 1 from unnest(v_users) u
              where not exists (select 1 from public.octotek_org_members m
                                 where m.org_id = p_org and m.user_id = u
                                   and m.status = 'active')) then
    perform octotek_private.fail('member_not_found');
  end if;
  v_new := array(select u from unnest(v_users) u
                  where not exists (select 1 from public.octotek_org_group_members gm
                                     where gm.group_id = g.id and gm.user_id = u));
  if (select count(*) from public.octotek_org_group_members gm where gm.group_id = g.id)
     + cardinality(v_new) > 1000 then
    perform octotek_private.fail('limit_reached');
  end if;
  if cardinality(v_new) > 0 then
    insert into public.octotek_org_group_members (org_id, group_id, user_id, added_by)
      select p_org, g.id, u, a.id from unnest(v_new) u;
    update public.octotek_org_groups set updated_at = now() where id = g.id returning * into g;
    perform octotek_private.audit(p_org, a, 'group.members_added', 'group', g.id::text, g.name,
      null, jsonb_build_object('added', cardinality(v_new), 'userIds', to_jsonb(v_new)), p_context);
  end if;
  return octotek_private.group_json(g, true, a.id)
    || jsonb_build_object('added', cardinality(v_new));
end;
$$;

-- Takes people out of a group. Their access through the group ends on their next request.
create or replace function public.octotek_org_group_members_remove(
  p_org uuid,
  p_group uuid,
  p_users uuid[],
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
  v_users uuid[] := octotek_private.group_user_ids(p_users);
  g public.octotek_org_groups;
  v_gone uuid[];
begin
  select * into g from public.octotek_org_groups x
   where x.org_id = p_org and x.id = p_group for update;
  if not found then
    perform octotek_private.fail('group_not_found');
  end if;
  with gone as (
    delete from public.octotek_org_group_members gm
     where gm.group_id = g.id and gm.user_id = any (v_users)
    returning gm.user_id)
  select coalesce(array_agg(gone.user_id), '{}') into v_gone from gone;
  if cardinality(v_gone) > 0 then
    update public.octotek_org_groups set updated_at = now() where id = g.id returning * into g;
    perform octotek_private.audit(p_org, a, 'group.members_removed', 'group', g.id::text, g.name,
      jsonb_build_object('removed', cardinality(v_gone), 'userIds', to_jsonb(v_gone)), null,
      p_context);
  end if;
  return octotek_private.group_json(g, true, a.id)
    || jsonb_build_object('removed', cardinality(v_gone));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 5. Knowledge access: groups on access lists
-- ---------------------------------------------------------------------------------------------

-- As in 0007, plus lists that name a group p_user is in. A group counts only in its own organization.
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
    (
      select g.org_id, g.list_id, g.level
        from public.octotek_kb_access_grants g
        join me on me.org_id = g.org_id
       where (g.principal_type = 'user' and g.principal_id = p_user)
          or (g.principal_type = 'everyone' and me.role <> 'guest')
      union
      select g.org_id, g.list_id, g.level
        from public.octotek_org_group_members gm
        join me on me.org_id = gm.org_id
        join public.octotek_kb_access_grants g
          on g.org_id = gm.org_id and g.principal_type = 'group' and g.principal_id = gm.group_id
       where gm.user_id = p_user
    )
    union
    select l.org_id, l.id, w.level
      from public.octotek_kb_access_lists l
      join walk w on w.org_id = l.org_id and l.parent_list_id = w.list_id
  )
  select w.list_id from walk w group by w.list_id having max(w.level) >= p_min_level
$$;

-- As in 0007, plus grants to a group p_user is in while an active member of p_org.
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
       or (g.principal_type = 'everyone' and not p_guest)
       or (g.principal_type = 'group' and exists (
             select 1
               from public.octotek_org_group_members gm
               join public.octotek_org_members m
                 on m.org_id = gm.org_id and m.user_id = gm.user_id and m.status = 'active'
              where gm.org_id = p_org and gm.group_id = g.principal_id
                and gm.user_id = p_user)))
$$;

-- As in 0007, plus `name` and `memberCount` on entries that are groups (null on the others).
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
      'email', case when g.principal_type = 'user' then
        (select lower(u.email) from auth.users u where u.id = g.principal_id) end,
      'name', case when g.principal_type = 'group' then
        (select x.name from public.octotek_org_groups x
          where x.org_id = p_org and x.id = g.principal_id) end,
      'memberCount', case when g.principal_type = 'group' then
        octotek_private.group_member_count(p_org, g.principal_id) end,
      'level', octotek_kb_private.level_name(g.level),
      'inherited', up.hops > 0,
      'fromItemId', l.item_id,
      'fromItemName', (select i.name from public.octotek_kb_items i where i.id = l.item_id)
    ) order by up.hops, g.principal_type, g.created_at), '[]'::jsonb)
    from up
    join public.octotek_kb_access_lists l on l.id = up.id
    join public.octotek_kb_access_grants g on g.org_id = p_org and g.list_id = up.id
$$;

-- As in 0007, and p_principal_type may be 'group' with a group of this organization.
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
     or p_principal_type not in ('everyone', 'user', 'group')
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
  elsif p_principal_type = 'group' then
    -- Held until this transaction ends, so the group cannot be deleted under the new grant.
    select x.name into v_label from public.octotek_org_groups x
     where x.org_id = p_org and x.id = p_principal_id for share;
    if not found then
      perform octotek_private.fail('group_not_found');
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

-- An own list that still links up and names nobody says nothing: the item goes back to plain
-- inheritance, so it is no longer shown as shared. True when the list was folded away.
create or replace function octotek_kb_private.fold_empty_list(
  p_org uuid,
  p_list uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.octotek_kb_access_lists;
  i public.octotek_kb_items;
begin
  select * into l from public.octotek_kb_access_lists x
   where x.org_id = p_org and x.id = p_list and x.parent_list_id is not null
     and x.item_id is not null
     and not exists (select 1 from public.octotek_kb_access_grants g where g.list_id = x.id);
  if not found then
    return false;
  end if;
  select * into i from public.octotek_kb_items x
   where x.org_id = p_org and x.id = l.item_id and x.has_own_list and x.access_list_id = l.id
     for update;
  if not found then
    return false;
  end if;
  update public.octotek_kb_items set access_list_id = l.parent_list_id, has_own_list = false,
         updated_at = now()
   where org_id = p_org and id = i.id;
  perform octotek_kb_private.repoint(p_org, i.id, l.id, l.parent_list_id);
  delete from public.octotek_kb_access_lists x where x.id = l.id;
  return true;
end;
$$;

-- As in 0007. A group can be emptied or deleted, so it does not count as the Manager that must stay.
-- Removing the last entry of a list that still inherits puts the item back on plain inheritance.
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
  v_now public.octotek_kb_items;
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
  if v_root and g.level = 3 and g.principal_type <> 'group' and not exists (
       select 1 from public.octotek_kb_access_grants x
        where x.list_id = g.list_id and x.level = 3 and x.id <> g.id
          and x.principal_type <> 'group') then
    perform octotek_private.fail('last_manager');
  end if;
  delete from public.octotek_kb_access_grants x where x.id = g.id;
  perform octotek_private.audit(p_org, a, 'kb.access_removed', 'kb_item', p_item::text,
    (r.item).name,
    jsonb_build_object('principalType', g.principal_type, 'principalId', g.principal_id,
                       'who', case g.principal_type
                         when 'user' then (select lower(u.email) from auth.users u
                                            where u.id = g.principal_id)
                         when 'group' then (select x.name from public.octotek_org_groups x
                                             where x.org_id = p_org and x.id = g.principal_id)
                         else 'everyone' end,
                       'level', octotek_kb_private.level_name(g.level)),
    jsonb_build_object('oversight', r.oversight), p_context);
  perform octotek_kb_private.fold_empty_list(p_org, g.list_id);
  select * into v_now from public.octotek_kb_items where org_id = p_org and id = p_item;
  return jsonb_build_object(
    'itemId', p_item,
    'access', octotek_kb_private.access_mode(v_now),
    'entries', octotek_kb_private.audience_json(p_org, (v_now).access_list_id));
end;
$$;

-- True when p_user, as an active member, is covered by an "everyone" or group entry of p_entries.
create or replace function octotek_kb_private.audience_covers(
  p_org uuid,
  p_user uuid,
  p_entries jsonb
) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
      from jsonb_array_elements(p_entries) e
      join public.octotek_org_members m
        on m.org_id = p_org and m.user_id = p_user and m.status = 'active'
     where (e ->> 'principalType' = 'everyone' and m.role <> 'guest')
        or (e ->> 'principalType' = 'group' and exists (
              select 1 from public.octotek_org_group_members gm
               where gm.org_id = p_org and gm.group_id = (e ->> 'principalId')::uuid
                 and gm.user_id = p_user)))
$$;

-- The entries of p_these that p_others does not name, once each. A person p_others still reaches
-- through a group or "everyone" is left out: they keep (or already had) access.
create or replace function octotek_kb_private.audience_only_in(
  p_org uuid,
  p_these jsonb,
  p_others jsonb
) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x.entry order by x.n), '[]'::jsonb)
    from (
      select distinct on (e.value ->> 'principalType', e.value ->> 'principalId')
             e.value as entry, e.ordinality as n
        from jsonb_array_elements(p_these) with ordinality e
       where not exists (
               select 1 from jsonb_array_elements(p_others) o
                where o ->> 'principalType' = e.value ->> 'principalType'
                  and (o ->> 'principalId') is not distinct from (e.value ->> 'principalId'))
         and not (e.value ->> 'principalType' = 'user'
                  and octotek_kb_private.audience_covers(
                        p_org, (e.value ->> 'principalId')::uuid, p_others))
       order by e.value ->> 'principalType', e.value ->> 'principalId', e.ordinality) x
$$;

-- As in 0007. The preview also says who gains and who loses access, counting groups and "everyone":
-- someone taken off by name who is still covered by a group that stays is not a loss.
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
  v_after jsonb;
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
    v_after := case
      when not v_changes then v_before
      when v_item.has_own_list then
        (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(v_before) e
          where not (e ->> 'inherited')::boolean)
        || octotek_kb_private.audience_json(p_org, v_dest.access_list_id)
      else octotek_kb_private.audience_json(p_org, v_dest.access_list_id) end;
    return jsonb_build_object(
      'accessChanges', v_changes,
      'before', v_before,
      'after', v_after,
      'gains', octotek_kb_private.audience_only_in(p_org, v_after, v_before),
      'losses', octotek_kb_private.audience_only_in(p_org, v_before, v_after));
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

-- ---------------------------------------------------------------------------------------------
-- 6. Imports: triggers and shared internals
-- ---------------------------------------------------------------------------------------------

-- Records how an uploaded file of an import ended, and counts it on the import.
create or replace function octotek_kb_private.import_settle(
  p_org uuid,
  p_item uuid,
  p_outcome text,
  p_reason text
) returns void
language sql
security definer
set search_path = ''
as $$
  with done as (
    update public.octotek_kb_import_entries e
       set outcome = p_outcome, reason = left(p_reason, 64)
     where e.org_id = p_org and e.item_id = p_item and e.outcome = 'uploaded'
    returning e.import_id),
  per as (select d.import_id, count(*)::integer as n from done d group by d.import_id)
  update public.octotek_kb_imports i
     set files_done = i.files_done + case when p_outcome = 'ready' then per.n else 0 end,
         files_failed = i.files_failed + case when p_outcome = 'failed' then per.n else 0 end,
         updated_at = now()
    from per
   where i.org_id = p_org and i.id = per.import_id
$$;

-- Whatever makes a version ready or failed (the worker, too many attempts), its import hears of it.
create or replace function octotek_kb_private.import_version_settled() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'ready' then
    perform octotek_kb_private.import_settle(new.org_id, new.item_id, 'ready', null);
  else
    perform octotek_kb_private.import_settle(new.org_id, new.item_id, 'failed',
      coalesce(new.error_code, 'failed'));
  end if;
  return new;
end;
$$;

drop trigger if exists octotek_kb_versions_import on public.octotek_kb_versions;
create trigger octotek_kb_versions_import
  after update of status on public.octotek_kb_versions
  for each row when (new.status in ('ready', 'failed') and old.status is distinct from new.status)
  execute function octotek_kb_private.import_version_settled();

-- A file removed before it was read (an upload given up or never sent) counts as failed.
create or replace function octotek_kb_private.import_item_removed() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform octotek_kb_private.import_settle(old.org_id, old.id, 'failed', 'not_uploaded');
  return old;
end;
$$;

drop trigger if exists octotek_kb_items_import on public.octotek_kb_items;
create trigger octotek_kb_items_import
  before delete on public.octotek_kb_items
  for each row when (old.kind = 'file')
  execute function octotek_kb_private.import_item_removed();

-- A new version given up before its bytes arrived leaves its file in place: count it as failed too.
create or replace function octotek_kb_private.import_upload_dropped() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform octotek_kb_private.import_settle(old.org_id, old.item_id, 'failed', 'not_uploaded');
  return old;
end;
$$;

drop trigger if exists octotek_kb_versions_import_dropped on public.octotek_kb_versions;
create trigger octotek_kb_versions_import_dropped
  after delete on public.octotek_kb_versions
  for each row when (old.status = 'uploading')
  execute function octotek_kb_private.import_upload_dropped();

-- Ends an import: files never uploaded are reported as skipped (canceled, or not_uploaded).
create or replace function octotek_kb_private.import_close(
  p_import uuid,
  p_status text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_skipped integer;
begin
  update public.octotek_kb_import_entries e
     set outcome = 'skipped',
         reason = case when p_status = 'canceled' then 'canceled' else 'not_uploaded' end
   where e.import_id = p_import and e.outcome = 'planned';
  get diagnostics v_skipped = row_count;
  update public.octotek_kb_imports i
     set status = p_status, files_skipped = i.files_skipped + v_skipped,
         finished_at = now(), updated_at = now()
   where i.id = p_import and i.status = 'running';
end;
$$;

create or replace function octotek_kb_private.import_json(i public.octotek_kb_imports)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', i.id,
    'orgId', i.org_id,
    'targetItemId', i.target_item_id,
    'sourceKind', i.source_kind,
    'sourceName', i.source_name,
    'status', i.status,
    'totals', jsonb_build_object(
      'foldersCreated', i.folders_created,
      'filesPlanned', i.files_planned,
      'filesWaiting', (select count(*) from public.octotek_kb_import_entries e
                        where e.import_id = i.id and e.outcome = 'planned'),
      'filesProcessing', (select count(*) from public.octotek_kb_import_entries e
                           where e.import_id = i.id and e.outcome = 'uploaded'),
      'filesDone', i.files_done,
      'filesFailed', i.files_failed,
      'filesSkipped', i.files_skipped,
      'bytesPlanned', i.bytes_planned),
    'createdBy', i.created_by,
    'createdByEmail', (select lower(u.email) from auth.users u where u.id = i.created_by),
    'createdAt', i.created_at,
    'updatedAt', i.updated_at,
    'finishedAt', i.finished_at)
$$;

-- An import for its creator, or for an owner or admin of a team. Others get import_not_found.
create or replace function octotek_kb_private.open_import(
  p_org uuid,
  a octotek_private.actor,
  p_import uuid,
  p_lock boolean
) returns public.octotek_kb_imports
language plpgsql
security definer
set search_path = ''
as $$
declare
  i public.octotek_kb_imports;
begin
  if p_lock then
    select * into i from public.octotek_kb_imports x
     where x.org_id = p_org and x.id = p_import for update;
  else
    select * into i from public.octotek_kb_imports x
     where x.org_id = p_org and x.id = p_import;
  end if;
  if i.id is null
     or (i.created_by <> a.id and not octotek_kb_private.can_oversee(p_org, a)) then
    perform octotek_private.fail('import_not_found');
  end if;
  return i;
end;
$$;

-- Checks the arguments every import call shares and opens the target folder as an Editor.
create or replace function octotek_kb_private.import_target(
  p_org uuid,
  a octotek_private.actor,
  p_target uuid,
  p_source_kind text,
  p_source_name text,
  p_entries jsonb,
  p_lock boolean
) returns public.octotek_kb_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if p_target is null or p_source_kind is null or p_source_kind not in ('folder', 'zip')
     or octotek_kb_private.import_source_name(p_source_name) is null
     or p_entries is null or jsonb_typeof(p_entries) <> 'array'
     or jsonb_array_length(p_entries) < 1 then
    perform octotek_private.fail('invalid_request');
  end if;
  if jsonb_array_length(p_entries) > 2000 then
    perform octotek_private.fail('too_many_entries');
  end if;
  select * into r from octotek_kb_private.open_item(p_org, a, p_target, 2, false, p_lock);
  if (r.item).kind = 'file' then
    perform octotek_private.fail('not_a_folder');
  end if;
  if (r.item).status <> 'active' then
    perform octotek_private.fail('item_not_found');
  end if;
  return r.item;
end;
$$;

-- The name of the imported folder or ZIP file as shown in the report. Null when it is not usable.
create or replace function octotek_kb_private.import_source_name(p_name text) returns text
language sql immutable
set search_path = ''
as $$
  select case
    when char_length(n) between 1 and 200 and octotek_private.is_plain_text(n) then n end
  from (select case when char_length(p_name) <= 800
                     then regexp_replace(btrim(p_name), '\s+', ' ', 'g') end as n) x
$$;

-- Decides, without writing, what an import would do with each entry. Entries are judged in order.
-- `known` maps a lower-cased relative path to what is there: e existing folder, n new folder, f new file, x blocked.
-- A file already there whose newest version failed, or is the caller's own unfinished upload, is
-- uploaded again as a new version of the same file: a second import can retry what went wrong.
create or replace function octotek_kb_private.import_plan(
  p_org uuid,
  a octotek_private.actor,
  p_target public.octotek_kb_items,
  p_entries jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits jsonb := octotek_private.org_limits(p_org);
  v_doc_limit numeric := (v_limits ->> 'documents')::numeric;
  v_storage_limit numeric := (v_limits ->> 'storage_bytes')::numeric;
  v_guest boolean := a.role = 'guest';
  u public.octotek_kb_usage;
  v_known jsonb := jsonb_build_object('', jsonb_build_object('t', 'e', 'id', p_target.id, 'path', ''));
  v_folders text[] := '{}';
  v_files jsonb[] := '{}';
  v_uploads integer := 0;
  v_replaced integer := 0;
  v_replace uuid;
  v_skipped integer := 0;
  v_bytes_sum numeric := 0;
  e jsonb;
  v_raw text;
  v_bytes numeric;
  v_segs text[];
  v_clean text[];
  v_count integer;
  v_name text;
  v_reason text;
  v_dir text;
  v_key text;
  v_show text;
  v_parent uuid;
  v_node jsonb;
  v_new text[];
  v_child record;
begin
  select * into u from public.octotek_kb_usage x where x.org_id = p_org;
  for e in select value from jsonb_array_elements(p_entries) loop
    if jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'path') is distinct from 'string'
       or jsonb_typeof(e -> 'bytes') is distinct from 'number' then
      perform octotek_private.fail('invalid_request');
    end if;
    v_raw := e ->> 'path';
    v_bytes := (e ->> 'bytes')::numeric;
    if char_length(v_raw) < 1 or v_bytes <> trunc(v_bytes) or v_bytes > 9000000000000000 then
      perform octotek_private.fail('invalid_request');
    end if;
    v_reason := null;
    v_replace := null;
    v_name := null;
    v_dir := '';
    v_parent := p_target.id;
    v_new := '{}';
    v_clean := '{}';
    v_segs := array(select t.s from unnest(string_to_array(replace(left(v_raw, 1001), '\', '/'), '/'))
                      with ordinality t (s, n)
                     where t.s not in ('', '.') order by t.n);
    v_count := cardinality(v_segs);
    if char_length(v_raw) > 1000 or v_count = 0 or '..' = any (v_segs) then
      v_reason := 'name_invalid';
    elsif right(v_raw, 1) in ('/', '\') or exists (
            select 1 from unnest(v_segs) s
             where s = '__MACOSX' or lower(s) in ('.ds_store', 'thumbs.db', 'desktop.ini')
                or left(s, 1) = '.' or left(s, 2) = '~$') then
      v_reason := 'ignored';
    else
      v_clean := array(select octotek_kb_private.clean_item_name(t.s)
                         from unnest(v_segs) with ordinality t (s, n) order by t.n);
      v_name := v_clean[v_count];
      if array_position(v_clean, null) is not null then
        v_name := null;
        v_reason := 'name_invalid';
      elsif p_target.depth + v_count > 10 then
        v_reason := 'too_deep';
      elsif octotek_kb_private.file_extension(v_name) is null then
        v_reason := 'unsupported_type';
      elsif v_bytes < 1 then
        v_reason := 'empty_file';
      elsif v_bytes > 26214400 then
        v_reason := 'too_large';
      end if;
    end if;

    -- Down the folders of the path: reuse what exists, note what would be new.
    if v_reason is null then
      for n in 1 .. v_count - 1 loop
        v_key := case when v_dir = '' then '' else lower(v_dir) || '/' end || lower(v_clean[n]);
        v_show := case when v_dir = '' then '' else v_dir || '/' end || v_clean[n];
        v_node := v_known -> v_key;
        if v_node is null and v_parent is not null then
          select i.id, i.kind, i.name, i.access_list_id into v_child
            from public.octotek_kb_items i
           where i.org_id = p_org and i.parent_id = v_parent and i.status = 'active'
             and lower(i.name) = lower(v_clean[n]);
          if found then
            v_node := case
              when v_child.kind = 'file' then jsonb_build_object('t', 'x', 'r', 'name_taken')
              when octotek_kb_private.level_on(p_org, a.id, v_guest, v_child.access_list_id) < 2
                then jsonb_build_object('t', 'x', 'r', 'forbidden')
              else jsonb_build_object('t', 'e', 'id', v_child.id,
                     'path', case when v_dir = '' then '' else v_dir || '/' end || v_child.name) end;
            v_known := v_known || jsonb_build_object(v_key, v_node);
          end if;
        end if;
        if v_node is null then
          v_new := v_new || v_show;
          v_parent := null;
          v_dir := v_show;
        elsif v_node ->> 't' = 'x' then
          v_reason := v_node ->> 'r';
          exit;
        elsif v_node ->> 't' = 'f' then
          v_reason := 'duplicate';
          exit;
        else
          v_parent := (v_node ->> 'id')::uuid;
          v_dir := v_node ->> 'path';
        end if;
      end loop;
    end if;

    if v_reason is null then
      v_key := case when v_dir = '' then '' else lower(v_dir) || '/' end || lower(v_name);
      if v_known ? v_key then
        v_reason := 'duplicate';
      elsif v_parent is not null then
        select i.id, i.kind, i.name, i.access_list_id into v_child
          from public.octotek_kb_items i
         where i.org_id = p_org and i.parent_id = v_parent and i.status = 'active'
           and lower(i.name) = lower(v_name);
        if found then
          if v_child.kind = 'file'
             and octotek_kb_private.level_on(p_org, a.id, v_guest, v_child.access_list_id) >= 2
             and exists (
                   select 1 from public.octotek_kb_versions v
                    where v.org_id = p_org and v.item_id = v_child.id
                      and (v.status = 'failed'
                           or (v.status = 'uploading' and v.uploaded_by = a.id))
                      and v.version_no = (select max(x.version_no)
                                            from public.octotek_kb_versions x
                                           where x.org_id = p_org and x.item_id = v_child.id)) then
            v_replace := v_child.id;
            v_name := v_child.name;
          else
            v_reason := 'duplicate';
          end if;
        end if;
      end if;
      if v_reason is not null then
        null;
      elsif v_replace is null and v_doc_limit is not null
            and coalesce(u.documents, 0) + v_uploads - v_replaced + 1 > v_doc_limit then
        v_reason := 'document_limit';
      elsif v_storage_limit is not null
            and coalesce(u.storage_bytes, 0) + v_bytes_sum + v_bytes > v_storage_limit then
        v_reason := 'storage_limit';
      elsif cardinality(v_folders) + cardinality(v_new) > 1000 then
        v_reason := 'limit_reached';
      end if;
    end if;

    if v_reason is null then
      for n in 1 .. cardinality(v_new) loop
        v_known := v_known
          || jsonb_build_object(lower(v_new[n]), jsonb_build_object('t', 'n', 'path', v_new[n]));
      end loop;
      v_known := v_known || jsonb_build_object(v_key, jsonb_build_object('t', 'f'));
      v_folders := v_folders || v_new;
      v_uploads := v_uploads + 1;
      v_replaced := v_replaced + case when v_replace is null then 0 else 1 end;
      v_bytes_sum := v_bytes_sum + v_bytes;
    else
      v_skipped := v_skipped + 1;
    end if;
    v_files := v_files || jsonb_build_object(
      'path', left(v_raw, 1000),
      'bytes', greatest(v_bytes, 0),
      'action', case when v_reason is null then 'upload' else 'skip' end,
      'reason', v_reason,
      'dir', case when v_reason is null then v_dir end,
      'name', case when v_reason is null then v_name end,
      'parentId', case when v_reason is null then v_parent end,
      'itemId', case when v_reason is null then v_replace end);
  end loop;
  return jsonb_build_object(
    'folders', to_jsonb(v_folders),
    'files', to_jsonb(v_files),
    'known', v_known,
    'totals', jsonb_build_object(
      'foldersToCreate', cardinality(v_folders),
      'filesToUpload', v_uploads,
      'filesToReplace', v_replaced,
      'filesSkipped', v_skipped,
      'bytesToUpload', v_bytes_sum));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 7. Imports: functions for signed-in people
-- ---------------------------------------------------------------------------------------------

-- A preview of an import: nothing is written. Needs Editor on the target folder.
create or replace function public.octotek_kb_import_plan(
  p_org uuid,
  p_target uuid,
  p_source_kind text,
  p_source_name text,
  p_entries jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  v_target public.octotek_kb_items :=
    octotek_kb_private.import_target(p_org, a, p_target, p_source_kind, p_source_name, p_entries,
                                     false);
  v_plan jsonb := octotek_kb_private.import_plan(p_org, a, v_target, p_entries);
begin
  return jsonb_build_object(
    'foldersToCreate', v_plan -> 'folders',
    'files', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'path', f.value -> 'path', 'action', f.value -> 'action',
                'reason', f.value -> 'reason',
                'replaces', case when f.value ->> 'itemId' is not null then true end))
                order by f.ordinality), '[]'::jsonb)
                from jsonb_array_elements(v_plan -> 'files') with ordinality f),
    'totals', v_plan -> 'totals',
    -- Guests are not part of the directory, so they are not shown who else is on the folder.
    'audience', case when a.role <> 'guest' then
      octotek_kb_private.audience_json(p_org, v_target.access_list_id) end,
    'widerThanStarter', false);
end;
$$;

-- Files the app left out before the service saw them, as `[{ path, reason }]`. Null when none.
-- Only the reasons the app can have; anything else, or more than 2,000, is refused.
create or replace function octotek_kb_private.import_local_skips(p_skips jsonb) returns jsonb
language plpgsql immutable
set search_path = ''
as $$
begin
  if p_skips is null or jsonb_typeof(p_skips) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_skips) <> 'array' then
    perform octotek_private.fail('invalid_request');
  end if;
  if jsonb_array_length(p_skips) > 2000 then
    perform octotek_private.fail('too_many_entries');
  end if;
  if exists (
       select 1 from jsonb_array_elements(p_skips) e
        where jsonb_typeof(e) <> 'object'
           or jsonb_typeof(e -> 'path') is distinct from 'string'
           or char_length(e ->> 'path') < 1
           or jsonb_typeof(e -> 'reason') is distinct from 'string'
           or e ->> 'reason' not in ('unsafe_path', 'link', 'name_invalid', 'unreadable',
                                     'too_many_files')) then
    perform octotek_private.fail('invalid_request');
  end if;
  return p_skips;
end;
$$;

-- The first signature of this file goes, so the Data API never has two functions to choose from.
drop function if exists public.octotek_kb_import_begin(uuid, uuid, text, text, jsonb, jsonb);

-- Starts an import: plans it again, creates the missing folders and records every entry.
-- p_local_skips are kept as skipped entries after the planned ones, so the saved report is whole.
create or replace function public.octotek_kb_import_begin(
  p_org uuid,
  p_target uuid,
  p_source_kind text,
  p_source_name text,
  p_entries jsonb,
  p_context jsonb default null,
  p_local_skips jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  v_target public.octotek_kb_items :=
    octotek_kb_private.import_target(p_org, a, p_target, p_source_kind, p_source_name, p_entries,
                                     true);
  v_plan jsonb;
  v_known jsonb;
  v_ids jsonb := '{}'::jsonb;
  v_path text;
  v_above text;
  v_parent uuid;
  v_id uuid;
  v_import public.octotek_kb_imports;
  v_folders integer := 0;
  v_files jsonb;
  v_local jsonb := octotek_kb_private.import_local_skips(p_local_skips);
  v_local_count integer := coalesce(jsonb_array_length(v_local), 0);
begin
  -- 30 imports an hour per person per organization, so folders cannot be made without bound.
  if (select count(*) from (select 1 from public.octotek_kb_imports x
                             where x.org_id = p_org and x.created_by = a.id
                               and x.created_at > now() - interval '1 hour'
                             limit 30) recent) >= 30 then
    perform octotek_private.fail('rate_limited');
  end if;
  v_plan := octotek_kb_private.import_plan(p_org, a, v_target, p_entries);
  v_known := v_plan -> 'known';

  -- New folders inherit access from the folder above, exactly as octotek_kb_folder_create does.
  for v_path in select t.value from jsonb_array_elements_text(v_plan -> 'folders') t loop
    v_above := case when position('/' in v_path) = 0 then ''
                    else regexp_replace(v_path, '/[^/]*$', '') end;
    v_parent := coalesce(v_ids ->> lower(v_above), v_known -> lower(v_above) ->> 'id')::uuid;
    begin
      insert into public.octotek_kb_items (org_id, parent_id, kind, name, access_list_id,
                                          depth, created_by)
        select p_org, p.id, 'folder', regexp_replace(v_path, '^.*/', ''), p.access_list_id,
               p.depth + 1, a.id
          from public.octotek_kb_items p
         where p.org_id = p_org and p.id = v_parent
        returning id into v_id;
    exception when unique_violation then
      perform octotek_private.fail('name_taken');
    end;
    v_ids := v_ids || jsonb_build_object(lower(v_path), v_id);
    v_folders := v_folders + 1;
  end loop;

  insert into public.octotek_kb_imports
      (org_id, target_item_id, source_kind, source_name, folders_created, files_planned,
       files_skipped, bytes_planned, created_by)
    values (p_org, v_target.id, p_source_kind,
            octotek_kb_private.import_source_name(p_source_name), v_folders,
            (v_plan -> 'totals' ->> 'filesToUpload')::integer,
            (v_plan -> 'totals' ->> 'filesSkipped')::integer + v_local_count,
            (v_plan -> 'totals' ->> 'bytesToUpload')::bigint, a.id)
    returning * into v_import;
  insert into public.octotek_kb_import_entries
      (import_id, seq, org_id, rel_path, parent_id, name, item_id, outcome, reason, bytes)
    select v_import.id, f.ordinality, p_org, f.value ->> 'path',
           case when f.value ->> 'action' = 'upload' then
             coalesce(f.value ->> 'parentId', v_ids ->> lower(f.value ->> 'dir'))::uuid end,
           f.value ->> 'name',
           (f.value ->> 'itemId')::uuid,
           case when f.value ->> 'action' = 'upload' then 'planned' else 'skipped' end,
           f.value ->> 'reason',
           (f.value ->> 'bytes')::bigint
      from jsonb_array_elements(v_plan -> 'files') with ordinality f;
  if v_local_count > 0 then
    insert into public.octotek_kb_import_entries
        (import_id, seq, org_id, rel_path, outcome, reason, bytes)
      select v_import.id, jsonb_array_length(v_plan -> 'files') + k.ordinality, p_org,
             left(k.value ->> 'path', 1000), 'skipped', k.value ->> 'reason', 0
        from jsonb_array_elements(v_local) with ordinality k;
  end if;

  -- One row for the whole import: a row per file or folder would hit the hourly cap.
  perform octotek_private.audit(p_org, a, 'kb.import_started', 'kb_item', v_target.id::text,
    v_target.name, null,
    jsonb_build_object('importId', v_import.id, 'sourceKind', v_import.source_kind,
                       'sourceName', v_import.source_name, 'folders', v_folders,
                       'files', v_import.files_planned, 'skipped', v_import.files_skipped,
                       'bytes', v_import.bytes_planned), p_context);

  -- One row per entry of the call; the local skips are only in the report.
  select coalesce(jsonb_agg(jsonb_build_object(
             'path', e.rel_path, 'parentId', e.parent_id, 'name', e.name, 'itemId', e.item_id,
             'action', case when e.outcome = 'planned' then 'upload' else 'skip' end,
             'reason', e.reason) order by e.seq), '[]'::jsonb)
    into v_files
    from public.octotek_kb_import_entries e
   where e.import_id = v_import.id and e.seq <= jsonb_array_length(v_plan -> 'files');
  return jsonb_build_object(
    'importId', v_import.id,
    'folders', (select coalesce(jsonb_object_agg(k.node ->> 'path', v_ids -> k.key), '{}'::jsonb)
                  from jsonb_each(v_known) k (key, node) where v_ids ? k.key),
    'files', v_files,
    'totals', octotek_kb_private.import_json(v_import) -> 'totals');
end;
$$;

-- An import with its totals and the report: every entry that failed or was skipped.
create or replace function public.octotek_kb_import_get(
  p_org uuid,
  p_import uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  i public.octotek_kb_imports := octotek_kb_private.open_import(p_org, a, p_import, false);
begin
  return octotek_kb_private.import_json(i) || jsonb_build_object(
    'report', (select coalesce(jsonb_agg(jsonb_build_object(
                 'path', e.rel_path, 'outcome', e.outcome, 'reason', e.reason,
                 'bytes', e.bytes, 'itemId', e.item_id) order by e.seq), '[]'::jsonb)
                 from public.octotek_kb_import_entries e
                where e.import_id = i.id and e.outcome in ('failed', 'skipped')));
end;
$$;

-- The caller's last 20 imports. Owners and admins of a team get the organization's.
create or replace function public.octotek_kb_import_list(p_org uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, false);
  v_all boolean := octotek_kb_private.can_oversee(p_org, a);
begin
  return jsonb_build_object('imports', coalesce((
    select jsonb_agg(octotek_kb_private.import_json(x) order by x.created_at desc, x.id)
      from (select i.* from public.octotek_kb_imports i
             where i.org_id = p_org and (v_all or i.created_by = a.id)
             order by i.created_at desc, i.id limit 20) x), '[]'::jsonb));
end;
$$;

-- Marks an import done or canceled. Files never uploaded are reported as skipped: `canceled` when
-- the import was canceled, `not_uploaded` otherwise.
create or replace function public.octotek_kb_import_finish(
  p_org uuid,
  p_import uuid,
  p_canceled boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_kb_private.enter(p_org, true);
  i public.octotek_kb_imports := octotek_kb_private.open_import(p_org, a, p_import, true);
begin
  if i.status = 'running' then
    perform octotek_kb_private.import_close(
      i.id, case when coalesce(p_canceled, false) then 'canceled' else 'done' end);
    select * into i from public.octotek_kb_imports x where x.id = p_import;
  end if;
  return octotek_kb_private.import_json(i);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 8. Uploading as part of an import
-- ---------------------------------------------------------------------------------------------

-- The 0007 signature goes, so the Data API never has two functions to choose from.
drop function if exists public.octotek_kb_upload_begin(uuid, uuid, uuid, text, bigint, text, text);

-- As in 0007. With p_import, the upload is linked to its planned entry of that import: a new file
-- by p_parent and p_name, or with p_item the new version of a file the import planned to replace.
create or replace function public.octotek_kb_upload_begin(
  p_org uuid,
  p_parent uuid,
  p_item uuid,
  p_name text,
  p_bytes bigint,
  p_mime text,
  p_sha256 text,
  p_import uuid default null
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
  v_seq integer;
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
    if p_import is not null then
      -- Only the person who started a running import, and only for a file it planned here.
      select e.seq into v_seq
        from public.octotek_kb_imports i
        join public.octotek_kb_import_entries e on e.import_id = i.id
       where i.org_id = p_org and i.id = p_import and i.created_by = a.id
         and i.status = 'running'
         and e.parent_id = p_parent and lower(e.name) = lower(v_name) and e.outcome = 'planned'
         and e.item_id is null
       for update of e;
      if not found then
        perform octotek_private.fail('import_not_found');
      end if;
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
    if v_seq is not null then
      update public.octotek_kb_import_entries e
         set item_id = v_item.id, outcome = 'uploaded'
       where e.import_id = p_import and e.seq = v_seq;
      update public.octotek_kb_imports set updated_at = now() where id = p_import;
    end if;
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
    if p_import is not null then
      -- Only the person who started a running import, and only for a file it planned to replace.
      select e.seq into v_seq
        from public.octotek_kb_imports i
        join public.octotek_kb_import_entries e on e.import_id = i.id
       where i.org_id = p_org and i.id = p_import and i.created_by = a.id
         and i.status = 'running'
         and e.item_id = p_item and e.outcome = 'planned'
       for update of e;
      if not found then
        perform octotek_private.fail('import_not_found');
      end if;
      update public.octotek_kb_import_entries e
         set outcome = 'uploaded'
       where e.import_id = p_import and e.seq = v_seq;
      update public.octotek_kb_imports set updated_at = now() where id = p_import;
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

-- ---------------------------------------------------------------------------------------------
-- 9. For the knowledge service (service_role only)
-- ---------------------------------------------------------------------------------------------

-- As in 0007, plus imports: one idle for a day is closed, one finished 90 days ago is removed.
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
  v_import uuid;
  v_closed integer := 0;
  v_removed integer;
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
  for v_import in
    select i.id from public.octotek_kb_imports i
     where i.status = 'running' and i.updated_at < now() - interval '1 day'
     order by i.updated_at
     limit v_limit
     for update skip locked
  loop
    perform octotek_kb_private.import_close(v_import, 'done');
    v_closed := v_closed + 1;
  end loop;
  delete from public.octotek_kb_imports i
   where i.id in (select d.id from public.octotek_kb_imports d
                   where d.finished_at < now() - interval '90 days'
                   order by d.finished_at limit v_limit);
  get diagnostics v_removed = row_count;
  select coalesce(jsonb_agg(w.id), '[]'::jsonb) into v_waiting
    from (select v.id from public.octotek_kb_versions v
           where v.status = 'queued'
              or (v.status = 'processing' and v.updated_at < now() - interval '15 minutes')
           order by v.updated_at limit v_limit) w;
  select coalesce(jsonb_agg(b.storage_key), '[]'::jsonb) into v_blobs
    from (select d.storage_key from public.octotek_kb_blob_deletes d
           order by d.queued_at limit v_limit) b;
  return jsonb_build_object('waiting', v_waiting, 'blobDeletes', v_blobs,
                            'importsClosed', v_closed, 'importsRemoved', v_removed);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 10. Who may run what
-- ---------------------------------------------------------------------------------------------
-- As in 0006 and 0007: take everything from everyone, then give each function to exactly one role.
do $$
declare
  f record;
  groups text[] := array[
    'octotek_org_group_list', 'octotek_org_group_create', 'octotek_org_group_update',
    'octotek_org_group_delete', 'octotek_org_group_members_add',
    'octotek_org_group_members_remove'];
  policy_helpers text[] := array['my_org_ids', 'my_directory_org_ids', 'my_admin_org_ids',
                                 'my_list_ids'];
begin
  for f in
    select p.oid::regprocedure as signature, n.nspname as schema_name, p.proname as name
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('octotek_private', 'octotek_kb_private')
        or (n.nspname = 'public'
            and (p.proname like 'octotek\_kb\_%' or p.proname = any (groups)))
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',
      f.signature);
    if f.schema_name = 'public' and f.name like 'octotek\_kb\_worker\_%' then
      execute format('grant execute on function %s to service_role', f.signature);
    elsif f.schema_name = 'public' then
      execute format('grant execute on function %s to authenticated', f.signature);
    elsif f.name = any (policy_helpers) then
      execute format('grant execute on function %s to authenticated', f.signature);
    end if;
  end loop;
end;
$$;

-- Items unshared before this migration kept an empty own list and still showed as shared.
do $$
declare
  l record;
begin
  for l in
    select x.org_id, x.id from public.octotek_kb_access_lists x
     where x.parent_list_id is not null and x.item_id is not null
       and not exists (select 1 from public.octotek_kb_access_grants g where g.list_id = x.id)
  loop
    perform octotek_kb_private.fold_empty_list(l.org_id, l.id);
  end loop;
end;
$$;

commit;
