-- =============================================================================
-- AI Animation Studio — Fase 4: Revisión Humana, Aprobaciones y Puertas de Calidad
-- Archivo: supabase/migrations/20261101000400_phase4_review_quality_gates.sql
-- Compatible con Supabase SQL Editor y Supabase CLI (`supabase db push`)
-- =============================================================================

-- =============================================================================
-- 1. ENUMS PARA REVISIONES Y SEVERIDAD QA (FR-020, FR-021, FR-022)
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'review_severity'
  ) THEN
    CREATE TYPE public.review_severity AS ENUM (
      'INFO',
      'MINOR',
      'CRITICAL'
    );
  END IF;
END
$$;

-- Permitir registrar comentarios/observaciones QA sin alterar estado y revisiones a nivel EPISODE
ALTER TYPE public.review_decision ADD VALUE IF NOT EXISTS 'COMMENTED';
ALTER TYPE public.review_target_type ADD VALUE IF NOT EXISTS 'EPISODE';

-- =============================================================================
-- 2. EXTENSIÓN DE LA TABLA `reviews` (FR-020, FR-021, AC-06)
-- =============================================================================

ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS generation_task_id UUID REFERENCES public.generation_tasks(id) ON DELETE SET NULL;

ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS severity public.review_severity NOT NULL DEFAULT 'INFO';

ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS is_resolved BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_reviews_generation_task_id
  ON public.reviews(generation_task_id);

CREATE INDEX IF NOT EXISTS idx_reviews_critical_open
  ON public.reviews(workspace_id, target_type, target_id)
  WHERE severity = 'CRITICAL' AND is_resolved = FALSE;

-- =============================================================================
-- 3. FUNCIÓN DE EVALUACIÓN DE PUERTAS DE CALIDAD POR EPISODIO (FR-022, AC-08)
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
    SELECT 1
    FROM public.scripts sc
    WHERE sc.episode_id = p_episode_id
      AND sc.status = 'APPROVED'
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
        AND r.target_id IN (
          SELECT s.id FROM public.scenes s WHERE s.episode_id = p_episode_id
        )
      )
    );

  RETURN jsonb_build_object(
    'episode_id', p_episode_id,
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

GRANT EXECUTE ON FUNCTION public.check_episode_quality_gates(UUID) TO authenticated;

-- =============================================================================
-- 4. TRIGGER ESTRICTO DE PUERTAS DE CALIDAD EN `public.episodes` (FR-022, AC-08)
-- =============================================================================
-- Impide actualizar un episodio a APPROVED o EXPORTED si:
--   1. El episodio no tiene al menos 1 escena.
--   2. Existe alguna escena en estado distinto de APPROVED.
--   3. Existe algún registro en `reviews` asociado al episodio o sus escenas
--      con severity = 'CRITICAL' y is_resolved = FALSE.

CREATE OR REPLACE FUNCTION public.enforce_episode_quality_gates()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_workspace_id UUID;
  v_total_scenes INTEGER := 0;
  v_unapproved_scenes INTEGER := 0;
  v_open_critical INTEGER := 0;
BEGIN
  IF NEW.status IN ('APPROVED', 'EXPORTED')
     AND OLD.status IS DISTINCT FROM NEW.status THEN

    -- Validar rol de aprobación cuando un usuario autenticado ejecuta la transición
    IF auth.uid() IS NOT NULL THEN
      v_workspace_id := public.project_workspace_id(NEW.project_id);
      IF NOT public.has_workspace_role(
        v_workspace_id,
        ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
      ) THEN
        RAISE EXCEPTION
          'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar o exportar episodios.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    -- Regla 1 y 2: al menos 1 escena y todas en estado APPROVED
    SELECT
      COUNT(*)::INTEGER,
      COUNT(*) FILTER (WHERE s.status <> 'APPROVED')::INTEGER
    INTO v_total_scenes, v_unapproved_scenes
    FROM public.scenes s
    WHERE s.episode_id = NEW.id;

    IF v_total_scenes = 0 THEN
      RAISE EXCEPTION
        'Puerta de calidad bloqueada (FR-022): el episodio debe tener al menos 1 escena antes de pasar a %.',
        NEW.status
        USING ERRCODE = '22023';
    END IF;

    IF v_unapproved_scenes > 0 THEN
      RAISE EXCEPTION
        'Puerta de calidad bloqueada (FR-022): existen % escena(s) sin aprobar (APPROVED) en este episodio.',
        v_unapproved_scenes
        USING ERRCODE = '22023';
    END IF;

    -- Regla 3: cero defectos CRITICAL sin resolver en el episodio o sus escenas
    SELECT COUNT(*)::INTEGER
    INTO v_open_critical
    FROM public.reviews r
    WHERE r.severity = 'CRITICAL'
      AND r.is_resolved = FALSE
      AND (
        (r.target_type = 'EPISODE' AND r.target_id = NEW.id)
        OR (
          r.target_type = 'SCENE'
          AND r.target_id IN (
            SELECT s.id FROM public.scenes s WHERE s.episode_id = NEW.id
          )
        )
      );

    IF v_open_critical > 0 THEN
      RAISE EXCEPTION
        'Puerta de calidad bloqueada (FR-022): existen % defecto(s) CRITICAL sin resolver en el episodio o sus escenas.',
        v_open_critical
        USING ERRCODE = '22023';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_episode_quality_gates ON public.episodes;
CREATE TRIGGER trg_enforce_episode_quality_gates
  BEFORE UPDATE ON public.episodes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_episode_quality_gates();
