alter table public.exports
  add column request_key uuid,
  add column attempt integer not null default 0,
  add column stage text,
  add column progress integer not null default 0,
  add column available_at timestamptz not null default now(),
  add column started_at timestamptz,
  add column finished_at timestamptz,
  add column lease_token uuid,
  add column lease_until timestamptz;

create unique index exports_request_key on public.exports (episode_id, created_by, request_key)
  where request_key is not null;
create index exports_queue_available on public.exports (available_at, created_at)
  where request_key is not null and status = 'PENDING';
create index exports_queue_expired on public.exports (lease_until)
  where request_key is not null and status = 'PROCESSING';

-- These jobs belonged to the former request-bound renderer.
update public.exports set status = 'FAILED', stage = 'failed', finished_at = now(),
  failure_reason = 'La exportación se interrumpió durante la actualización. Genera una nueva versión.'
where status in ('PENDING', 'PROCESSING');

-- Keep the existing audit trail without recording lease-only heartbeats.
drop trigger audit_row_change on public.exports;
create trigger audit_row_change after insert or delete on public.exports
  for each row execute function public.audit_row_change();
create trigger audit_export_update after update on public.exports
  for each row when (
    (to_jsonb(old) - array['updated_at','lease_until']) is distinct from
    (to_jsonb(new) - array['updated_at','lease_until'])
  ) execute function public.audit_row_change();

create or replace function public.export_status_transition_allowed(
  p_from public.export_status, p_to public.export_status
) returns boolean language sql immutable set search_path = '' as $$
  select case
    when p_from = p_to then p_from <> 'APPROVED'
    when p_from = 'PENDING' then p_to in ('PROCESSING', 'VALIDATING', 'FAILED')
    when p_from = 'PROCESSING' then p_to in ('PENDING', 'VALIDATING', 'FAILED')
    when p_from = 'VALIDATING' then p_to in ('APPROVED', 'FAILED')
    else false
  end;
$$;

create function public.guard_managed_export() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.request_key is null or current_user = 'service_role' then return new; end if;
  elsif old.request_key is null and new.request_key is null then
    if old.status <> 'PROCESSING' or new.status <> 'PENDING' then return new; end if;
  elsif current_user = 'service_role' then
    return new;
  elsif current_user = 'postgres' and old.request_key is not null
    and old.status = 'VALIDATING' and new.status = 'APPROVED'
    and (to_jsonb(new) - array['status','approved_by','approved_at','updated_at'])
      = (to_jsonb(old) - array['status','approved_by','approved_at','updated_at']) then
    return new;
  end if;
  raise exception 'La exportación está administrada por el worker.' using errcode = '42501';
end;
$$;
create trigger guard_managed_export before insert or update on public.exports
  for each row execute function public.guard_managed_export();

-- Lock the parent row before allocating a version. The insert and its audit
-- trigger commit together with the complete input snapshot.
create function public.enqueue_export(p_data jsonb, p_key uuid)
returns table (id uuid, version_number integer, status public.export_status)
language plpgsql set search_path = '' as $$
declare
  v_input public.exports := jsonb_populate_record(null::public.exports, p_data);
  v_existing public.exports;
  v_version integer;
begin
  perform 1 from public.episodes ep where ep.id = v_input.episode_id for update;
  select e.* into v_existing from public.exports e where e.episode_id = v_input.episode_id
    and e.created_by = v_input.created_by and e.request_key = p_key;
  if found then
    return query select v_existing.id, v_existing.version_number, v_existing.status;
    return;
  end if;
  select coalesce(max(e.version_number), 0) + 1 into v_version
    from public.exports e where e.episode_id = v_input.episode_id;
  return query insert into public.exports as e (
    workspace_id, project_id, episode_id, created_by, version_number,
    source, destination, preset, format, resolution, duration_sec, metadata,
    status, request_key, stage
  ) values (
    v_input.workspace_id, v_input.project_id, v_input.episode_id, v_input.created_by, v_version,
    v_input.source, v_input.destination, v_input.preset, v_input.format, v_input.resolution,
    v_input.duration_sec, v_input.metadata, 'PENDING', p_key, 'queued'
  ) returning e.id, e.version_number, e.status;
end;
$$;

create function public.claim_export()
returns setof public.exports language plpgsql set search_path = '' as $$
begin
  -- Turn a crashed attempt into the same retry/failure a live worker records.
  with expired as (
    select id from public.exports where request_key is not null and status = 'PROCESSING'
      and lease_until <= clock_timestamp()
    order by lease_until limit 100 for update skip locked
  )
  update public.exports e
  set status = case when attempt >= 3 then 'FAILED'::public.export_status else 'PENDING' end,
    stage = case when attempt >= 3 then 'failed' else 'retry_wait' end,
    failure_reason = 'El worker perdió el lease durante la exportación.',
    available_at = lease_until + make_interval(secs => 30 * (1 << (attempt - 1))),
    finished_at = case when attempt >= 3 then clock_timestamp() end,
    lease_until = null, lease_token = null
  from expired where e.id = expired.id;

  return query with candidate as (
    select id from public.exports where request_key is not null and status = 'PENDING'
      and available_at <= clock_timestamp()
    order by available_at, created_at, id limit 1 for update skip locked
  )
  update public.exports e
  set status = 'PROCESSING', stage = 'preparing', progress = 0, attempt = attempt + 1,
    started_at = coalesce(started_at, clock_timestamp()), failure_reason = null,
    lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '90 seconds'
  from candidate where e.id = candidate.id returning e.*;
end;
$$;

-- All writes from a renderer are fenced by the unexpired lease.
create function public.advance_export(
  p_id uuid, p_token uuid, p_stage text, p_progress integer default null,
  p_result jsonb default null, p_error text default null
) returns boolean language plpgsql set search_path = '' as $$
declare
  v_result public.exports := jsonb_populate_record(null::public.exports, p_result);
  v_job public.exports;
  v_prefix text;
begin
  if p_stage = 'completed' then
    select * into v_job from public.exports where id = p_id and status = 'PROCESSING'
      and lease_token = p_token and lease_until > clock_timestamp() for update;
    if not found then return false; end if;
    v_prefix := v_job.workspace_id || '/exports/' || v_job.episode_id || '/render-attempts/'
      || p_id || '/' || p_token || '/';
    if (v_result.validation ->> 'passed') is distinct from 'true'
      or v_result.checksum_sha256 is null
      or v_result.master_uri is distinct from (v_result.metadata -> 'files' ->> 'master')
      or v_result.bundle_uri is distinct from (v_result.metadata -> 'files' ->> 'bundle')
      or (select count(distinct o.name)
        from unnest(array['master','vertical','srt','vtt','thumbnail','cover','bundle']) as k(key)
        join storage.objects o on o.bucket_id = 'studio-assets'
          and o.name = (v_result.metadata -> 'files' ->> k.key)
          and starts_with(o.name, v_prefix)
          and (o.metadata ->> 'size')::bigint > 0
          and (o.metadata ->> 'size')::bigint = (v_result.technical_metadata -> 'artifact_bytes' ->> k.key)::bigint
      ) <> 7 then
      raise exception 'La exportación no tiene todos los entregables validados.' using errcode = '22023';
    end if;
  end if;
  update public.exports
  set stage = case when p_stage = 'heartbeat' then stage
                  when p_stage = 'retry_wait' and attempt >= 3 then 'failed' else p_stage end,
    progress = greatest(progress, coalesce(p_progress, progress)),
    status = case
      when p_stage = 'completed' then 'VALIDATING'::public.export_status
      when p_stage = 'retry_wait' and attempt < 3 then 'PENDING'::public.export_status
      when p_stage in ('retry_wait', 'failed') then 'FAILED'::public.export_status
      else status end,
    failure_reason = coalesce(p_error, failure_reason),
    finished_at = case when p_stage in ('completed', 'failed') or
      (p_stage = 'retry_wait' and attempt >= 3) then clock_timestamp() else finished_at end,
    available_at = case when p_stage = 'retry_wait'
      then clock_timestamp() + make_interval(secs => 30 * (1 << (attempt - 1))) else available_at end,
    lease_until = case when p_stage not in ('completed', 'failed', 'retry_wait')
      then clock_timestamp() + interval '90 seconds' end,
    lease_token = case when p_stage not in ('completed', 'failed', 'retry_wait') then lease_token end,
    master_uri = coalesce(v_result.master_uri, master_uri),
    bundle_uri = coalesce(v_result.bundle_uri, bundle_uri),
    checksum_sha256 = coalesce(v_result.checksum_sha256, checksum_sha256),
    duration_sec = coalesce(v_result.duration_sec, duration_sec),
    validation = coalesce(v_result.validation, validation),
    technical_metadata = coalesce(v_result.technical_metadata, technical_metadata),
    metadata = coalesce(v_result.metadata, metadata)
  where id = p_id and status = 'PROCESSING' and lease_token = p_token
    and lease_until > clock_timestamp();
  return found;
end;
$$;

-- A discarded attempt is immutable once its lease expires. Leave a grace
-- period for interrupted uploads and preserve published files and previews.
create function public.export_orphan_objects()
returns table (object_path text) language sql stable set search_path = '' as $$
  select o.name from storage.objects o
  left join public.exports e
    on e.id = (substring(o.name from '/render-attempts/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/'))::uuid
  where o.bucket_id = 'studio-assets' and o.created_at < now() - interval '7 days'
    and o.name ~ '^[0-9a-f-]{36}/exports/[0-9a-f-]{36}/render-attempts/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}/[^/]+$'
    and not coalesce(o.name like '%/render-attempts/' || e.id || '/' || e.lease_token || '/%', false)
    and o.name is distinct from e.master_uri and o.name is distinct from e.bundle_uri
    and not exists (select 1 from jsonb_each_text(
      case when jsonb_typeof(e.metadata -> 'files') = 'object' then e.metadata -> 'files' else '{}' end
    ) f where f.value = o.name)
  order by o.created_at limit 200;
$$;

create policy export_attempts_insert_worker_only on storage.objects
  as restrictive for insert to authenticated
  with check (bucket_id <> 'studio-assets' or name not like '%/render-attempts/%');
create policy export_attempts_delete_worker_only on storage.objects
  as restrictive for delete to authenticated
  using (bucket_id <> 'studio-assets' or name not like '%/render-attempts/%');
create policy export_attempts_read_committed on storage.objects
  as restrictive for select to authenticated
  using (
    bucket_id <> 'studio-assets' or name not like '%/render-attempts/%' or exists (
      select 1 from public.exports e
      where e.id = (substring(name from '/render-attempts/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/'))::uuid
        and (name in (e.master_uri, e.bundle_uri)
          or name in (select value from jsonb_each_text(
            case when jsonb_typeof(e.metadata -> 'files') = 'object' then e.metadata -> 'files' else '{}' end
          )))
    )
  );

revoke all on function public.enqueue_export(jsonb, uuid), public.claim_export(),
  public.advance_export(uuid, uuid, text, integer, jsonb, text),
  public.export_orphan_objects() from public, anon, authenticated;
grant execute on function public.enqueue_export(jsonb, uuid), public.claim_export(),
  public.advance_export(uuid, uuid, text, integer, jsonb, text),
  public.export_orphan_objects() to service_role;
