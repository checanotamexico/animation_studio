-- 20261210000060_s3_reconcile_scene_plan.sql
-- Concilia S3 (aplicada en producción antes que S2) con S2:
-- * El plan de escenas se aprueba con review_scene_plan (S2), que deja revisión y
--   auditoría, y además fija el indicador vigente de S3 (scene_plan_approved_at),
--   que una edición de escenas invalida.
-- * is_scene_plan_approved usa ese indicador vigente; approve_scene_plan queda como
--   atajo sin comentario.
-- * Las tareas de video usan el límite máximo (180 s): el proveedor tarda minutos.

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
create or replace function public.approve_scene_plan(p_episode_id uuid) returns void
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

create or replace function public.enqueue_generation(p_actor uuid, p_scene uuid, p_type public.generation_task_type,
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
