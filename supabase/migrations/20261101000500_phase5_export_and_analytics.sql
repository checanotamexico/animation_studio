-- =============================================================================
-- AI Animation Studio — Fase 5: Ensamble, Exportación del Master y Analítica
-- Archivo: supabase/migrations/20261101000500_phase5_export_and_analytics.sql
-- Compatible con Supabase SQL Editor y Supabase CLI (`supabase db push`)
-- =============================================================================

-- =============================================================================
-- 1. TIPO ENUM PARA EXPORTACIONES (FR-023, AC-09)
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'export_status'
  ) THEN
    CREATE TYPE public.export_status AS ENUM (
      'PENDING',
      'PROCESSING',
      'VALIDATING',
      'APPROVED',
      'FAILED'
    );
  END IF;
END
$$;

-- =============================================================================
-- 2. TABLA `exports` (MASTERS Y PAQUETES DE PRODUCCIÓN - FR-023, AC-09)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  episode_id UUID NOT NULL REFERENCES public.episodes(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number > 0),
  preset TEXT NOT NULL CHECK (char_length(trim(preset)) > 0),
  format TEXT NOT NULL CHECK (char_length(trim(format)) > 0),
  resolution TEXT NOT NULL CHECK (char_length(trim(resolution)) > 0),
  destination TEXT NOT NULL DEFAULT 'INTERNAL_MASTER',
  status public.export_status NOT NULL DEFAULT 'PENDING',
  master_uri TEXT,
  bundle_uri TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_exports_episode_version UNIQUE (episode_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_exports_workspace_created
  ON public.exports(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_exports_project_id
  ON public.exports(project_id);

CREATE INDEX IF NOT EXISTS idx_exports_episode_version
  ON public.exports(episode_id, version_number DESC);

DROP TRIGGER IF EXISTS set_updated_at_exports ON public.exports;
CREATE TRIGGER set_updated_at_exports
  BEFORE UPDATE ON public.exports
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- =============================================================================
-- 3. VALIDACIÓN SQL DE PUERTA DE EXPORTACIÓN (FR-022, AC-08)
-- =============================================================================
-- Impide crear un registro en `exports` si el episodio asociado NO está en
-- estado APPROVED o EXPORTED, o si no pertenece al proyecto/workspace indicado.

CREATE OR REPLACE FUNCTION public.validate_export_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ep_status public.episode_status;
  v_ep_project_id UUID;
  v_proj_workspace_id UUID;
BEGIN
  SELECT e.status, e.project_id, p.workspace_id
  INTO v_ep_status, v_ep_project_id, v_proj_workspace_id
  FROM public.episodes e
  JOIN public.projects p ON p.id = e.project_id
  WHERE e.id = NEW.episode_id;

  IF v_ep_status IS NULL THEN
    RAISE EXCEPTION 'Episodio no encontrado para exportación.'
      USING ERRCODE = '22023';
  END IF;

  IF v_ep_project_id <> NEW.project_id OR v_proj_workspace_id <> NEW.workspace_id THEN
    RAISE EXCEPTION 'Inconsistencia multi-tenant: el episodio no pertenece al proyecto/workspace indicado.'
      USING ERRCODE = '22023';
  END IF;

  IF v_ep_status NOT IN ('APPROVED', 'EXPORTED') THEN
    RAISE EXCEPTION
      'Puerta de calidad bloqueada (FR-022): solo se pueden exportar episodios en estado APPROVED o EXPORTED (estado actual: %).',
      v_ep_status
      USING ERRCODE = '22023';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    IF NOT public.has_workspace_role(
      NEW.workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'EDITOR']::public.workspace_role[]
    ) THEN
      RAISE EXCEPTION
        'Solo EDITOR, CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden generar exportaciones.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'APPROVED' AND NOT public.has_workspace_role(
      NEW.workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
    ) THEN
      RAISE EXCEPTION
        'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar un master de exportación.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_export_insert ON public.exports;
CREATE TRIGGER trg_validate_export_insert
  BEFORE INSERT ON public.exports
  FOR EACH ROW EXECUTE FUNCTION public.validate_export_insert();

-- =============================================================================
-- 4. RLS Y PRIVILEGIOS PARA `public.exports`
-- =============================================================================

ALTER TABLE public.exports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS exports_select_member ON public.exports;
CREATE POLICY exports_select_member ON public.exports
  FOR SELECT TO authenticated
  USING (public.is_active_workspace_member(workspace_id));

DROP POLICY IF EXISTS exports_insert_editor ON public.exports;
CREATE POLICY exports_insert_editor ON public.exports
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_workspace_role(
      workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'EDITOR']::public.workspace_role[]
    )
  );

DROP POLICY IF EXISTS exports_update_editor ON public.exports;
CREATE POLICY exports_update_editor ON public.exports
  FOR UPDATE TO authenticated
  USING (
    public.has_workspace_role(
      workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'EDITOR']::public.workspace_role[]
    )
  )
  WITH CHECK (
    public.has_workspace_role(
      workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'EDITOR']::public.workspace_role[]
    )
  );

DROP POLICY IF EXISTS exports_delete_admin ON public.exports;
CREATE POLICY exports_delete_admin ON public.exports
  FOR DELETE TO authenticated
  USING (
    public.has_workspace_role(
      workspace_id,
      ARRAY['PRODUCER_ADMIN']::public.workspace_role[]
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.exports TO authenticated;

-- =============================================================================
-- 5. ACTUALIZAR TIPOS MIME EN BUCKET PRIVADO `studio-assets`
--    (Incluye `application/json` para paquetes de producción / manifiestos)
-- =============================================================================

UPDATE storage.buckets
SET allowed_mime_types = ARRAY[
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'video/mp4',
  'video/webm',
  'text/plain',
  'application/json'
]
WHERE id = 'studio-assets';
