-- OctoTEK organization knowledge base: access for outside AI apps (Claude, ChatGPT and others).
--
-- Off for every organization. Only OctoTEK staff can allow it, one organization at a time, and
-- owners and admins can ask for that. Then an owner or admin chooses what stays out and switches
-- it on, or off again. A person then
-- connects an app once and the app reads what that person may read, and nothing else.
--
-- Safe to run again. Run it as the role that owns the functions of 0007 to 0009. After running
-- any of 0006 to 0010 again, run the later ones again too, this one last.

begin;

-- Give up rather than hold up everyone behind this migration; it is safe to run again.
set local lock_timeout = '10s';

-- ---------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------
-- All in the private schema: only the functions below read or write them.

-- No row means off. Outside access needs both switches: OctoTEK's and the organization's own.
create table if not exists octotek_kb_private.outside_settings (
  org_id uuid primary key references public.octotek_orgs (id) on delete cascade,
  staff_on boolean not null default false,
  staff_changed_at timestamptz,
  staff_changed_by text,
  -- OctoTEK's switch only allows it. An owner or admin then chooses what stays out and starts it.
  org_on boolean not null default false,
  -- Apps that run on a person's own computer (Claude Code and the like).
  local_on boolean not null default false,
  requested_at timestamptz,
  requested_by uuid,
  request_note text check (char_length(request_note) <= 500)
);

-- Departments and folders no outside app may read, with everything inside them.
create table if not exists octotek_kb_private.outside_kept_out (
  org_id uuid not null,
  item_id uuid not null,
  primary key (org_id, item_id),
  foreign key (org_id, item_id) references public.octotek_kb_items (org_id, id) on delete cascade
);

-- People whose access an owner or admin ended. They cannot connect again until it is allowed.
create table if not exists octotek_kb_private.outside_blocked (
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  blocked_at timestamptz not null default now(),
  blocked_by text,
  primary key (org_id, user_id)
);

-- One app connected by one person to one organization. An ended connection never works again.
create table if not exists octotek_kb_private.outside_connections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  app text not null check (app in ('claude', 'chatgpt', 'local')),
  client_name text not null check (char_length(client_name) <= 80),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  requests bigint not null default 0,
  ended_at timestamptz,
  end_reason text check (end_reason in
    ('disconnected', 'replaced', 'turned_off', 'member_left'))
);
create index if not exists outside_connections_org
  on octotek_kb_private.outside_connections (org_id, created_at desc);
create index if not exists outside_connections_user
  on octotek_kb_private.outside_connections (user_id);

-- A sign-in an app has started and a person has not finished yet. Lives ten minutes.
create table if not exists octotek_kb_private.outside_sign_ins (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.octotek_orgs (id) on delete cascade,
  app text not null check (app in ('claude', 'chatgpt', 'local')),
  client_name text not null check (char_length(client_name) <= 80),
  return_host text not null check (char_length(return_host) <= 255),
  created_at timestamptz not null default now(),
  approved_by uuid references auth.users (id) on delete cascade,
  code_hash text check (code_hash ~ '^[0-9a-f]{64}$'),
  used_at timestamptz
);
create index if not exists outside_sign_ins_age
  on octotek_kb_private.outside_sign_ins (created_at);

revoke all on octotek_kb_private.outside_settings, octotek_kb_private.outside_kept_out,
  octotek_kb_private.outside_connections, octotek_kb_private.outside_sign_ins,
  octotek_kb_private.outside_blocked
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 2. Rules
-- ---------------------------------------------------------------------------------------------
create or replace function octotek_kb_private.outside_on(p_org uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from octotek_kb_private.outside_settings s
      join public.octotek_orgs o on o.id = s.org_id
     where s.org_id = p_org and s.staff_on and s.org_on
       and o.status = 'active' and o.kind = 'team')
$$;

create or replace function octotek_kb_private.outside_end(
  p_org uuid,
  p_user uuid,
  p_app text,
  p_reason text
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update octotek_kb_private.outside_connections c
     set ended_at = now(), end_reason = p_reason
   where c.org_id = p_org and c.ended_at is null
     and (p_user is null or c.user_id = p_user)
     and (p_app is null or c.app = p_app);
  get diagnostics v_count = row_count;
  -- A yes given before must not become a connection after. (Replacing one is part of a yes.)
  if p_reason <> 'replaced' then
    delete from octotek_kb_private.outside_sign_ins x
     where x.org_id = p_org and x.used_at is null
       and (p_user is null or x.approved_by = p_user)
       and (p_app is null or x.app = p_app);
  end if;
  return v_count;
end;
$$;

-- Someone who leaves, is suspended or becomes a guest loses their connections for good: being
-- invited back must not wake up an app they connected long ago.
create or replace function octotek_kb_private.outside_member_changed() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform octotek_kb_private.outside_end(old.org_id, old.user_id, null, 'member_left');
  return null;
end;
$$;

drop trigger if exists octotek_org_members_outside_changed on public.octotek_org_members;
create trigger octotek_org_members_outside_changed
  after update of status, role on public.octotek_org_members
  for each row when (new.status <> 'active' or new.role = 'guest')
  execute function octotek_kb_private.outside_member_changed();
drop trigger if exists octotek_org_members_outside_deleted on public.octotek_org_members;
create trigger octotek_org_members_outside_deleted
  after delete on public.octotek_org_members
  for each row execute function octotek_kb_private.outside_member_changed();

-- Which connection a retrieval came through; null for everything inside Pintella. After the
-- triggers: a search locks the members first and this table second, and so does this file.
alter table public.octotek_kb_retrievals add column if not exists connection_id uuid;

-- A connection works for 90 days in all and ends after 30 days without use.
create or replace function octotek_kb_private.outside_live(
  c octotek_kb_private.outside_connections
) returns boolean
language sql stable
set search_path = ''
as $$
  select c.ended_at is null
     and c.created_at > now() - interval '90 days'
     and coalesce(c.last_used_at, c.created_at) > now() - interval '30 days'
$$;

-- May p_user use p_app here? Null when they may, else why not.
create or replace function octotek_kb_private.outside_refusal(
  p_org uuid,
  p_user uuid,
  p_app text
) returns text
language sql stable security definer
set search_path = ''
as $$
  select case
    when not exists (select 1 from public.octotek_org_members m
                      where m.org_id = p_org and m.user_id = p_user and m.status = 'active')
      then 'org_not_found'
    when not exists (select 1 from auth.users u
                      where u.id = p_user and u.deleted_at is null
                        and (u.banned_until is null or u.banned_until <= now()))
      then 'not_signed_in'
    when not octotek_kb_private.outside_on(p_org) then 'outside_off'
    when exists (select 1 from public.octotek_org_members m
                  where m.org_id = p_org and m.user_id = p_user and m.role = 'guest')
      then 'forbidden'
    when exists (select 1 from octotek_kb_private.outside_blocked b
                  where b.org_id = p_org and b.user_id = p_user)
      then 'outside_blocked'
    when p_app = 'local' and not exists (
      select 1 from octotek_kb_private.outside_settings s
       where s.org_id = p_org and s.local_on) then 'app_not_allowed'
  end
$$;

-- The connection this transaction acts for. Only outside_begin sets it, and only for the rest
-- of its transaction; nobody can set it through the Data API.
create or replace function octotek_kb_private.outside_connection() returns uuid
language sql stable
set search_path = ''
as $$
  select nullif(current_setting('octotek_kb.connection', true), '')::uuid
$$;

create or replace function octotek_kb_private.outside_check(p_connection uuid, p_org uuid)
returns octotek_kb_private.outside_connections
language plpgsql
security definer
set search_path = ''
as $$
declare
  c octotek_kb_private.outside_connections;
  v_refusal text;
begin
  select * into c from octotek_kb_private.outside_connections x
   where x.id = p_connection and x.org_id = p_org;
  if c.id is null or not octotek_kb_private.outside_live(c) then
    perform octotek_private.fail('connection_ended');
  end if;
  v_refusal := octotek_kb_private.outside_refusal(c.org_id, c.user_id, c.app);
  -- Switching off ends connections, so a live one that is "off" is only paused.
  if v_refusal = 'outside_off' then
    perform octotek_private.fail('org_suspended');
  elsif v_refusal is not null then
    perform octotek_private.fail('connection_ended');
  end if;
  return c;
end;
$$;

create or replace function octotek_kb_private.outside_turn(p_org uuid, p_user uuid) returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('octotek_kb.outside:' || p_org || p_user, 0))
$$;

-- Starts a read for a connection: from here on this transaction is the person who connected
-- it, so every rule below applies to them as it does in Pintella.
create or replace function octotek_kb_private.outside_begin(p_connection uuid, p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c octotek_kb_private.outside_connections;
begin
  -- One at a time per person (log_retrieval counts on it too). Waiting here holds nothing, so a
  -- busy app does not keep the organization from being changed.
  perform octotek_kb_private.outside_turn(p_org, (
    select x.user_id from octotek_kb_private.outside_connections x
     where x.id = p_connection and x.org_id = p_org));
  -- Every change to an organization locks it first and its connections after. The same order
  -- here, or switching off would collide with the searches it is meant to stop.
  perform 1 from public.octotek_orgs o where o.id = p_org for key share;
  -- This lock comes before the check, so a connection's requests are counted one after the other and one
  -- that is being ended is seen as ended.
  perform 1 from octotek_kb_private.outside_connections x
    where x.id = p_connection and x.org_id = p_org for update;
  c := octotek_kb_private.outside_check(p_connection, p_org);
  update octotek_kb_private.outside_connections x
     set last_used_at = now(), requests = x.requests + 1
   where x.id = c.id;
  perform set_config('request.jwt.claim.sub', c.user_id::text, true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', c.user_id, 'role', 'authenticated')::text, true);
  perform set_config('octotek_kb.connection', c.id::text, true);
end;
$$;

-- Everything inside what the organization keeps from outside apps. Worked out on each use, so
-- a file moved in or out is covered at once.
create or replace function octotek_kb_private.outside_hidden(p_org uuid) returns uuid[]
language sql stable security definer
set search_path = ''
as $$
  with recursive tree as (
    select k.item_id as id from octotek_kb_private.outside_kept_out k where k.org_id = p_org
    union
    select i.id from public.octotek_kb_items i
      join tree on tree.id = i.parent_id
     where i.org_id = p_org
  )
  select coalesce(array_agg(tree.id), '{}') from tree
$$;

-- As in 0007 for people in Pintella: 120 retrievals a minute. Outside apps have their own
-- allowance, so neither uses up the other's: 60 a minute, and per day 1,000 searches and 500
-- different documents opened. It is per person, however many apps they connect.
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
  v_connection uuid := octotek_kb_private.outside_connection();
  v_via text := p_via;
  v_allowed integer := case when v_connection is null then 120 else 60 end;
  v_recent integer;
  v_documents integer;
begin
  if p_via is null or p_via not in ('app', 'cli', 'agent', 'mcp', 'console') then
    perform octotek_private.fail('invalid_request');
  end if;
  if v_connection is not null then
    v_via := 'mcp';
  elsif p_via = 'mcp' then
    -- Only a real connection may be recorded as one.
    v_via := 'app';
  end if;
  -- One at a time per person, so several apps at once cannot count past the limits.
  if v_connection is not null then
    perform octotek_kb_private.outside_turn(p_org, p_user);
  end if;
  select count(*) into v_recent
    from (select 1 from public.octotek_kb_retrievals r
           where r.org_id = p_org and r.user_id = p_user
             and r.at > now() - interval '1 minute'
             and (r.connection_id is null) = (v_connection is null)
           limit v_allowed) x;
  if v_recent >= v_allowed then
    perform octotek_private.fail('rate_limited');
  end if;
  if v_connection is not null and p_kind = 'search' then
    if (select count(*) from public.octotek_kb_retrievals r
         where r.org_id = p_org and r.user_id = p_user and r.connection_id is not null
           and r.kind = 'search' and r.at > now() - interval '1 day') >= 1000 then
      perform octotek_private.fail('daily_limit');
    end if;
  elsif v_connection is not null then
    select count(*) into v_documents
      from (select x.id
              from public.octotek_kb_retrievals r, unnest(r.item_ids) x (id)
             where r.org_id = p_org and r.user_id = p_user and r.connection_id is not null
               and r.kind = p_kind and r.at > now() - interval '1 day'
            union
            select n.id from unnest(p_items) n (id)) seen;
    if v_documents > 500 then
      perform octotek_private.fail('daily_limit');
    end if;
  end if;
  insert into public.octotek_kb_retrievals
    (org_id, user_id, via, kind, item_ids, result_count, connection_id)
    values (p_org, p_user, v_via, p_kind, coalesce(p_items, '{}'),
            coalesce(cardinality(p_items), 0), v_connection);
end;
$$;

-- As in 0007, and passages an outside app may not have are never looked at. (`not in` a
-- subquery, because it is hashed: thousands of hidden items cost next to nothing.)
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
  -- Empty for everyone in Pintella; for an outside app, what the organization keeps from it.
  v_hidden uuid[];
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
  if octotek_kb_private.outside_connection() is not null then
    v_hidden := octotek_kb_private.outside_hidden(p_org);
  end if;
  v_hidden := coalesce(v_hidden, '{}');

  if v_q is not null and cardinality(v_lists) > 0 then
    select u.chunks into v_total from public.octotek_kb_usage u where u.org_id = p_org;
    if coalesce(v_total, 0) <= 20000 then
      -- offset 0 keeps the planner from pushing the order into the index: an exact scan.
      v_vec := array(
        select x.id from (
          select c.id, c.embedding operator(extensions.<=>) v_q as distance
            from public.octotek_kb_chunks c
           where c.org_id = p_org and c.live and c.access_list_id = any (v_lists)
             and c.item_id not in (select unnest(v_hidden))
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
             and c.item_id not in (select unnest(v_hidden))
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
             and c.item_id not in (select unnest(v_hidden))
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

-- ---------------------------------------------------------------------------------------------
-- 3. For people in the organization
-- ---------------------------------------------------------------------------------------------
-- Does ending p_user's connection also keep them from connecting again? It does when an owner or
-- admin ends someone else's, except that an admin cannot shut out an owner.
create or replace function octotek_kb_private.outside_blocks(
  p_org uuid,
  p_user uuid,
  a octotek_private.actor
) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select a.rank >= 2 and p_user <> a.id and not exists (
    select 1 from public.octotek_org_members m
     where m.org_id = p_org and m.user_id = p_user and m.status = 'active'
       and octotek_private.role_rank(m.role) > a.rank)
$$;

create or replace function octotek_kb_private.outside_connection_json(
  c octotek_kb_private.outside_connections,
  a octotek_private.actor
) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id,
    'app', c.app,
    'clientName', c.client_name,
    'userId', c.user_id,
    'email', (select lower(u.email) from auth.users u where u.id = c.user_id),
    'createdAt', c.created_at,
    'lastUsedAt', c.last_used_at,
    'expiresAt', c.created_at + interval '90 days',
    'requests', c.requests,
    'blocks', octotek_kb_private.outside_blocks(c.org_id, c.user_id, a))
$$;

-- Owners and admins get the settings, every department and every connection; members get
-- whether it is on and their own connections. The departments include ones an admin is not on:
-- they cannot keep out what they do not know of, and it is the name alone.
create or replace function public.octotek_kb_outside_get(p_org uuid) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_read(p_org, 1, true);
  s octotek_kb_private.outside_settings;
  v_admin boolean := a.rank >= 2;
begin
  select * into s from octotek_kb_private.outside_settings x where x.org_id = p_org;
  return jsonb_build_object(
    'on', octotek_kb_private.outside_on(p_org),
    'staffOn', coalesce(s.staff_on, false),
    'orgOn', coalesce(s.org_on, false),
    'suspended', exists (select 1 from public.octotek_orgs o
                          where o.id = p_org and o.status <> 'active'),
    'blocked', exists (select 1 from octotek_kb_private.outside_blocked b
                        where b.org_id = p_org and b.user_id = a.id),
    'blockedPeople', case when v_admin then coalesce((
      select jsonb_agg(jsonb_build_object('userId', b.user_id, 'email', lower(u.email),
               'blockedAt', b.blocked_at, 'blockedBy', b.blocked_by)
               order by b.blocked_at desc, b.user_id)
        from octotek_kb_private.outside_blocked b
        join auth.users u on u.id = b.user_id
        join public.octotek_org_members m
          on m.org_id = b.org_id and m.user_id = b.user_id and m.status = 'active'
       where b.org_id = p_org), '[]'::jsonb) end,
    'localOn', coalesce(s.local_on, false),
    'requestedAt', case when v_admin then s.requested_at end,
    'requestedBy', case when v_admin then
      (select lower(u.email) from auth.users u where u.id = s.requested_by) end,
    'departments', case when v_admin then coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name,
               'keptOut', exists (select 1 from octotek_kb_private.outside_kept_out k
                                   where k.org_id = p_org and k.item_id = i.id))
               order by lower(i.name), i.id)
        from public.octotek_kb_items i
       where i.org_id = p_org and i.kind = 'department' and i.status = 'active'), '[]'::jsonb) end,
    'connections', coalesce((
      select jsonb_agg(octotek_kb_private.outside_connection_json(c, a)
                       order by c.created_at desc, c.id)
        from octotek_kb_private.outside_connections c
       where c.org_id = p_org and octotek_kb_private.outside_live(c)
         and (v_admin or c.user_id = a.id)), '[]'::jsonb));
end;
$$;

-- Asks OctoTEK to switch it on. Asking again only renews the note.
create or replace function public.octotek_kb_outside_ask(
  p_org uuid,
  p_note text default null,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
  v_note text := nullif(btrim(p_note), '');
begin
  if char_length(v_note) > 500 or not octotek_private.is_plain_text(
       regexp_replace(coalesce(v_note, ''), '[\r\n\t]', ' ', 'g')) then
    perform octotek_private.fail('invalid_request');
  end if;
  if exists (select 1 from octotek_kb_private.outside_settings s
              where s.org_id = p_org and s.staff_on) then
    return public.octotek_kb_outside_get(p_org);
  end if;
  insert into octotek_kb_private.outside_settings (org_id, requested_at, requested_by, request_note)
    values (p_org, now(), a.id, v_note)
    on conflict (org_id) do update
      set requested_at = excluded.requested_at, requested_by = excluded.requested_by,
          request_note = excluded.request_note;
  perform octotek_private.audit(p_org, a, 'kb.outside_requested', 'org', p_org::text, null,
    null, null, p_context);
  return public.octotek_kb_outside_get(p_org);
end;
$$;

-- Changes the organization's own settings. Null leaves a switch as it is, and departments come as
-- changes, not as a whole list: a page someone left open cannot undo what another admin did.
-- Switching off, or no longer allowing apps on a computer, ends the connections it covers.
create or replace function public.octotek_kb_outside_update(
  p_org uuid,
  p_on boolean default null,
  p_local boolean default null,
  p_keep_out jsonb default '[]'::jsonb,
  p_let_in jsonb default '[]'::jsonb,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
  s octotek_kb_private.outside_settings;
  n octotek_kb_private.outside_settings;
  v_keep uuid[];
  v_let uuid[];
  v_kept jsonb;
  v_opened jsonb;
  v_ended integer := 0;
begin
  if jsonb_typeof(p_keep_out) is distinct from 'array'
     or jsonb_typeof(p_let_in) is distinct from 'array' then
    perform octotek_private.fail('invalid_request');
  end if;
  if jsonb_array_length(p_keep_out) > 1000 or jsonb_array_length(p_let_in) > 1000 then
    perform octotek_private.fail('invalid_request');
  end if;
  select * into s from octotek_kb_private.outside_settings x where x.org_id = p_org for update;
  if s.org_id is null or not s.staff_on then
    perform octotek_private.fail('outside_off');
  end if;
  begin
    v_keep := array(select distinct value::uuid from jsonb_array_elements_text(p_keep_out));
    v_let := array(select distinct value::uuid from jsonb_array_elements_text(p_let_in));
  exception when others then
    perform octotek_private.fail('invalid_request');
  end;
  if exists (select 1 from unnest(v_keep) w (id)
              where not exists (select 1 from public.octotek_kb_items i
                                 where i.org_id = p_org and i.id = w.id and i.kind = 'department')) then
    perform octotek_private.fail('item_not_found');
  end if;
  with gone as (
    delete from octotek_kb_private.outside_kept_out k
     where k.org_id = p_org and k.item_id = any (v_let) and k.item_id <> all (v_keep)
    returning k.item_id)
  select coalesce(jsonb_agg(i.name order by lower(i.name)), '[]'::jsonb) into v_opened
    from gone join public.octotek_kb_items i on i.org_id = p_org and i.id = gone.item_id;
  with added as (
    insert into octotek_kb_private.outside_kept_out (org_id, item_id)
      select p_org, w.id from unnest(v_keep) w (id)
      on conflict do nothing
    returning item_id)
  select coalesce(jsonb_agg(i.name order by lower(i.name)), '[]'::jsonb) into v_kept
    from added join public.octotek_kb_items i on i.org_id = p_org and i.id = added.item_id;
  update octotek_kb_private.outside_settings x
     set org_on = coalesce(p_on, x.org_on), local_on = coalesce(p_local, x.local_on)
   where x.org_id = p_org
  returning * into n;
  if not n.org_on then
    v_ended := octotek_kb_private.outside_end(p_org, null, null, 'turned_off');
  elsif not n.local_on then
    v_ended := octotek_kb_private.outside_end(p_org, null, 'local', 'turned_off');
  end if;
  if n is distinct from s or v_kept <> '[]' or v_opened <> '[]' then
    perform octotek_private.audit(p_org, a, 'kb.outside_changed', 'org', p_org::text, null,
      jsonb_build_object('on', s.org_on, 'local', s.local_on),
      jsonb_build_object('on', n.org_on, 'local', n.local_on, 'keptOut', v_kept,
        'letIn', v_opened, 'ended', v_ended), p_context);
  end if;
  return public.octotek_kb_outside_get(p_org);
end;
$$;

-- Your own connection, or anyone's for an owner or admin. Ending someone else's ends all of
-- theirs and keeps them from connecting again (see outside_blocks). Works while suspended too.
create or replace function public.octotek_kb_outside_disconnect(
  p_org uuid,
  p_connection uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 1, true);
  c octotek_kb_private.outside_connections;
  v_blocks boolean;
begin
  select * into c from octotek_kb_private.outside_connections x
   where x.id = p_connection and x.org_id = p_org and (a.rank >= 2 or x.user_id = a.id);
  if c.id is null then
    perform octotek_private.fail('connection_not_found');
  end if;
  v_blocks := octotek_kb_private.outside_blocks(p_org, c.user_id, a);
  -- The app may have connected again since the page was opened, which replaced the connection
  -- shown there. Ending someone's access is about the person, so it still counts.
  if c.ended_at is not null and not (v_blocks and c.end_reason = 'replaced') then
    perform octotek_private.fail('connection_not_found');
  end if;
  -- Also marks a replaced one, so the same old page cannot undo a later yes.
  update octotek_kb_private.outside_connections x
     set ended_at = coalesce(x.ended_at, now()), end_reason = 'disconnected'
   where x.id = c.id;
  if v_blocks then
    insert into octotek_kb_private.outside_blocked (org_id, user_id, blocked_by)
      values (p_org, c.user_id, a.email)
      on conflict do nothing;
    perform octotek_kb_private.outside_end(p_org, c.user_id, null, 'disconnected');
  end if;
  perform octotek_private.audit(p_org, a, 'kb.outside_disconnected', 'connection', c.id::text,
    (select lower(u.email) from auth.users u where u.id = c.user_id),
    jsonb_build_object('app', c.app), jsonb_build_object('blocked', v_blocks), p_context);
  return public.octotek_kb_outside_get(p_org);
end;
$$;

-- Lets someone connect again. Nobody lifts their own block, except an owner.
create or replace function public.octotek_kb_outside_unblock(
  p_org uuid,
  p_user uuid,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.begin_change(p_org, 2);
begin
  if p_user = a.id and a.rank < octotek_private.role_rank('owner') then
    perform octotek_private.fail('forbidden');
  end if;
  if not exists (select 1 from public.octotek_org_members m
                  where m.org_id = p_org and m.user_id = p_user and m.status = 'active') then
    perform octotek_private.fail('member_not_found');
  end if;
  delete from octotek_kb_private.outside_blocked b where b.org_id = p_org and b.user_id = p_user;
  if found then
    perform octotek_private.audit(p_org, a, 'kb.outside_unblocked', 'user', p_user::text,
      (select lower(u.email) from auth.users u where u.id = p_user), null, null, p_context);
  end if;
  return public.octotek_kb_outside_get(p_org);
end;
$$;

-- What the consent page shows: which app, which organization, and whether the signed-in person
-- may connect it. A sign-in that is unknown, used or older than ten minutes is not found.
create or replace function public.octotek_kb_outside_sign_in(p_sign_in uuid) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.caller();
  r octotek_kb_private.outside_sign_ins;
  o public.octotek_orgs;
  v_refusal text;
begin
  select * into r from octotek_kb_private.outside_sign_ins x
   where x.id = p_sign_in and x.approved_by is null and x.created_at > now() - interval '10 minutes';
  if r.id is null then
    perform octotek_private.fail('sign_in_not_found');
  end if;
  v_refusal := octotek_kb_private.outside_refusal(r.org_id, a.id, r.app);
  select * into o from public.octotek_orgs x where x.id = r.org_id;
  return jsonb_build_object(
    'id', r.id,
    'app', r.app,
    'clientName', r.client_name,
    'returnHost', r.return_host,
    'refusal', v_refusal,
    -- The name is for members only.
    'orgName', case when v_refusal is distinct from 'org_not_found' then o.name end,
    'keepsSomeOut', v_refusal is null and exists (select 1 from octotek_kb_private.outside_kept_out k
                             where k.org_id = r.org_id));
end;
$$;

-- The person's yes. p_code_hash is the hash of a one-time code only their browser gets.
create or replace function public.octotek_kb_outside_approve(
  p_sign_in uuid,
  p_code_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor := octotek_private.caller();
  r octotek_kb_private.outside_sign_ins;
  v_refusal text;
begin
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then
    perform octotek_private.fail('invalid_request');
  end if;
  -- The organization first, as everywhere: a disconnect under way counts before this yes does.
  perform 1 from public.octotek_orgs o
    where o.id = (select x.org_id from octotek_kb_private.outside_sign_ins x where x.id = p_sign_in)
    for key share;
  select * into r from octotek_kb_private.outside_sign_ins x
   where x.id = p_sign_in and x.approved_by is null and x.created_at > now() - interval '10 minutes'
   for update;
  if r.id is null then
    perform octotek_private.fail('sign_in_not_found');
  end if;
  v_refusal := octotek_kb_private.outside_refusal(r.org_id, a.id, r.app);
  if v_refusal is not null then
    perform octotek_private.fail(v_refusal);
  end if;
  update octotek_kb_private.outside_sign_ins x
     set approved_by = a.id, code_hash = p_code_hash
   where x.id = r.id;
  return jsonb_build_object('id', r.id, 'app', r.app, 'clientName', r.client_name);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. For the service that outside apps talk to (service_role only)
-- ---------------------------------------------------------------------------------------------

-- Null unless outside access is on, so an address says nothing about organizations without it.
create or replace function public.octotek_kb_worker_outside_org(p_slug text) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', o.id, 'slug', o.slug)
    from public.octotek_orgs o
   where o.slug = p_slug and octotek_kb_private.outside_on(o.id)
$$;

create or replace function public.octotek_kb_worker_outside_start(
  p_org uuid,
  p_app text,
  p_client_name text,
  p_return_host text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := octotek_private.clean_name(left(p_client_name, 80));
  v_id uuid;
begin
  if p_app is null or p_app not in ('claude', 'chatgpt', 'local')
     or p_return_host is null or char_length(p_return_host) > 255 then
    perform octotek_private.fail('invalid_request');
  end if;
  -- The organization first, as everywhere. Old rows that something else is ending are left to it.
  perform 1 from public.octotek_orgs o where o.id = p_org for key share;
  if not octotek_kb_private.outside_on(p_org) then
    perform octotek_private.fail('outside_off');
  end if;
  delete from octotek_kb_private.outside_sign_ins x where x.id in (
    select y.id from octotek_kb_private.outside_sign_ins y
     where y.created_at < now() - interval '1 day' for update skip locked);
  insert into octotek_kb_private.outside_sign_ins (org_id, app, client_name, return_host)
    values (p_org, p_app, coalesce(v_name, 'Unnamed app'), p_return_host)
    returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

-- Trades the person's one-time code for a connection. Works once.
create or replace function public.octotek_kb_worker_outside_finish(
  p_sign_in uuid,
  p_code_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r octotek_kb_private.outside_sign_ins;
  c octotek_kb_private.outside_connections;
  a octotek_private.actor;
  v_refusal text;
begin
  -- The organization first, like every change to it. Held until the connection exists, so
  -- switching off or removing the person at this moment still ends it.
  perform 1 from public.octotek_orgs o
    where o.id = (select x.org_id from octotek_kb_private.outside_sign_ins x where x.id = p_sign_in)
    for update;
  select * into r from octotek_kb_private.outside_sign_ins x
   where x.id = p_sign_in and x.approved_by is not null and x.used_at is null
     and x.code_hash = p_code_hash and x.created_at > now() - interval '15 minutes'
   for update;
  if r.id is null then
    perform octotek_private.fail('sign_in_not_found');
  end if;
  v_refusal := octotek_kb_private.outside_refusal(r.org_id, r.approved_by, r.app);
  if v_refusal is not null then
    perform octotek_private.fail(v_refusal);
  end if;
  update octotek_kb_private.outside_sign_ins x set used_at = now() where x.id = r.id;
  if r.app <> 'local' then
    perform octotek_kb_private.outside_end(r.org_id, r.approved_by, r.app, 'replaced');
  elsif (select count(*) from octotek_kb_private.outside_connections x
          where x.org_id = r.org_id and x.user_id = r.approved_by and x.app = 'local'
            and octotek_kb_private.outside_live(x)) >= 10 then
    perform octotek_private.fail('limit_reached');
  end if;
  insert into octotek_kb_private.outside_connections (org_id, user_id, app, client_name)
    values (r.org_id, r.approved_by, r.app, r.client_name)
    returning * into c;
  select 'user', u.id, lower(u.email), null, null, false into a
    from auth.users u where u.id = r.approved_by;
  perform octotek_private.audit(r.org_id, a, 'kb.outside_connected', 'connection', c.id::text,
    a.email, null, jsonb_build_object('app', c.app), null);
  return jsonb_build_object('connectionId', c.id, 'orgId', c.org_id, 'userId', c.user_id,
                            'expiresAt', c.created_at + interval '90 days');
end;
$$;

-- Is this connection still good? Asked for every request and every renewed ticket.
create or replace function public.octotek_kb_worker_outside_check(p_connection uuid, p_org uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform octotek_kb_private.outside_check(p_connection, p_org);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.octotek_kb_worker_outside_search(
  p_connection uuid,
  p_org uuid,
  p_query text,
  p_embedding text default null,
  p_model text default null,
  p_limit integer default 8,
  p_min_similarity double precision default 0
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_results jsonb;
  v_hidden uuid[];
begin
  perform octotek_kb_private.outside_begin(p_connection, p_org);
  v_results := public.octotek_kb_search(p_org, p_query, p_embedding, p_model, p_limit, 'mcp',
                                        p_min_similarity) -> 'results';
  -- Already left out by the search above. Checked again because running 0007 on its own brings
  -- back a search that knows nothing of this.
  v_hidden := octotek_kb_private.outside_hidden(p_org);
  return jsonb_build_object('results', coalesce((
    select jsonb_agg(h.hit order by h.ord)
      from jsonb_array_elements(v_results) with ordinality h (hit, ord)
     where (h.hit ->> 'itemId')::uuid not in (select unnest(v_hidden))), '[]'::jsonb));
end;
$$;

-- Up to p_limit passages of one file from p_from on. `next` is where to go on, or null.
create or replace function public.octotek_kb_worker_outside_read(
  p_connection uuid,
  p_org uuid,
  p_item uuid,
  p_from integer default 0,
  p_limit integer default 40
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor;
  r record;
  v_from integer := greatest(coalesce(p_from, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 40), 1), 100);
  v_passages jsonb;
  v_last integer;
begin
  perform octotek_kb_private.outside_begin(p_connection, p_org);
  a := octotek_kb_private.enter(p_org, false);
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 1, false, false);
  if (r.item).kind <> 'file' or (r.item).status <> 'active'
     or p_item = any (octotek_kb_private.outside_hidden(p_org)) then
    perform octotek_private.fail('item_not_found');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'chunkIndex', c.chunk_index, 'heading', c.heading, 'pageFrom', c.page_from,
           'pageTo', c.page_to, 'content', c.content) order by c.chunk_index), '[]'::jsonb),
         max(c.chunk_index)
    into v_passages, v_last
    from (select * from public.octotek_kb_chunks x
           where x.org_id = p_org and x.item_id = p_item and x.live and x.chunk_index >= v_from
             -- Again, in case it was restricted or moved since the check above.
             and x.access_list_id = any (
               array(select octotek_kb_private.lists_for(a.id, p_org, 1)))
             and p_item <> all ((select octotek_kb_private.outside_hidden(p_org))::uuid[])
           order by x.chunk_index limit v_limit) c;
  perform octotek_kb_private.log_retrieval(p_org, a.id, 'mcp', 'read', array[p_item]);
  return jsonb_build_object(
    'itemId', p_item,
    'title', (r.item).name,
    'path', octotek_kb_private.visible_path(p_org, p_item,
              array(select octotek_kb_private.lists_for(a.id, p_org, 1))),
    'updatedAt', (r.item).updated_at,
    'passages', v_passages,
    'next', (select min(c.chunk_index) from public.octotek_kb_chunks c
              where c.org_id = p_org and c.item_id = p_item and c.live
                and c.chunk_index > v_last));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 5. For OctoTEK staff (service_role only)
-- ---------------------------------------------------------------------------------------------
create or replace function public.octotek_staff_outside_get(p_org uuid) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'staffOn', coalesce(s.staff_on, false),
    'orgOn', coalesce(s.org_on, false),
    'changedAt', s.staff_changed_at,
    'changedBy', s.staff_changed_by,
    'requestedAt', s.requested_at,
    'requestedBy', (select lower(u.email) from auth.users u where u.id = s.requested_by),
    'requestNote', s.request_note,
    'connections', (select count(*) from octotek_kb_private.outside_connections c
                     where c.org_id = o.id and octotek_kb_private.outside_live(c)))
    from public.octotek_orgs o
    left join octotek_kb_private.outside_settings s on s.org_id = o.id
   where o.id = p_org and o.kind = 'team'
$$;

-- Organizations waiting for an answer, the oldest first.
create or replace function public.octotek_staff_outside_requests() returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'orgId', w.id, 'orgName', w.name, 'requestedAt', w.requested_at,
           'requestedBy', w.email, 'requestNote', w.request_note)
           order by w.requested_at, w.id), '[]'::jsonb)
    from (select o.id, o.name, s.requested_at, s.request_note, lower(u.email) as email
            from octotek_kb_private.outside_settings s
            join public.octotek_orgs o on o.id = s.org_id
            left join auth.users u on u.id = s.requested_by
           where s.requested_at is not null and not s.staff_on
           order by s.requested_at limit 100) w
$$;

-- The switch. Off ends every connection for good; either answer settles an open request. Null only
-- turns down an open request, and does nothing once a colleague has allowed it.
create or replace function public.octotek_staff_outside_set(
  p_staff_user uuid,
  p_staff_email text,
  p_org uuid,
  p_on boolean,
  p_context jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a octotek_private.actor :=
    octotek_private.begin_staff_change(p_staff_user, p_staff_email, p_org, false);
  s octotek_kb_private.outside_settings;
  o public.octotek_orgs;
  v_ended integer := 0;
begin
  select * into o from public.octotek_orgs x where x.id = p_org;
  select * into s from octotek_kb_private.outside_settings x where x.org_id = p_org for update;
  if p_on is null then
    if coalesce(s.staff_on, false) then
      return public.octotek_staff_outside_get(p_org);
    end if;
    p_on := false;
  end if;
  if coalesce(s.staff_on, false) = p_on and s.requested_at is null then
    return public.octotek_staff_outside_get(p_org);
  end if;
  insert into octotek_kb_private.outside_settings (org_id, staff_on, staff_changed_at, staff_changed_by)
    values (p_org, p_on, now(), a.email)
    on conflict (org_id) do update
      set staff_on = excluded.staff_on, staff_changed_at = excluded.staff_changed_at,
          staff_changed_by = excluded.staff_changed_by,
          -- After a break the organization starts it again itself, as the first time.
          org_on = octotek_kb_private.outside_settings.org_on
                     and octotek_kb_private.outside_settings.staff_on and excluded.staff_on,
          requested_at = null, requested_by = null, request_note = null;
  if not p_on then
    v_ended := octotek_kb_private.outside_end(p_org, null, null, 'turned_off');
  end if;
  perform octotek_private.audit(p_org, a,
    case when p_on then 'kb.outside_allowed'
         when coalesce(s.staff_on, false) then 'kb.outside_stopped'
         else 'kb.outside_declined' end,
    'org', p_org::text, null, null, jsonb_build_object('ended', v_ended), p_context);
  perform octotek_private.staff_log(a, 'org.outside_access',
    o.name || ' (' || o.slug || '): outside AI apps ' || case when p_on then 'on' else 'off' end);
  return public.octotek_staff_outside_get(p_org);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 6. Who may run what
-- ---------------------------------------------------------------------------------------------
-- As in 0009, plus the staff functions above.
do $$
declare
  f record;
  groups text[] := array[
    'octotek_org_group_list', 'octotek_org_group_create', 'octotek_org_group_update',
    'octotek_org_group_delete', 'octotek_org_group_members_add',
    'octotek_org_group_members_remove'];
  staff text[] := array['octotek_staff_outside_get', 'octotek_staff_outside_requests',
                        'octotek_staff_outside_set'];
  policy_helpers text[] := array['my_org_ids', 'my_directory_org_ids', 'my_admin_org_ids',
                                 'my_list_ids'];
begin
  for f in
    select p.oid::regprocedure as signature, n.nspname as schema_name, p.proname as name
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('octotek_private', 'octotek_kb_private')
        or (n.nspname = 'public'
            and (p.proname like 'octotek\_kb\_%' or p.proname = any (groups)
                 or p.proname = any (staff)))
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',
      f.signature);
    if f.schema_name = 'public'
       and (f.name like 'octotek\_kb\_worker\_%' or f.name = any (staff)) then
      execute format('grant execute on function %s to service_role', f.signature);
    elsif f.schema_name = 'public' then
      execute format('grant execute on function %s to authenticated', f.signature);
    elsif f.name = any (policy_helpers) then
      execute format('grant execute on function %s to authenticated', f.signature);
    end if;
  end loop;
end;
$$;

commit;

