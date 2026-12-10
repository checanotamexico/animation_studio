-- =============================================================================
-- AI Animation Studio — S2 · Episodios: edición, transiciones y plan de escenas
-- Archivo: supabase/migrations/20261209000300_s2_episode_lifecycle.sql
--
-- WP-2.4 (A-03, FR-004, FR-006):
--   * Nuevo campo `format` en episodios.
--   * Un episodio APPROVED o EXPORTED no se puede editar.
--   * Transiciones: se avanza de una etapa en una etapa
--       DRAFT → IN_PREP → IN_PRODUCTION → IN_REVIEW → APPROVED → EXPORTED
--     y se puede retroceder a cualquier etapa hasta IN_REVIEW.
--     EXPORTED es final y solo se alcanza con una exportación aprobada.
--   * Aprobación del plan de escenas (§6.1, paso 6): requisito para pasar a
--     IN_PRODUCTION.
--   * Las puertas de calidad del trigger son las mismas que reporta
--     check_episode_quality_gates() (incluye guion y activos aprobados).
-- =============================================================================

-- =============================================================================
-- 1. COLUMNAS NUEVAS
-- =============================================================================

ALTER TABLE public.episodes
  ADD COLUMN IF NOT EXISTS format TEXT CHECK (format IS NULL OR char_length(format) <= 60);

ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS scope TEXT CHECK (scope IS NULL OR scope IN ('SCENE_PLAN'));

CREATE INDEX IF NOT EXISTS idx_reviews_scene_plan
  ON public.reviews(target_id, created_at DESC)
  WHERE target_type = 'EPISODE' AND scope = 'SCENE_PLAN';

-- =============================================================================
-- 2. PLAN DE ESCENAS
-- =============================================================================

-- El plan está aprobado si la última decisión registrada sobre él es APPROVED.
CREATE OR REPLACE FUNCTION public.is_scene_plan_approved(p_episode_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT r.decision = 'APPROVED'
    FROM public.reviews r
    WHERE r.target_type = 'EPISODE'
      AND r.target_id = p_episode_id
      AND r.scope = 'SCENE_PLAN'
      AND r.decision IN ('APPROVED', 'CHANGES_REQUESTED')
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 1
  ), FALSE);
$$;

REVOKE ALL ON FUNCTION public.is_scene_plan_approved(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_scene_plan_approved(UUID) TO authenticated;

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

  IF v_episode.status NOT IN ('DRAFT', 'IN_PREP') THEN
    RAISE EXCEPTION 'El plan de escenas solo se revisa en DRAFT o IN_PREP (estado actual: %).', v_episode.status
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

  PERFORM public.write_audit_event(
    v_workspace_id,
    CASE WHEN p_decision = 'APPROVED' THEN 'SCENE_PLAN_APPROVED' ELSE 'SCENE_PLAN_CHANGES_REQUESTED' END,
    'episode', p_episode_id,
    jsonb_build_object('review_id', v_review_id, 'scene_count', v_scene_count, 'comments', v_comments)
  );

  RETURN v_review_id;
END;
$$;

REVOKE ALL ON FUNCTION public.review_scene_plan(UUID, public.review_decision, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_scene_plan(UUID, public.review_decision, TEXT) TO authenticated;

-- =============================================================================
-- 3. PUERTAS DE CALIDAD (se agrega el estado del plan de escenas al reporte)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.check_episode_quality_gates(p_episode_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_scenes INTEGER := 0;
  v_approved_scenes INTEGER := 0;
  v_has_approved_script BOOLEAN := FALSE;
  v_unapproved_linked_assets INTEGER := 0;
  v_open_critical_defects INTEGER := 0;
BEGIN
  SELECT
    COUNT(*)::INTEGER,
    COUNT(*) FILTER (WHERE s.status = 'APPROVED')::INTEGER
  INTO v_total_scenes, v_approved_scenes
  FROM public.scenes s
  WHERE s.episode_id = p_episode_id;

  SELECT EXISTS (
    SELECT 1 FROM public.scripts sc
    WHERE sc.episode_id = p_episode_id AND sc.status = 'APPROVED'
  )
  INTO v_has_approved_script;

  SELECT COUNT(DISTINCT sal.asset_id)::INTEGER
  INTO v_unapproved_linked_assets
  FROM public.scene_asset_links sal
  JOIN public.scenes s ON s.id = sal.scene_id
  JOIN public.assets a ON a.id = sal.asset_id
  WHERE s.episode_id = p_episode_id
    AND a.status <> 'APPROVED';

  SELECT COUNT(*)::INTEGER
  INTO v_open_critical_defects
  FROM public.reviews r
  WHERE r.severity = 'CRITICAL'
    AND r.is_resolved = FALSE
    AND (
      (r.target_type = 'EPISODE' AND r.target_id = p_episode_id)
      OR (
        r.target_type = 'SCENE'
        AND r.target_id IN (SELECT s.id FROM public.scenes s WHERE s.episode_id = p_episode_id)
      )
    );

  RETURN jsonb_build_object(
    'episode_id', p_episode_id,
    'scene_plan_approved', public.is_scene_plan_approved(p_episode_id),
    'has_approved_script', v_has_approved_script,
    'total_scenes', v_total_scenes,
    'approved_scenes', v_approved_scenes,
    'all_scenes_approved', (v_total_scenes > 0 AND v_total_scenes = v_approved_scenes),
    'unapproved_linked_assets', v_unapproved_linked_assets,
    'all_linked_assets_approved', (v_unapproved_linked_assets = 0),
    'open_critical_defects', v_open_critical_defects,
    'zero_critical_defects', (v_open_critical_defects = 0),
    'can_approve', (
      v_has_approved_script
      AND v_total_scenes > 0
      AND v_total_scenes = v_approved_scenes
      AND v_unapproved_linked_assets = 0
      AND v_open_critical_defects = 0
    )
  );
END;
$$;

-- =============================================================================
-- 4. CICLO DE VIDA DEL EPISODIO (reemplaza trg_enforce_episode_quality_gates)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.episode_status_rank(p_status public.episode_status)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT array_position(enum_range(NULL::public.episode_status), p_status);
$$;

CREATE OR REPLACE FUNCTION public.episode_status_transition_allowed(
  p_from public.episode_status,
  p_to public.episode_status
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_from = p_to THEN TRUE
    WHEN p_from = 'EXPORTED' THEN FALSE
    -- avanzar exactamente una etapa
    WHEN public.episode_status_rank(p_to) = public.episode_status_rank(p_from) + 1 THEN TRUE
    -- retroceder a cualquier etapa hasta IN_REVIEW
    WHEN public.episode_status_rank(p_to) < public.episode_status_rank(p_from)
         AND public.episode_status_rank(p_to) <= public.episode_status_rank('IN_REVIEW') THEN TRUE
    ELSE FALSE
  END;
$$;

GRANT EXECUTE ON FUNCTION public.episode_status_rank(public.episode_status) TO authenticated;
GRANT EXECUTE ON FUNCTION public.episode_status_transition_allowed(public.episode_status, public.episode_status) TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_episode_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_workspace_id UUID;
  v_gates JSONB;
  v_missing TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Un episodio nuevo siempre nace en DRAFT (recibido: %).', NEW.status
        USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    RAISE EXCEPTION 'Un episodio no puede moverse a otro proyecto.' USING ERRCODE = '22023';
  END IF;

  -- Contenido bloqueado una vez aprobado o exportado
  IF OLD.status IN ('APPROVED', 'EXPORTED') AND (
       NEW.title IS DISTINCT FROM OLD.title
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.target_duration_sec IS DISTINCT FROM OLD.target_duration_sec
    OR NEW.due_date IS DISTINCT FROM OLD.due_date
    OR NEW.creative_brief IS DISTINCT FROM OLD.creative_brief
    OR NEW.format IS DISTINCT FROM OLD.format
  ) THEN
    RAISE EXCEPTION 'El episodio está % y ya no se puede editar.', OLD.status
      USING ERRCODE = '22023';
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  -- Roles: aprobar, exportar o reabrir un episodio aprobado es de aprobadores;
  -- el resto de los cambios de etapa es de quienes gestionan episodios.
  IF auth.uid() IS NOT NULL THEN
    v_workspace_id := public.project_workspace_id(NEW.project_id);
    IF NEW.status IN ('APPROVED', 'EXPORTED') OR OLD.status = 'APPROVED' THEN
      IF NOT public.has_workspace_role(v_workspace_id, ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]) THEN
        RAISE EXCEPTION 'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar, exportar o reabrir episodios.'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NOT public.has_workspace_role(
      v_workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'WRITER']::public.workspace_role[]
    ) THEN
      RAISE EXCEPTION 'Tu rol no puede cambiar la etapa del episodio.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NOT public.episode_status_transition_allowed(OLD.status, NEW.status) THEN
    RAISE EXCEPTION 'Transición de episodio no permitida: % → % (se avanza una etapa a la vez y solo se retrocede hasta IN_REVIEW).',
      OLD.status, NEW.status
      USING ERRCODE = '22023';
  END IF;

  IF NEW.status = 'IN_PRODUCTION' AND OLD.status = 'IN_PREP'
     AND NOT public.is_scene_plan_approved(NEW.id) THEN
    RAISE EXCEPTION 'Para pasar a IN_PRODUCTION, un aprobador debe aprobar el plan de escenas.'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.status = 'APPROVED' THEN
    v_gates := public.check_episode_quality_gates(NEW.id);
    IF NOT COALESCE((v_gates ->> 'can_approve')::BOOLEAN, FALSE) THEN
      IF NOT (v_gates ->> 'has_approved_script')::BOOLEAN THEN
        v_missing := v_missing || 'guion aprobado'::TEXT;
      END IF;
      IF (v_gates ->> 'total_scenes')::INTEGER = 0 THEN
        v_missing := v_missing || 'al menos una escena'::TEXT;
      ELSIF NOT (v_gates ->> 'all_scenes_approved')::BOOLEAN THEN
        v_missing := v_missing || format('%s escena(s) sin aprobar',
          (v_gates ->> 'total_scenes')::INTEGER - (v_gates ->> 'approved_scenes')::INTEGER);
      END IF;
      IF NOT (v_gates ->> 'all_linked_assets_approved')::BOOLEAN THEN
        v_missing := v_missing || format('%s activo(s) vinculados sin aprobar', v_gates ->> 'unapproved_linked_assets');
      END IF;
      IF NOT (v_gates ->> 'zero_critical_defects')::BOOLEAN THEN
        v_missing := v_missing || format('%s defecto(s) CRITICAL abiertos', v_gates ->> 'open_critical_defects');
      END IF;
      RAISE EXCEPTION 'Puerta de calidad bloqueada (FR-022): falta %.', array_to_string(v_missing, ', ')
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF NEW.status = 'EXPORTED' AND NOT EXISTS (
    SELECT 1 FROM public.exports x WHERE x.episode_id = NEW.id AND x.status = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'Un episodio solo pasa a EXPORTED cuando tiene una exportación aprobada.'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_episode_quality_gates ON public.episodes;
DROP FUNCTION IF EXISTS public.enforce_episode_quality_gates();

DROP TRIGGER IF EXISTS trg_enforce_episode_lifecycle ON public.episodes;
CREATE TRIGGER trg_enforce_episode_lifecycle
  BEFORE INSERT OR UPDATE ON public.episodes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_episode_lifecycle();
