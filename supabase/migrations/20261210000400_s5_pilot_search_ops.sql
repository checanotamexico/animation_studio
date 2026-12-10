-- =============================================================================
-- AI Animation Studio — S5 · Calidad, operación y Go/No-Go
--
-- WP-5.2  Reporte del piloto: insumos manuales (M2 horas-persona, M9 panel),
--         vistas por episodio y por escena con las métricas PD-07.
-- WP-5.3  Búsqueda global (tsvector 'spanish' + GIN) y RPC search_workspace.
-- WP-5.4  Retención PD-06 (candidatos + bitácora de purga) y anonimización de
--         perfiles de miembros suspendidos.
--
-- Las vistas usan security_invoker: cada usuario solo ve lo que su RLS permite.
-- El borrado de archivos lo hace la ruta Node /api/ops/retention con la API de
-- Storage (Supabase hospedado no permite borrar storage.objects desde SQL).
-- =============================================================================

-- =============================================================================
-- 1. INSUMOS MANUALES DEL PILOTO (M2, M9)
-- =============================================================================

create table if not exists public.pilot_episode_inputs (
  episode_id uuid primary key references public.episodes(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  person_hours numeric(7, 2) check (person_hours is null or person_hours between 0 and 10000),
  panel_score numeric(3, 2) check (panel_score is null or panel_score between 1 and 5),
  notes text check (notes is null or char_length(notes) <= 2000),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create index if not exists idx_pilot_episode_inputs_workspace
  on public.pilot_episode_inputs (workspace_id);

alter table public.pilot_episode_inputs enable row level security;

drop policy if exists pilot_episode_inputs_select_member on public.pilot_episode_inputs;
create policy pilot_episode_inputs_select_member on public.pilot_episode_inputs
  for select to authenticated
  using (public.is_active_workspace_member(workspace_id));

revoke all on table public.pilot_episode_inputs from anon, authenticated;
grant select on table public.pilot_episode_inputs to authenticated;
grant all on table public.pilot_episode_inputs to service_role;

create or replace function public.set_pilot_episode_inputs(
  p_episode_id uuid,
  p_person_hours numeric,
  p_panel_score numeric,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_workspace_id uuid;
begin
  select p.workspace_id into v_workspace_id
  from public.episodes e
  join public.projects p on p.id = e.project_id
  where e.id = p_episode_id;

  if v_workspace_id is null then
    raise exception 'Episodio no encontrado.' using errcode = 'P0002';
  end if;
  if not public.has_workspace_role(
    v_workspace_id, array['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
  ) then
    raise exception 'Solo producción o dirección creativa registran los datos del piloto.'
      using errcode = '42501';
  end if;
  if p_person_hours is not null and (p_person_hours < 0 or p_person_hours > 10000) then
    raise exception 'Las horas-persona deben estar entre 0 y 10000.' using errcode = '22023';
  end if;
  if p_panel_score is not null and (p_panel_score < 1 or p_panel_score > 5) then
    raise exception 'La calificación del panel va de 1 a 5.' using errcode = '22023';
  end if;

  insert into public.pilot_episode_inputs (episode_id, workspace_id, person_hours, panel_score, notes, updated_at, updated_by)
  values (p_episode_id, v_workspace_id, p_person_hours, p_panel_score, nullif(trim(p_notes), ''), now(), auth.uid())
  on conflict (episode_id) do update
    set person_hours = excluded.person_hours,
        panel_score = excluded.panel_score,
        notes = excluded.notes,
        updated_at = now(),
        updated_by = auth.uid();

  perform public.write_audit_event(
    v_workspace_id, 'pilot_inputs_updated', 'episode', p_episode_id,
    jsonb_build_object('person_hours', p_person_hours, 'panel_score', p_panel_score)
  );
end;
$$;

revoke all on function public.set_pilot_episode_inputs(uuid, numeric, numeric, text) from public, anon;
grant execute on function public.set_pilot_episode_inputs(uuid, numeric, numeric, text) to authenticated, service_role;

-- Días hábiles (lun–vie) transcurridos entre dos instantes: cuenta los días
-- hábiles posteriores al inicio hasta el fin, inclusive. Mismo día = 0.
create or replace function public.business_days_between(p_start timestamptz, p_end timestamptz)
returns integer
language sql
stable
set search_path = public
as $$
  select case
    when p_start is null or p_end is null or p_end < p_start then null
    else (
      select count(*)::integer
      from generate_series((p_start at time zone 'UTC')::date + 1, (p_end at time zone 'UTC')::date, interval '1 day') d
      where extract(isodow from d) < 6
    )
  end
$$;

-- =============================================================================
-- 2. MÉTRICAS POR ESCENA
-- =============================================================================

create or replace view public.pilot_scene_metrics
with (security_invoker = true)
as
select
  p.workspace_id,
  p.id as project_id,
  e.id as episode_id,
  s.id as scene_id,
  s.order_index,
  s.status as scene_status,
  s.approved_task_id,
  coalesce(t.attempts, 0) as attempts,
  coalesce(t.failed_attempts, 0) as failed_attempts,
  coalesce(t.approved_type_attempts, 0) as approved_type_attempts,
  coalesce(t.cost_usd, 0)::numeric(12, 4) as cost_usd,
  coalesce(r.changes_requested, 0) as changes_requested,
  coalesce(r.defects, 0) as defects,
  coalesce(r.open_critical, 0) as open_critical,
  (s.status = 'APPROVED' and coalesce(r.changes_requested, 0) = 0) as first_pass,
  r.last_approved_at,
  case when r.last_approved_at is not null
    then round(extract(epoch from (r.last_approved_at - s.created_at)) / 3600.0, 1)
  end as cycle_hours
from public.scenes s
join public.episodes e on e.id = s.episode_id
join public.projects p on p.id = e.project_id
left join lateral (
  select
    count(*)::integer as attempts,
    count(*) filter (where gt.status = 'FAILED')::integer as failed_attempts,
    count(*) filter (
      where gt.task_type = (select a.task_type from public.generation_tasks a where a.id = s.approved_task_id)
    )::integer as approved_type_attempts,
    sum(
      case when gt.cost_currency = 'USD' then
        coalesce(gt.actual_cost_amount, case when gt.status = 'COMPLETED' then coalesce(gt.estimated_cost_amount, 0) else 0 end)
      else 0 end
    ) as cost_usd
  from public.generation_tasks gt
  where gt.scene_id = s.id
) t on true
left join lateral (
  select
    count(*) filter (where rv.decision in ('CHANGES_REQUESTED', 'REJECTED'))::integer as changes_requested,
    count(*) filter (where rv.severity in ('MINOR', 'CRITICAL'))::integer as defects,
    count(*) filter (where rv.severity = 'CRITICAL' and not rv.is_resolved)::integer as open_critical,
    max(rv.created_at) filter (where rv.decision = 'APPROVED') as last_approved_at
  from public.reviews rv
  where rv.target_type = 'SCENE' and rv.target_id = s.id
) r on true;

grant select on public.pilot_scene_metrics to authenticated, service_role;

-- =============================================================================
-- 3. MÉTRICAS POR EPISODIO (PD-07 M1–M9 + segundos de video nuevos)
-- =============================================================================

create or replace view public.pilot_episode_metrics
with (security_invoker = true)
as
with episode_tasks as (
  select
    coalesce(gt.episode_id, sc.episode_id) as episode_id,
    gt.id,
    gt.task_type,
    gt.status,
    gt.parameters,
    gt.cost_currency,
    gt.actual_cost_amount,
    gt.estimated_cost_amount
  from public.generation_tasks gt
  left join public.scenes sc on sc.id = gt.scene_id
)
select
  p.workspace_id,
  p.id as project_id,
  p.title as project_title,
  e.id as episode_id,
  e.number as episode_number,
  e.title as episode_title,
  e.status as episode_status,
  e.budget_usd,
  e.created_at,
  -- M1 costo IA (USD) y % del presupuesto
  coalesce(tk.cost_usd, 0)::numeric(12, 4) as ai_cost_usd,
  case when coalesce(e.budget_usd, 0) > 0
    then round(100 * coalesce(tk.cost_usd, 0) / e.budget_usd, 1)
  end as budget_used_pct,
  -- M2 horas-persona (manual)
  pi.person_hours,
  -- M3 días hábiles del brief al primer master aprobado
  ex.first_approved_at as master_approved_at,
  public.business_days_between(e.created_at, ex.first_approved_at) as business_days_to_master,
  -- M4 intentos por toma aprobada
  sm.scenes_total,
  sm.scenes_approved,
  sm.approved_takes,
  case when sm.approved_takes > 0
    then round(sm.approved_take_attempts::numeric / sm.approved_takes, 2)
  end as attempts_per_approved_take,
  -- M5 aprobación de escena a la primera
  sm.first_pass_scenes,
  case when sm.scenes_approved > 0
    then round(100.0 * sm.first_pass_scenes / sm.scenes_approved, 1)
  end as first_pass_pct,
  -- M6 tareas fallidas
  coalesce(tk.total_tasks, 0) as total_tasks,
  coalesce(tk.failed_tasks, 0) as failed_tasks,
  case when coalesce(tk.total_tasks, 0) > 0
    then round(100.0 * tk.failed_tasks / tk.total_tasks, 1)
  end as failed_pct,
  -- M7 defectos críticos abiertos (escenas, episodio, exports o tomas del episodio)
  coalesce(cr.open_critical, 0) as open_critical,
  -- M8 trazabilidad: tomas aprobadas con prompt + proveedor y activos aprobados con licencia
  coalesce(pv.items_total, 0) as provenance_items,
  coalesce(pv.items_ok, 0) as provenance_ok,
  case when coalesce(pv.items_total, 0) > 0
    then round(100.0 * pv.items_ok / pv.items_total, 1)
  end as provenance_pct,
  -- M9 panel (manual)
  pi.panel_score,
  pi.notes as pilot_notes,
  -- Indicador de control: segundos de video nuevos generados
  coalesce(tk.new_video_seconds, 0)::numeric(10, 1) as new_video_seconds
from public.episodes e
join public.projects p on p.id = e.project_id
left join public.pilot_episode_inputs pi on pi.episode_id = e.id
left join lateral (
  select
    count(*)::integer as total_tasks,
    count(*) filter (where et.status = 'FAILED')::integer as failed_tasks,
    sum(
      case when et.cost_currency = 'USD' then
        coalesce(et.actual_cost_amount, case when et.status = 'COMPLETED' then coalesce(et.estimated_cost_amount, 0) else 0 end)
      else 0 end
    ) as cost_usd,
    sum(
      case when et.status = 'COMPLETED' and et.task_type = 'VIDEO_CLIP' then
        case when (et.parameters ->> 'duration_seconds') ~ '^[0-9]+(\.[0-9]+)?$'
          then (et.parameters ->> 'duration_seconds')::numeric
          else 8 end
      else 0 end
    ) as new_video_seconds
  from episode_tasks et
  where et.episode_id = e.id
) tk on true
left join lateral (
  select min(x.approved_at) as first_approved_at
  from public.exports x
  where x.episode_id = e.id and x.status = 'APPROVED' and x.approved_at is not null
) ex on true
left join lateral (
  select
    count(*)::integer as scenes_total,
    count(*) filter (where m.scene_status = 'APPROVED')::integer as scenes_approved,
    count(*) filter (where m.approved_task_id is not null)::integer as approved_takes,
    coalesce(sum(m.approved_type_attempts) filter (where m.approved_task_id is not null), 0)::integer as approved_take_attempts,
    count(*) filter (where m.first_pass)::integer as first_pass_scenes
  from public.pilot_scene_metrics m
  where m.episode_id = e.id
) sm on true
left join lateral (
  select count(*)::integer as open_critical
  from public.reviews rv
  where rv.severity = 'CRITICAL'
    and not rv.is_resolved
    and (
      (rv.target_type = 'EPISODE' and rv.target_id = e.id)
      or (rv.target_type = 'SCENE' and rv.target_id in (select s2.id from public.scenes s2 where s2.episode_id = e.id))
      or (rv.target_type = 'EXPORT' and rv.target_id in (select x2.id from public.exports x2 where x2.episode_id = e.id))
      or rv.generation_task_id in (select et2.id from episode_tasks et2 where et2.episode_id = e.id)
    )
) cr on true
left join lateral (
  select
    count(*)::integer as items_total,
    count(*) filter (where ok)::integer as items_ok
  from (
    select (coalesce(trim(at.prompt), '') <> '' and coalesce(trim(at.provider), '') <> '') as ok
    from public.scenes s3
    join public.generation_tasks at on at.id = s3.approved_task_id
    where s3.episode_id = e.id
    union all
    select (a.license_info is not null and a.license_info <> '{}'::jsonb) as ok
    from public.assets a
    where a.project_id = e.project_id and a.status = 'APPROVED'
  ) items
) pv on true;

grant select on public.pilot_episode_metrics to authenticated, service_role;

-- =============================================================================
-- 4. BÚSQUEDA GLOBAL (WP-5.3)
-- =============================================================================

alter table public.projects
  add column if not exists search_vector tsvector
  generated always as (
    to_tsvector('spanish', coalesce(title, '') || ' ' || coalesce(style, '') || ' ' || coalesce(format, ''))
  ) stored;

alter table public.episodes
  add column if not exists search_vector tsvector
  generated always as (to_tsvector('spanish', coalesce(title, ''))) stored;

alter table public.scenes
  add column if not exists search_vector tsvector
  generated always as (
    to_tsvector('spanish', coalesce(description, '') || ' ' || coalesce(action, '') || ' ' || coalesce(dialogue, ''))
  ) stored;

alter table public.assets
  add column if not exists search_vector tsvector
  generated always as (to_tsvector('spanish', coalesce(name, '') || ' ' || coalesce(format, ''))) stored;

create index if not exists idx_projects_search on public.projects using gin (search_vector);
create index if not exists idx_episodes_search on public.episodes using gin (search_vector);
create index if not exists idx_scenes_search on public.scenes using gin (search_vector);
create index if not exists idx_assets_search on public.assets using gin (search_vector);

-- SECURITY INVOKER: la RLS de cada tabla decide qué resultados ve el usuario.
create or replace function public.search_workspace(
  p_workspace_id uuid,
  p_query text,
  p_limit integer default 40
)
returns table (
  kind text,
  id uuid,
  project_id uuid,
  episode_id uuid,
  title text,
  subtitle text,
  status text,
  rank real
)
language sql
stable
security invoker
set search_path = public
as $$
  with q as (
    select
      websearch_to_tsquery('spanish', left(coalesce(p_query, ''), 200)) as tsq,
      '%' || replace(replace(replace(left(trim(coalesce(p_query, '')), 200), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern
  ),
  hits as (
    select 'PROJECT'::text as kind, pr.id, pr.id as project_id, null::uuid as episode_id,
           pr.title, pr.style as subtitle, pr.status::text as status,
           ts_rank(pr.search_vector, q.tsq) + case when pr.title ilike q.pattern then 1 else 0 end as rank
    from public.projects pr, q
    where pr.workspace_id = p_workspace_id
      and (pr.search_vector @@ q.tsq or pr.title ilike q.pattern)
    union all
    select 'EPISODE', ep.id, ep.project_id, ep.id,
           'Episodio ' || ep.number || ' · ' || ep.title, pr.title, ep.status::text,
           ts_rank(ep.search_vector, q.tsq) + case when ep.title ilike q.pattern then 1 else 0 end
    from public.episodes ep
    join public.projects pr on pr.id = ep.project_id, q
    where pr.workspace_id = p_workspace_id
      and (ep.search_vector @@ q.tsq or ep.title ilike q.pattern)
    union all
    select 'SCENE', sc.id, ep.project_id, ep.id,
           'Escena ' || sc.order_index || ' · Episodio ' || ep.number,
           left(coalesce(nullif(sc.description, ''), nullif(sc.action, ''), sc.dialogue, ''), 160),
           sc.status::text,
           ts_rank(sc.search_vector, q.tsq) + case when sc.description ilike q.pattern then 0.5 else 0 end
    from public.scenes sc
    join public.episodes ep on ep.id = sc.episode_id
    join public.projects pr on pr.id = ep.project_id, q
    where pr.workspace_id = p_workspace_id
      and (sc.search_vector @@ q.tsq or sc.description ilike q.pattern or sc.dialogue ilike q.pattern)
    union all
    -- Para activos se devuelve el grupo (la ficha navega por grupo de versiones).
    select 'ASSET', a.asset_group_id, a.project_id, null::uuid,
           a.name || ' (v' || a.version_number || ')', pr.title, a.status::text,
           ts_rank(a.search_vector, q.tsq) + case when a.name ilike q.pattern then 1 else 0 end
    from public.assets a
    join public.projects pr on pr.id = a.project_id, q
    where pr.workspace_id = p_workspace_id
      and a.status <> 'OBSOLETE'
      and (a.search_vector @@ q.tsq or a.name ilike q.pattern)
  )
  select h.kind, h.id, h.project_id, h.episode_id, h.title, h.subtitle, h.status, h.rank::real
  from hits h
  where char_length(trim(coalesce(p_query, ''))) >= 2
  order by h.rank desc, h.title
  limit least(greatest(coalesce(p_limit, 40), 1), 100)
$$;

revoke all on function public.search_workspace(uuid, text, integer) from public, anon;
grant execute on function public.search_workspace(uuid, text, integer) to authenticated, service_role;

-- =============================================================================
-- 5. RETENCIÓN (PD-06) — candidatos y bitácora de purga
-- =============================================================================

create table if not exists public.retention_purge_log (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null check (kind in ('UNPROMOTED_OUTPUT', 'OBSOLETE_ASSET_FILE', 'UNAPPROVED_EXPORT_FILE')),
  entity_type text not null,
  entity_id uuid not null,
  object_path text not null,
  status text not null check (status in ('PURGED', 'FAILED')),
  error text,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_retention_purged_path
  on public.retention_purge_log (object_path) where status = 'PURGED';
create index if not exists idx_retention_purge_log_workspace
  on public.retention_purge_log (workspace_id, created_at desc);

alter table public.retention_purge_log enable row level security;

drop policy if exists retention_purge_log_select_admin on public.retention_purge_log;
create policy retention_purge_log_select_admin on public.retention_purge_log
  for select to authenticated
  using (public.has_workspace_role(workspace_id, array['PRODUCER_ADMIN']::public.workspace_role[]));

revoke all on table public.retention_purge_log from anon, authenticated;
grant select on table public.retention_purge_log to authenticated;
grant all on table public.retention_purge_log to service_role;

-- Solo rutas dentro de la carpeta del propio workspace y nunca URLs externas.
create or replace function public.retention_path_ok(p_workspace_id uuid, p_path text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_path is not null
    and p_path <> ''
    and p_path !~* '^[a-z][a-z0-9+.-]*://'
    and position('..' in p_path) = 0
    and p_path like p_workspace_id::text || '/%'
$$;

create or replace function public.retention_candidates(p_limit integer default 200)
returns table (
  kind text,
  workspace_id uuid,
  entity_type text,
  entity_id uuid,
  object_path text
)
language sql
stable
security definer
set search_path = public
as $$
  with candidates as (
    -- Salidas de IA no promovidas ni aprobadas: 90 días tras aprobar el episodio
    -- (primer export aprobado). Se conserva la fila: prompt, proveedor y costo.
    select 'UNPROMOTED_OUTPUT'::text as kind, gt.workspace_id, 'generation_task'::text as entity_type,
           gt.id as entity_id, gt.result_uri as object_path
    from public.generation_tasks gt
    left join public.scenes sc on sc.id = gt.scene_id
    where gt.result_uri is not null
      and gt.output_asset_id is null
      and not exists (select 1 from public.scenes s2 where s2.approved_task_id = gt.id)
      and not exists (select 1 from public.assets a where a.uri = gt.result_uri)
      and exists (
        select 1 from public.exports x
        where x.episode_id = coalesce(gt.episode_id, sc.episode_id)
          and x.status = 'APPROVED'
          and x.approved_at < now() - interval '90 days'
      )
    union all
    -- Archivos de versiones OBSOLETE con más de 12 meses (la fila se conserva).
    select 'OBSOLETE_ASSET_FILE', p.workspace_id, 'asset', a.id, a.uri
    from public.assets a
    join public.projects p on p.id = a.project_id
    where a.status = 'OBSOLETE'
      and a.updated_at < now() - interval '12 months'
      and not exists (
        select 1 from public.assets other
        where other.uri = a.uri and other.id <> a.id and other.status <> 'OBSOLETE'
      )
    union all
    -- Exports no aprobados con más de 180 días: todos sus archivos.
    select 'UNAPPROVED_EXPORT_FILE', x.workspace_id, 'export', x.id, f.path
    from public.exports x
    cross join lateral (
      select x.master_uri as path
      union select x.bundle_uri
      union select v.value from jsonb_each_text(
        case when jsonb_typeof(x.metadata -> 'files') = 'object' then x.metadata -> 'files' else '{}'::jsonb end) v
      union select v.value from jsonb_each_text(
        case when jsonb_typeof(x.metadata -> 'external') = 'object' then x.metadata -> 'external' else '{}'::jsonb end) v
    ) f
    where x.status <> 'APPROVED'
      and x.created_at < now() - interval '180 days'
      and not exists (
        select 1 from public.exports keep
        where keep.status = 'APPROVED'
          and (keep.master_uri = f.path or keep.bundle_uri = f.path)
      )
  )
  select c.kind, c.workspace_id, c.entity_type, c.entity_id, c.object_path
  from candidates c
  where public.retention_path_ok(c.workspace_id, c.object_path)
    and not exists (
      select 1 from public.retention_purge_log l
      where l.object_path = c.object_path and l.status = 'PURGED'
    )
  order by c.kind, c.object_path
  limit least(greatest(coalesce(p_limit, 200), 1), 1000)
$$;

create or replace function public.record_retention_purge(
  p_kind text,
  p_workspace_id uuid,
  p_entity_type text,
  p_entity_id uuid,
  p_object_path text,
  p_ok boolean,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.retention_path_ok(p_workspace_id, p_object_path) then
    raise exception 'Ruta fuera del workspace.' using errcode = '22023';
  end if;

  insert into public.retention_purge_log (workspace_id, kind, entity_type, entity_id, object_path, status, error)
  values (p_workspace_id, p_kind, p_entity_type, p_entity_id, p_object_path,
          case when p_ok then 'PURGED' else 'FAILED' end, left(p_error, 500))
  on conflict (object_path) where status = 'PURGED' do nothing;

  if p_ok then
    perform public.write_audit_event(
      p_workspace_id, 'retention_file_purged', p_entity_type, p_entity_id,
      jsonb_build_object('kind', p_kind, 'object_path', p_object_path)
    );
  end if;
end;
$$;

revoke all on function public.retention_candidates(integer) from public, anon, authenticated;
revoke all on function public.record_retention_purge(text, uuid, text, uuid, text, boolean, text) from public, anon, authenticated;
grant execute on function public.retention_candidates(integer) to service_role;
grant execute on function public.record_retention_purge(text, uuid, text, uuid, text, boolean, text) to service_role;

-- =============================================================================
-- 6. ANONIMIZACIÓN DE CUENTAS (PD-06: suspender, no borrar)
-- =============================================================================

create or replace function public.anonymize_member_profile(p_workspace_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_workspace_role(p_workspace_id, array['PRODUCER_ADMIN']::public.workspace_role[]) then
    raise exception 'Solo producción puede anonimizar cuentas.' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'No puedes anonimizar tu propia cuenta.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_user_id and status = 'SUSPENDED'
  ) then
    raise exception 'Suspende primero al miembro en este workspace.' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.workspace_members
    where user_id = p_user_id and status in ('ACTIVE', 'INVITED')
  ) then
    raise exception 'La cuenta sigue activa en otro workspace; no se puede anonimizar.' using errcode = '22023';
  end if;

  update public.profiles
     set display_name = 'Usuario eliminado',
         email = null,
         avatar_url = null
   where user_id = p_user_id;

  perform public.write_audit_event(
    p_workspace_id, 'member_anonymized', 'user', p_user_id, '{}'::jsonb
  );
end;
$$;

revoke all on function public.anonymize_member_profile(uuid, uuid) from public, anon;
grant execute on function public.anonymize_member_profile(uuid, uuid) to authenticated, service_role;
