create extension if not exists pgmq;
select pgmq.create('studio_generation');
create schema generation_internal;
revoke all on schema generation_internal from public, anon, authenticated;

alter table public.projects
  add column budget_usd numeric(14,6) check (budget_usd >= 0),
  add column allow_admin_budget_override boolean not null default false;
alter table public.episodes
  add column budget_usd numeric(14,6) check (budget_usd >= 0),
  add column scene_plan_approved_at timestamptz,
  add column scene_plan_approved_by uuid references auth.users(id) on delete set null;
-- Keep the approval marker writable only from the plan RPC and invalidation trigger.
create function generation_internal.guard_plan() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user <> 'postgres' and (
    (tg_op = 'INSERT' and (new.scene_plan_approved_at is not null or new.scene_plan_approved_by is not null))
    or (tg_op = 'UPDATE' and (new.scene_plan_approved_at, new.scene_plan_approved_by)
        is distinct from (old.scene_plan_approved_at, old.scene_plan_approved_by))
  ) then
    raise exception 'La aprobación del plan requiere la RPC.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_scene_plan before insert or update of scene_plan_approved_at, scene_plan_approved_by on public.episodes
  for each row execute function generation_internal.guard_plan();

-- El plan se aprueba con review_scene_plan (S2): deja la revisión y la
-- auditoría. Aquí se agrega el indicador vigente, que una edición de escenas
-- invalida (ver invalidate_plan).
CREATE OR REPLACE FUNCTION public.review_scene_plan(
  p_episode_id UUID,
  p_decision public.review_decision,
  p_comments TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_episode public.episodes;
  v_workspace_id UUID;
  v_scene_count INTEGER;
  v_review_id UUID;
  v_comments TEXT := NULLIF(trim(COALESCE(p_comments, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_episode FROM public.episodes WHERE id = p_episode_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Episodio no encontrado.' USING ERRCODE = '22023';
  END IF;

  v_workspace_id := public.project_workspace_id(v_episode.project_id);

  IF NOT public.has_workspace_role(v_workspace_id, ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]) THEN
    RAISE EXCEPTION 'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar el plan de escenas.'
      USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('APPROVED', 'CHANGES_REQUESTED') THEN
    RAISE EXCEPTION 'Decisión inválida para el plan de escenas: %.', p_decision USING ERRCODE = '22023';
  END IF;

  IF p_decision = 'CHANGES_REQUESTED' AND (v_comments IS NULL OR char_length(v_comments) < 3) THEN
    RAISE EXCEPTION 'Explica qué cambios necesita el plan de escenas.' USING ERRCODE = '22023';
  END IF;

  -- S3: el plan se puede volver a aprobar en producción, porque editar una
  -- escena lo invalida y la generación exige un plan vigente.
  IF v_episode.status NOT IN ('DRAFT', 'IN_PREP', 'IN_PRODUCTION') THEN
    RAISE EXCEPTION 'El plan de escenas solo se revisa en DRAFT, IN_PREP o IN_PRODUCTION (estado actual: %).', v_episode.status
      USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_scene_count FROM public.scenes WHERE episode_id = p_episode_id;
  IF p_decision = 'APPROVED' AND v_scene_count = 0 THEN
    RAISE EXCEPTION 'El plan de escenas debe tener al menos una escena.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.reviews (
    workspace_id, target_type, target_id, reviewer_id, decision, comments, scope, created_by
  )
  VALUES (
    v_workspace_id, 'EPISODE', p_episode_id, auth.uid(), p_decision,
    COALESCE(v_comments, format('Plan de %s escena(s) aprobado.', v_scene_count)),
    'SCENE_PLAN', auth.uid()
  )
  RETURNING id INTO v_review_id;

  UPDATE public.episodes
  SET scene_plan_approved_at = CASE WHEN p_decision = 'APPROVED' THEN now() END,
      scene_plan_approved_by = CASE WHEN p_decision = 'APPROVED' THEN auth.uid() END
  WHERE id = p_episode_id;

  PERFORM public.write_audit_event(
    v_workspace_id,
    CASE WHEN p_decision = 'APPROVED' THEN 'SCENE_PLAN_APPROVED' ELSE 'SCENE_PLAN_CHANGES_REQUESTED' END,
    'episode', p_episode_id,
    jsonb_build_object('review_id', v_review_id, 'scene_count', v_scene_count, 'comments', v_comments)
  );

  RETURN v_review_id;
END;
$$;


create or replace function public.is_scene_plan_approved(p_episode_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select scene_plan_approved_at is not null from public.episodes where id = p_episode_id), false);
$$;

-- Atajo para aprobar sin comentario.
create function public.approve_scene_plan(p_episode_id uuid) returns void
language sql security definer set search_path = public as $$
  select public.review_scene_plan(p_episode_id, 'APPROVED', null);
$$;
revoke all on function public.approve_scene_plan(uuid) from public, anon;
grant execute on function public.approve_scene_plan(uuid) to authenticated;

-- Planes aprobados antes de esta migración.
update public.episodes e set scene_plan_approved_at = r.created_at, scene_plan_approved_by = r.reviewer_id
  from (
    select distinct on (target_id) target_id, decision, created_at, reviewer_id
    from public.reviews
    where target_type = 'EPISODE' and scope = 'SCENE_PLAN' and decision in ('APPROVED','CHANGES_REQUESTED')
    order by target_id, created_at desc, id desc
  ) r
  where r.target_id = e.id and r.decision = 'APPROVED';

create function generation_internal.invalidate_plan() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.episode_id, new.order_index, new.description, new.action, new.dialogue, new.duration_sec)
    is not distinct from (old.episode_id, old.order_index, old.description, old.action, old.dialogue, old.duration_sec)
  then return null; end if;
  update public.episodes set scene_plan_approved_at = null, scene_plan_approved_by = null
    where id in (old.episode_id, new.episode_id) and scene_plan_approved_at is not null;
  return null;
end;
$$;
create trigger invalidate_scene_plan after insert or update or delete on public.scenes
  for each row execute function generation_internal.invalidate_plan();

create type public.generation_cost_source as enum ('PROVIDER', 'CALCULATED', 'ESTIMATE');
alter table public.generation_tasks
  add column error_code text,
  add column retryable boolean not null default false,
  add column max_attempts integer not null default 3 check (max_attempts between 1 and 4),
  add column next_attempt_at timestamptz not null default now(),
  add column heartbeat_at timestamptz,
  add column timeout_sec integer not null default 90 check (timeout_sec between 1 and 180),
  add column lease_id uuid,
  add column queue_message_id bigint,
  add column project_id uuid references public.projects(id) on delete set null,
  add column episode_id uuid references public.episodes(id) on delete set null,
  add column estimated_cost_amount numeric(12,6) check (estimated_cost_amount >= 0),
  add column actual_cost_amount numeric(12,6) check (actual_cost_amount >= 0),
  add column cost_source public.generation_cost_source not null default 'ESTIMATE';
update public.generation_tasks set estimated_cost_amount = cost_amount;
update public.generation_tasks t set episode_id = e.id, project_id = e.project_id
  from public.scenes s join public.episodes e on e.id = s.episode_id where t.scene_id = s.id;
create index generation_project_budget on public.generation_tasks(project_id, episode_id);
create index generation_reaper on public.generation_tasks(heartbeat_at) where status = 'RUNNING';
create index generation_provider_outcomes on public.generation_tasks(completed_at, provider) where status in ('FAILED', 'COMPLETED');

-- Scope and reservations are written only by trusted enqueue commands.
drop policy generation_tasks_insert on public.generation_tasks;
revoke insert on public.generation_tasks from authenticated;

create function generation_internal.preflight(p_scene uuid, p_type public.generation_task_type, p_estimate numeric)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  s public.scenes;
  e public.episodes;
  p public.projects;
  v_project_spent numeric;
  v_episode_spent numeric;
  v_project_pending numeric;
  v_episode_pending numeric;
  v_remaining numeric;
  v_error text;
begin
  select * into s from public.scenes where id = p_scene;
  select * into e from public.episodes where id = s.episode_id;
  select * into p from public.projects where id = e.project_id;
  if p.id is null then raise exception 'Escena sin contexto de producción.' using errcode = '22023'; end if;
  select coalesce(sum(spent),0), coalesce(sum(spent) filter (where episode_id = e.id),0),
    coalesce(sum(reserved),0), coalesce(sum(reserved) filter (where episode_id = e.id),0)
    into v_project_spent, v_episode_spent, v_project_pending, v_episode_pending
    from (
      select t.episode_id,
        case when t.status = 'COMPLETED' then coalesce(t.actual_cost_amount,t.estimated_cost_amount)
             when t.status = 'FAILED' then t.actual_cost_amount end spent,
        case when t.status in ('QUEUED','RUNNING') then t.estimated_cost_amount end reserved
      from public.generation_tasks t where t.project_id = p.id and t.cost_currency = 'USD'
    ) totals;
  v_remaining := least(p.budget_usd - v_project_spent - v_project_pending,
    e.budget_usd - v_episode_spent - v_episode_pending);
  if s.status = 'APPROVED' then
    v_error := 'La escena ya está aprobada.';
  elsif e.scene_plan_approved_at is null then
    v_error := 'Primero aprueba el plan de escenas.';
  elsif p_type = 'VIDEO_CLIP' and (
    select count(distinct a.type) from public.scene_asset_links l join public.assets a on a.id = l.asset_id
    where l.scene_id = s.id and a.project_id = p.id and a.status = 'APPROVED' and a.type in ('CHARACTER','SET')
  ) < 2 then
    v_error := 'Vincula un personaje y un set aprobados.';
  elsif p_type = 'VOICE_AUDIO' and (
    coalesce(trim(s.dialogue), '') = '' or not exists (
      select 1 from public.scene_asset_links l join public.assets a on a.id = l.asset_id
      join public.characters c on c.id = a.character_id
      where l.scene_id = s.id and a.type = 'CHARACTER' and a.status = 'APPROVED'
        and a.project_id = p.id and c.project_id = p.id
        and jsonb_typeof(c.voice_config) = 'object' and c.voice_config <> '{}'::jsonb
    )
  ) then
    v_error := 'Añade diálogo y vincula un personaje aprobado con voz configurada.';
  end if;
  return jsonb_build_object('error', v_error, 'project_spent', v_project_spent,
    'episode_spent', v_episode_spent, 'project_reserved', v_project_pending, 'episode_reserved', v_episode_pending,
    'remaining', v_remaining, 'over_budget', coalesce(p_estimate > v_remaining, false),
    'allow_override', p.allow_admin_budget_override);
end;
$$;

create function public.validate_generation_preflight(p_scene_id uuid, p_task_type public.generation_task_type,
  p_estimate numeric default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_result jsonb;
begin
  if not public.has_workspace_role(public.scene_workspace_id(p_scene_id), public.roles_generation()) then
    raise exception 'Generación no autorizada.' using errcode = '42501';
  end if;
  v_result := generation_internal.preflight(p_scene_id,p_task_type,p_estimate);
  return v_result || jsonb_build_object('allow_override',
    public.has_workspace_role(public.scene_workspace_id(p_scene_id),array['PRODUCER_ADMIN']::public.workspace_role[])
    and (v_result->>'allow_override')::boolean);
end;
$$;
revoke all on function public.validate_generation_preflight(uuid,public.generation_task_type,numeric) from public, anon;
grant execute on function public.validate_generation_preflight(uuid,public.generation_task_type,numeric) to authenticated;

create function generation_internal.publish() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'QUEUED' then
    select pgmq.send('studio_generation', jsonb_build_object('id',new.id),
      greatest(0,ceil(extract(epoch from new.next_attempt_at - clock_timestamp())))::integer) into new.queue_message_id;
  end if;
  return new;
end;
$$;
create trigger publish_generation_task before insert on public.generation_tasks
  for each row execute function generation_internal.publish();

-- Assign durable messages to work accepted before this migration.
update public.generation_tasks t set queue_message_id = (select pgmq.send('studio_generation', jsonb_build_object('id',t.id)))
  where status = 'QUEUED';

create function public.enqueue_generation(p_actor uuid, p_scene uuid, p_type public.generation_task_type,
  p_provider text, p_model text, p_prompt text, p_parameters jsonb, p_estimate numeric,
  p_key text, p_override boolean default false, p_parent uuid default null, p_delay integer default 0)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_parent public.generation_tasks;
  v_project public.projects;
  v_episode uuid;
  v_check jsonb;
  v_existing uuid;
begin
  if p_estimate is null or p_estimate < 0 then raise exception 'Estimación inválida.' using errcode = '22023'; end if;
  select e.id, e.project_id into v_episode, v_project.id
    from public.scenes s join public.episodes e on s.episode_id = e.id where s.id = p_scene;
  select * into v_project from public.projects where id = v_project.id for update;
  if not exists (
    select 1 from public.workspace_members where workspace_id = v_project.workspace_id
      and user_id = p_actor and status = 'ACTIVE' and role = any(public.roles_generation())
  ) then raise exception 'Generación no autorizada.' using errcode = '42501'; end if;
  if p_parent is not null then
    select * into v_parent from public.generation_tasks where id = p_parent
      and workspace_id = v_project.workspace_id and scene_id = p_scene for update;
    if not found or v_parent.status not in ('FAILED','CANCELLED') or v_parent.attempt_number >= v_parent.max_attempts then
      raise exception 'El intento no admite más reintentos.' using errcode = '22023';
    end if;
    p_key := 'retry:' || p_parent;
  else
    p_key := 's3:' || p_actor || ':' || p_scene || ':' || p_key;
  end if;
  select id into v_existing from public.generation_tasks where idempotency_key = p_key;
  if found then return v_existing; end if;
  perform 1 from public.episodes where id = v_episode for update;
  v_check := generation_internal.preflight(p_scene, p_type, p_estimate);
  if v_check->>'error' is not null then raise exception '%', v_check->>'error' using errcode='22023'; end if;
  if (v_check->>'over_budget')::boolean and not (
    p_override and v_project.allow_admin_budget_override and exists (
      select 1 from public.workspace_members where workspace_id = v_project.workspace_id
      and user_id = p_actor and status = 'ACTIVE' and role = 'PRODUCER_ADMIN'
    )
  ) then raise exception 'El intento excede el presupuesto disponible.' using errcode='P0001'; end if;
  insert into public.generation_tasks (workspace_id, project_id, episode_id, scene_id, task_type, provider,
    model, prompt, parameters, estimated_cost_amount, cost_amount, cost_currency, created_by,
    idempotency_key, parent_task_id, attempt_number, max_attempts, timeout_sec, next_attempt_at)
  values (v_project.workspace_id, v_project.id, v_episode, p_scene, p_type, p_provider,
    p_model, p_prompt, p_parameters, p_estimate, p_estimate, 'USD', p_actor,
    p_key, p_parent, coalesce(v_parent.attempt_number + 1, 1), coalesce(v_parent.max_attempts,3),
    -- El video tarda minutos en el proveedor: usa el máximo permitido (180 s).
    coalesce(v_parent.timeout_sec, case when p_type = 'VIDEO_CLIP' then 180 else 90 end),
    now() + make_interval(secs => p_delay)) returning id into v_existing;
  return v_existing;
end;
$$;


create or replace function public.guard_scene_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'DRAFT' and new.approved_task_id is null then return new; end if;
  elsif new.status is not distinct from old.status
        and new.approved_task_id is not distinct from old.approved_task_id then
    return new;
  elsif current_user = 'postgres' and current_setting('app.via_review_rpc', true) = 'on' then
    return new;
  elsif new.approved_task_id is not distinct from old.approved_task_id then
    if (current_user = 'service_role' or (current_user = 'postgres' and current_setting('app.generation_worker', true) = 'on')) and new.status not in ('APPROVED', 'CHANGES_REQUESTED') then
      return new;
    elsif old.status in ('DRAFT', 'READY_TO_GENERATE') and new.status in ('DRAFT', 'READY_TO_GENERATE') then
      return new;
    end if;
  end if;
  raise exception 'Transición o selección de toma de escena no autorizada.' using errcode = '42501';
end;
$$;

-- Run the scene transition in the same transaction as the job outcome.
create function generation_internal.scene_status(p_scene uuid, p_status public.scene_status)
returns void language plpgsql set search_path = '' as $$
begin
  perform set_config('app.generation_worker', 'on', true);
  update public.scenes set status = p_status
    where id = p_scene and (
      (p_status = 'GENERATING' and status in ('DRAFT','READY_TO_GENERATE','CHANGES_REQUESTED'))
      or (p_status = 'IN_REVIEW' and status in ('GENERATING','DRAFT','READY_TO_GENERATE'))
      or (p_status = 'READY_TO_GENERATE' and status = 'GENERATING' and not exists (
        select 1 from public.generation_tasks where scene_id = p_scene and status in ('QUEUED','RUNNING')
      ))
    );
  perform set_config('app.generation_worker', '', true);
end;
$$;

create function public.claim_generation_batch(p_limit integer)
returns setof public.generation_tasks language plpgsql security definer set search_path = '' as $$
declare
  m record;
  t public.generation_tasks;
begin
  for m in select * from pgmq.read('studio_generation', 240, least(8,greatest(1,p_limit))) loop
    update public.generation_tasks set status = 'RUNNING', started_at = now(),
      progress = 20, lease_id = gen_random_uuid(), heartbeat_at = now()
      where queue_message_id = m.msg_id and status = 'QUEUED' and next_attempt_at <= now()
      returning * into t;
    if found then
      perform generation_internal.scene_status(t.scene_id, 'GENERATING');
      return next t;
    elsif not exists (select 1 from public.generation_tasks where queue_message_id = m.msg_id and status in ('QUEUED','RUNNING')) then
      perform pgmq.archive('studio_generation',m.msg_id);
    end if;
  end loop;
end;
$$;
create unique index generation_message_id on public.generation_tasks(queue_message_id) where queue_message_id is not null;

create function public.finish_generation(p_id uuid, p_lease uuid, p_outcome jsonb, p_reaped boolean default false)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  t public.generation_tasks;
  v_project uuid;
  v_code text := p_outcome->>'error_code';
  v_retryable boolean := coalesce((p_outcome->>'retryable')::boolean,false);
  v_amount numeric := (p_outcome->>'actual_cost_amount')::numeric;
  v_source public.generation_cost_source := coalesce(p_outcome->>'cost_source','ESTIMATE')::public.generation_cost_source;
  v_currency text := coalesce(p_outcome->>'cost_currency','USD');
begin
  select project_id into v_project from public.generation_tasks where id = p_id;
  perform 1 from public.projects where id = v_project for update;
  select * into t from public.generation_tasks where id = p_id and status = 'RUNNING'
    and lease_id is not distinct from p_lease for update;
  if not found or (p_reaped and coalesce(t.heartbeat_at,t.started_at,t.created_at)
    + make_interval(secs => t.timeout_sec) >= clock_timestamp()) then return false; end if;

  update public.generation_tasks set
    status = case when v_code is null then 'COMPLETED' else 'FAILED' end::public.generation_task_status,
    progress = case when v_code is null then 100 else progress end, completed_at = now(),
    result_uri = p_outcome->>'result_uri', provider_metadata = coalesce(p_outcome->'provider_metadata','{}'::jsonb),
    error_code = v_code, error_message = p_outcome->>'error_message', retryable = v_retryable,
    actual_cost_amount = v_amount, cost_source = v_source, cost_currency = v_currency,
    cost_amount = case when v_code is null then coalesce(v_amount,t.estimated_cost_amount) else v_amount end,
    lease_id = null
    where id = t.id;
  if t.queue_message_id is not null then perform pgmq.archive('studio_generation', t.queue_message_id); end if;

  if v_code is null or v_amount is not null then
    insert into public.audit_logs(workspace_id,action,entity_type,entity_id,metadata)
      values (t.workspace_id,'generation_cost_recorded','generation_task',t.id,
      jsonb_build_object('provider',t.provider,'units',coalesce(p_outcome->'units','1'::jsonb),
        'amount',coalesce(v_amount,t.estimated_cost_amount),'currency',v_currency,'source',v_source));
  end if;
  if v_code is null then
    perform generation_internal.scene_status(t.scene_id, 'IN_REVIEW');
  else
    if v_retryable and t.attempt_number < t.max_attempts and t.scene_id is not null then
      begin
        perform public.enqueue_generation(t.created_by,t.scene_id,t.task_type,t.provider,t.model,
          t.prompt,t.parameters,t.estimated_cost_amount,'auto',false,t.id,
          (array[30,120,480])[least(t.attempt_number,3)]);
      exception when sqlstate 'P0001' or sqlstate '22023' or insufficient_privilege then
        -- Budget, access or production prerequisites can change while a task is running.
        null;
      end;
    end if;
    perform generation_internal.scene_status(t.scene_id, 'READY_TO_GENERATE');
  end if;
  if p_reaped then
    insert into public.audit_logs(workspace_id,action,entity_type,entity_id,metadata)
      values (t.workspace_id,'generation_reaped','generation_task',t.id,jsonb_build_object('provider',t.provider));
  end if;
  return true;
end;
$$;

create function public.reap_generation_tasks() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  v_count integer := 0;
begin
  for t in select id, lease_id from public.generation_tasks
    where status = 'RUNNING' and coalesce(heartbeat_at,started_at,created_at)
      + make_interval(secs => timeout_sec) < clock_timestamp()
    order by project_id, id limit 50
  loop
    if public.finish_generation(t.id,t.lease_id,
      '{"error_code":"TIMEOUT","error_message":"El worker perdió el heartbeat.","retryable":true}',true)
    then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end;
$$;

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  entity_type text not null,
  entity_id uuid not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user_recent on public.notifications(user_id,created_at desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated;
grant select, update(read_at) on public.notifications to authenticated;
create policy notifications_owner_read on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_owner_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$$;

create function generation_internal.notify_transition() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_roles public.workspace_role[];
  v_workspace uuid;
  v_payload jsonb;
  v_type text;
  v_recipient uuid;
begin
  if tg_op = 'UPDATE' and new.status = old.status then return null; end if;
  if tg_table_name = 'generation_tasks' and new.status::text in ('COMPLETED','FAILED') then
    v_recipient := new.created_by;
    v_type := 'TASK_' || new.status::text;
    v_payload := jsonb_build_object('project_id',new.project_id,'episode_id',new.episode_id,'attempt',new.attempt_number);
  elsif tg_table_name = 'scenes' and new.status::text in ('IN_REVIEW','CHANGES_REQUESTED') then
    v_type := 'SCENE_' || new.status::text;
    v_workspace := public.episode_workspace_id(new.episode_id);
    v_payload := jsonb_build_object('project_id',(select project_id from public.episodes where id=new.episode_id),
      'episode_id',new.episode_id);
    if new.status::text = 'IN_REVIEW' then v_roles := public.roles_review_decision();
    else v_recipient := new.created_by; end if;
  elsif tg_table_name = 'exports' and new.status::text = 'VALIDATING' then
    v_type := 'MASTER_VALIDATING';
    v_workspace := new.workspace_id;
    v_roles := public.roles_approval();
    v_payload := jsonb_build_object('project_id',new.project_id,'episode_id',new.episode_id);
  else return null;
  end if;
  insert into public.notifications(user_id,type,entity_type,entity_id,payload)
    select user_id,v_type,tg_table_name,new.id,v_payload from (
      select v_recipient as user_id where v_recipient is not null
      union
      select m.user_id from public.workspace_members m
        where m.workspace_id=v_workspace and m.status='ACTIVE' and m.role=any(v_roles)
    ) users;
  return null;
end;
$$;
create trigger notify_generation after update of status on public.generation_tasks
  for each row execute function generation_internal.notify_transition();
create trigger notify_scene after update of status on public.scenes
  for each row execute function generation_internal.notify_transition();
create trigger notify_export after insert or update of status on public.exports
  for each row execute function generation_internal.notify_transition();

create function public.generation_health()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'reaped', (select count(*) from public.audit_logs where action='generation_reaped' and created_at > now()-interval '10 min'),
    'provider_failures', coalesce((
      select jsonb_agg(jsonb_build_object('provider',provider,'rate',rate))
      from (select provider, avg((status='FAILED')::int) rate
        from public.generation_tasks where status in ('COMPLETED','FAILED') and completed_at > now()-interval '1 hour'
        group by provider having avg((status='FAILED')::int) > 0.2) rates
    ),'[]'::jsonb),
    'budget_exceeded', (
      select count(*) from (
        select p.id from public.projects p join public.generation_tasks t on t.project_id=p.id and t.cost_currency='USD'
        where p.budget_usd is not null group by p.id having sum(coalesce(t.actual_cost_amount,
          case when t.status='COMPLETED' then t.estimated_cost_amount end)) > p.budget_usd
        union all
        select e.id from public.episodes e join public.generation_tasks t on t.episode_id=e.id and t.cost_currency='USD'
        where e.budget_usd is not null group by e.id having sum(coalesce(t.actual_cost_amount,
          case when t.status='COMPLETED' then t.estimated_cost_amount end)) > e.budget_usd
      ) budgets
    ));
$$;

revoke all on function
  public.enqueue_generation(uuid,uuid,public.generation_task_type,text,text,text,jsonb,numeric,text,boolean,uuid,integer),
  public.claim_generation_batch(integer), public.finish_generation(uuid,uuid,jsonb,boolean),
  public.reap_generation_tasks(), public.generation_health() from public, anon, authenticated;
grant execute on function
  public.enqueue_generation(uuid,uuid,public.generation_task_type,text,text,text,jsonb,numeric,text,boolean,uuid,integer),
  public.claim_generation_batch(integer), public.finish_generation(uuid,uuid,jsonb,boolean),
  public.reap_generation_tasks(), public.generation_health() to service_role;


create function generation_internal.guard_episode_budget() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'postgres'
    and (tg_op = 'INSERT' and new.budget_usd is not null
      or tg_op = 'UPDATE' and new.budget_usd is distinct from old.budget_usd)
    and not public.has_workspace_role(public.project_workspace_id(new.project_id),
      array['PRODUCER_ADMIN']::public.workspace_role[])
  then raise exception 'Solo Producción puede definir el presupuesto.' using errcode='42501'; end if;
  return new;
end;
$$;
create trigger guard_episode_budget before insert or update of budget_usd on public.episodes
  for each row execute function generation_internal.guard_episode_budget();

create function public.configure_generation_budget(p_project uuid, p_episode uuid,
  p_project_budget numeric, p_episode_budget numeric, p_allow_override boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_workspace_role(public.project_workspace_id(p_project),
    array['PRODUCER_ADMIN']::public.workspace_role[]) then
    raise exception 'Solo Producción puede definir el presupuesto.' using errcode='42501';
  end if;
  update public.projects set budget_usd=p_project_budget, allow_admin_budget_override=p_allow_override
    where id=p_project;
  update public.episodes set budget_usd=p_episode_budget where id=p_episode and project_id=p_project;
  if not found then raise exception 'Episodio fuera del proyecto.' using errcode='22023'; end if;
end;
$$;
revoke all on function public.configure_generation_budget(uuid,uuid,numeric,numeric,boolean) from public, anon;
grant execute on function public.configure_generation_budget(uuid,uuid,numeric,numeric,boolean) to authenticated;


create table public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  review_email boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;
revoke all on public.notification_preferences from public, anon, authenticated;
grant select on public.notification_preferences to authenticated;
create policy notification_preferences_self on public.notification_preferences
  for select to authenticated using (user_id = (select auth.uid()));

create function public.set_review_email_preference(p_enabled boolean) returns void
language sql security definer set search_path = '' as $$
  insert into public.notification_preferences(user_id,review_email)
  values (auth.uid(),p_enabled) on conflict(user_id)
  do update set review_email=excluded.review_email,updated_at=now();
$$;
revoke all on function public.set_review_email_preference(boolean) from public, anon;
grant execute on function public.set_review_email_preference(boolean) to authenticated;

create table generation_internal.review_mail (
  notification_id uuid primary key references public.notifications(id) on delete cascade,
  queued_at timestamptz not null default now(),
  next_at timestamptz not null default now(),
  attempts smallint not null default 0,
  lease uuid,
  finished_at timestamptz
);
create index review_mail_pending on generation_internal.review_mail(next_at) where finished_at is null;
create function generation_internal.queue_review_mail() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.type = 'SCENE_IN_REVIEW' and exists (
    select 1 from public.notification_preferences where user_id = new.user_id and review_email
  ) then
    insert into generation_internal.review_mail(notification_id) values (new.id);
  end if;
  return null;
end;
$$;
create trigger queue_review_mail after insert on public.notifications
  for each row execute function generation_internal.queue_review_mail();

create function public.claim_review_mail()
returns table(notification_id uuid, lease uuid, email text, scene_id uuid, project_id text)
language sql security definer set search_path = '' as $$
  with candidates as (
    select m.notification_id,n.entity_id,n.payload,u.email
    from generation_internal.review_mail m
    join public.notifications n on n.id=m.notification_id
    join public.notification_preferences p on p.user_id=n.user_id and p.review_email
    join auth.users u on u.id=n.user_id and u.email_confirmed_at is not null and u.email is not null
    join public.workspace_members wm on wm.user_id=n.user_id and wm.status='ACTIVE'
      and wm.workspace_id=public.scene_workspace_id(n.entity_id)
      and wm.role=any(public.roles_review_decision())
    join public.scenes s on s.id=n.entity_id and s.status='IN_REVIEW'
    where m.finished_at is null and m.next_at<=now() and m.attempts<4 and m.queued_at > now()-interval '12 hours'
    order by m.next_at limit 4 for update of m skip locked
  ), claimed as (
    update generation_internal.review_mail m set attempts=attempts+1,
      lease=gen_random_uuid(),next_at=now()+interval '2 minutes'
    from candidates c where m.notification_id=c.notification_id
    returning m.notification_id,m.lease,c.email,c.entity_id,c.payload
  )
  select notification_id,lease,email,entity_id,payload->>'project_id' from claimed;
$$;
create function public.finish_review_mail(p_id uuid,p_lease uuid,p_retry boolean)
returns void language sql security definer set search_path = '' as $$
  update generation_internal.review_mail set lease=null,
    finished_at=case when not p_retry or attempts>=4 then now() end
    where notification_id=p_id and lease=p_lease;
$$;
revoke all on function public.claim_review_mail(),public.finish_review_mail(uuid,uuid,boolean)
  from public,anon,authenticated;
grant execute on function public.claim_review_mail(),public.finish_review_mail(uuid,uuid,boolean) to service_role;


create index generation_reaper_audit_window on public.audit_logs(created_at) where action='generation_reaped';

create or replace function public.cancel_generation_task(p_task_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  t public.generation_tasks;
begin
  select * into t from public.generation_tasks where id=p_task_id;
  if not public.has_workspace_role(t.workspace_id,public.roles_generation()) then
    raise exception 'Cancelación de tarea no autorizada.' using errcode='42501';
  end if;
  perform 1 from public.projects where id=t.project_id for update;
  update public.generation_tasks set status='CANCELLED',completed_at=now() where id=p_task_id and status='QUEUED';
  if not found then raise exception 'Solo se pueden cancelar tareas en cola.' using errcode='22023'; end if;
  if t.queue_message_id is not null then perform pgmq.archive('studio_generation',t.queue_message_id); end if;
  perform generation_internal.scene_status(t.scene_id,'READY_TO_GENERATE');
end;
$$;

