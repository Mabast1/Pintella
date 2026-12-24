-- OctoTEK organization knowledge base: housekeeping.
--
-- 1. Trash empties itself: what has been there for 30 days is deleted for good.
-- 2. An outage of a service we depend on no longer uses up a file's five tries.
-- 3. Organizations take turns, so one large import cannot hold up everybody else's files.
--
-- Safe to run again. Run it as the role that owns the functions of 0007 and 0008. After running
-- 0006, 0007 or 0008 again, run the later ones again too, this one last.

begin;

-- ---------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------
alter table public.octotek_kb_versions
  add column if not exists retry_at timestamptz,
  add column if not exists outages integer not null default 0,
  add column if not exists outage_since timestamptz;

create index if not exists octotek_kb_versions_open
  on public.octotek_kb_versions (org_id, created_at) where status in ('queued', 'processing');
create index if not exists octotek_kb_items_trash_age
  on public.octotek_kb_items (trashed_at) where trash_root_id = id;

-- When each organization last had a file taken up. In the private schema: nobody but the
-- functions below reads or writes it.
create table if not exists octotek_kb_private.turns (
  org_id uuid primary key references public.octotek_orgs (id) on delete cascade,
  last_at timestamptz not null
);
revoke all on octotek_kb_private.turns from public, anon, authenticated, service_role;

-- When an organization was last switched on again after a suspension. Kept apart from its
-- updated_at, which any change moves, a new name included.
create table if not exists octotek_kb_private.reactivations (
  org_id uuid primary key references public.octotek_orgs (id) on delete cascade,
  at timestamptz not null
);
revoke all on octotek_kb_private.reactivations from public, anon, authenticated, service_role;

create or replace function octotek_kb_private.note_reactivation() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into octotek_kb_private.reactivations (org_id, at) values (new.id, now())
    on conflict (org_id) do update set at = excluded.at;
  return null;
end;
$$;

drop trigger if exists octotek_orgs_reactivated on public.octotek_orgs;
create trigger octotek_orgs_reactivated
  after update of status on public.octotek_orgs
  for each row when (old.status <> 'active' and new.status = 'active')
  execute function octotek_kb_private.note_reactivation();

-- ---------------------------------------------------------------------------------------------
-- 2. Trash
-- ---------------------------------------------------------------------------------------------

-- A suspended organization cannot restore anything, so nothing expires while it is suspended,
-- nor in the first week after it is back.
create or replace function octotek_kb_private.trash_expired(
  p_org uuid,
  p_trashed_at timestamptz
) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select p_trashed_at < now() - interval '30 days'
     and exists (select 1 from public.octotek_orgs o
                  where o.id = p_org and o.status = 'active')
     and not exists (select 1 from octotek_kb_private.reactivations r
                      where r.org_id = p_org and r.at > now() - interval '7 days')
$$;

-- Something in use inside a trashed folder: before this migration a file trashed on its own
-- could be restored into a folder that was trashed after it.
create or replace function octotek_kb_private.holds_active(p_org uuid, p_item uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from octotek_kb_private.subtree(p_org, p_item) s
                  where s.status = 'active')
$$;

-- Gone for good: the rows, the passages and (through the queue) the stored files. Answers how
-- many files there were.
create or replace function octotek_kb_private.remove_tree(
  p_org uuid,
  a octotek_private.actor,
  i public.octotek_kb_items,
  p_after jsonb,
  p_context jsonb
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_files integer;
  v_bytes bigint;
  v_chunks bigint;
begin
  perform 1 from public.octotek_kb_usage u where u.org_id = p_org for update;
  v_ids := array(select s.id from octotek_kb_private.subtree(p_org, i.id) s);
  select count(*) into v_files from public.octotek_kb_items x
   where x.org_id = p_org and x.id = any (v_ids) and x.kind = 'file';
  select coalesce(sum(v.bytes), 0) into v_bytes from public.octotek_kb_versions v
   where v.org_id = p_org and v.item_id = any (v_ids);
  select count(*) into v_chunks from public.octotek_kb_chunks c
   where c.org_id = p_org and c.item_id = any (v_ids);
  perform octotek_private.audit(p_org, a, 'kb.item_deleted', 'kb_item', i.id::text, i.name,
    jsonb_build_object('kind', i.kind, 'files', v_files, 'bytes', v_bytes), p_after, p_context);
  update public.octotek_kb_items x set current_version_id = null
   where x.org_id = p_org and x.id = any (v_ids) and x.current_version_id is not null;
  delete from public.octotek_kb_items x where x.org_id = p_org and x.id = any (v_ids);
  update public.octotek_kb_usage u
     set storage_bytes = greatest(u.storage_bytes - v_bytes, 0),
         documents = greatest(u.documents - v_files, 0),
         chunks = greatest(u.chunks - v_chunks, 0),
         updated_at = now()
   where u.org_id = p_org;
  return v_files;
end;
$$;

-- As in 0007.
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
  v_files integer;
begin
  select * into r from octotek_kb_private.open_item(p_org, a, p_item, 3, true, true);
  -- Only from the Trash, so one wrong call can never remove something in use.
  if (r.item).status <> 'trashed' then
    perform octotek_private.fail('not_in_trash');
  end if;
  v_files := octotek_kb_private.remove_tree(p_org, a, r.item,
    jsonb_build_object('oversight', r.oversight), p_context);
  return jsonb_build_object('deleted', true, 'files', v_files);
end;
$$;

-- As in 0007, except that nothing is restored into a folder that is itself in the Trash: it
-- would be in use there, and go when that folder does.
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
    -- Locked, so the folder cannot go to the Trash between this check and the end.
    perform 1 from public.octotek_kb_items p
      where p.org_id = p_org and p.id = (r.item).parent_id for share;
    if exists (select 1 from public.octotek_kb_items p
                where p.org_id = p_org and p.id = (r.item).parent_id
                  and p.status = 'trashed') then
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

-- One expired item per call, so one very large folder cannot hold up the rest of the sweep.
-- The Data API applies the longer time limit set here to the whole call.
create or replace function public.octotek_kb_worker_trash_delete(
  p_org uuid,
  p_item uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
set statement_timeout = '120s'
as $$
declare
  i public.octotek_kb_items;
  a octotek_private.actor;
begin
  -- A suspension waits for this to finish, or is seen by the check below.
  perform 1 from public.octotek_orgs o where o.id = p_org for share;
  select * into i from public.octotek_kb_items x
   where x.org_id = p_org and x.id = p_item for update;
  -- Restored, or deleted by a person, since the sweep listed it.
  if not found or i.trash_root_id is distinct from i.id
     or not octotek_kb_private.trash_expired(p_org, i.trashed_at)
     or octotek_kb_private.holds_active(p_org, p_item) then
    return jsonb_build_object('deleted', false, 'files', 0);
  end if;
  a.kind := 'system';
  return jsonb_build_object('deleted', true, 'files',
    octotek_kb_private.remove_tree(p_org, a, i, jsonb_build_object('reason', 'trash_expired'),
      null));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 3. Reading files: whose turn it is, and trying again
-- ---------------------------------------------------------------------------------------------

-- The claim of 0007, shared by the two functions below.
create or replace function octotek_kb_private.claim_version(
  p_version uuid,
  p_stale_minutes integer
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
    perform public.octotek_kb_worker_fail(p_version, 'too_many_attempts');
    return jsonb_build_object('claimed', false, 'reason', 'too_many_attempts');
  end if;
  update public.octotek_kb_versions
     set status = 'processing', attempts = attempts + 1, error_code = null, retry_at = null,
         updated_at = now()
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

-- One named version. The service before this migration calls it; kept so the two can be
-- deployed in either order.
create or replace function public.octotek_kb_worker_claim(
  p_version uuid,
  p_stale_minutes integer default 15
) returns jsonb
language sql
security definer
set search_path = ''
as $$
  select octotek_kb_private.claim_version(p_version, p_stale_minutes)
$$;

-- The next version to read: from the organization with the fewest being read right now, then the
-- one that has waited longest since its last turn, and within it the oldest upload.
create or replace function public.octotek_kb_worker_next(
  p_stale_minutes integer default 15
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stale timestamptz :=
    now() - make_interval(mins => greatest(coalesce(p_stale_minutes, 15), 1));
  v_org uuid;
  v_version uuid;
  v_claim jsonb;
  v_passed uuid[] := '{}';
begin
  -- One choice at a time, or two readers would both see the same organization as next.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('octotek_kb_worker_next', 0));
  for n in 1..20 loop
    select o.org_id into v_org
      from (select v.org_id,
                   count(*) filter (where v.status = 'processing' and v.updated_at > v_stale) as busy
              from public.octotek_kb_versions v
             where v.status in ('queued', 'processing') and v.org_id <> all (v_passed)
             group by v.org_id
            having bool_or(case v.status
                             when 'queued' then v.retry_at is null or v.retry_at <= now()
                             else v.updated_at <= v_stale end)) o
      left join octotek_kb_private.turns t on t.org_id = o.org_id
     order by o.busy, t.last_at nulls first, o.org_id
     limit 1;
    exit when not found;
    select v.id into v_version
      from public.octotek_kb_versions v
     where v.org_id = v_org
       and ((v.status = 'queued' and (v.retry_at is null or v.retry_at <= now()))
         or (v.status = 'processing' and v.updated_at <= v_stale))
     order by v.created_at, v.id
     limit 1
     for update skip locked;
    -- Locked by someone else, or no longer due. Everybody waits for this choice, so it never
    -- waits for a file: on to the next organization.
    if not found then
      v_passed := v_passed || v_org;
      continue;
    end if;
    v_claim := octotek_kb_private.claim_version(v_version, p_stale_minutes);
    if (v_claim ->> 'claimed')::boolean then
      insert into octotek_kb_private.turns (org_id, last_at) values (v_org, clock_timestamp())
        on conflict (org_id) do update set last_at = excluded.last_at;
      return v_claim;
    end if;
    -- Out of tries, or changed a moment ago: look again.
  end loop;
  return jsonb_build_object('claimed', false, 'reason', 'idle');
end;
$$;

-- A run that did not finish: back in the queue, to be tried again after a pause. With p_outage
-- the cause was a service we depend on, so the try is given back and the pauses grow to an
-- hour. After a week of that the file is reported as failed rather than left waiting for ever.
drop function if exists public.octotek_kb_worker_release(uuid);
create or replace function public.octotek_kb_worker_release(
  p_version uuid,
  p_outage boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.octotek_kb_versions;
  v_wait integer;
begin
  select * into v from public.octotek_kb_versions x where x.id = p_version for update;
  if not found or v.status <> 'processing' then
    return jsonb_build_object('released', false);
  end if;
  if p_outage and v.outage_since < now() - interval '7 days' then
    perform public.octotek_kb_worker_fail(p_version, 'too_many_attempts');
    return jsonb_build_object('released', false, 'failed', 'too_many_attempts');
  end if;
  v_wait := case when p_outage then least(60 * 2 ^ least(v.outages, 10), 3600)
                 else least(60 * 2 ^ greatest(v.attempts - 1, 0), 900) end;
  update public.octotek_kb_versions
     set status = 'queued',
         attempts = case when p_outage then greatest(attempts - 1, 0) else attempts end,
         outages = outages + case when p_outage then 1 else 0 end,
         outage_since = case when p_outage then coalesce(outage_since, now()) end,
         retry_at = now() + make_interval(secs => v_wait),
         updated_at = now()
   where id = p_version;
  return jsonb_build_object('released', true, 'retryInSeconds', v_wait);
end;
$$;

-- As in 0008, plus: a file waiting out a pause is left alone, and expired Trash is listed.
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
  v_expired jsonb;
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
           where (v.status = 'queued' and (v.retry_at is null or v.retry_at <= now()))
              or (v.status = 'processing' and v.updated_at < now() - interval '15 minutes')
           order by v.updated_at limit v_limit) w;
  select coalesce(jsonb_agg(b.storage_key), '[]'::jsonb) into v_blobs
    from (select d.storage_key from public.octotek_kb_blob_deletes d
           order by d.queued_at limit 1000) b;
  select coalesce(jsonb_agg(jsonb_build_object('orgId', t.org_id, 'itemId', t.id)), '[]'::jsonb)
    into v_expired
    from (select i.org_id, i.id from public.octotek_kb_items i
           where i.trash_root_id = i.id and i.trashed_at < now() - interval '30 days'
             and octotek_kb_private.trash_expired(i.org_id, i.trashed_at)
             and not octotek_kb_private.holds_active(i.org_id, i.id)
           order by i.trashed_at limit 20) t;
  return jsonb_build_object('waiting', v_waiting, 'blobDeletes', v_blobs,
                            'expired', v_expired,
                            'importsClosed', v_closed, 'importsRemoved', v_removed);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. Who may run what
-- ---------------------------------------------------------------------------------------------
-- As in 0008: take everything from everyone, then give each function to exactly one role.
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

commit;
