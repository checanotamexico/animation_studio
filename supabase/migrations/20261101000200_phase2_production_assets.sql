-- =============================================================================
-- AI Animation Studio — Fase 2: Producción, Guiones y Biblioteca de Activos
-- Archivo: supabase/migrations/20261101000200_phase2_production_assets.sql
-- Compatible con Supabase SQL Editor y Supabase CLI (`supabase db push`)
-- =============================================================================

-- =============================================================================
-- 1. TIPO ENUM PARA GUIONES (FR-007)
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'script_status'
  ) THEN
    CREATE TYPE public.script_status AS ENUM (
      'DRAFT',
      'IN_REVIEW',
      'APPROVED',
      'OBSOLETE'
    );
  END IF;
END
$$;

-- =============================================================================
-- 2. AJUSTES EN TABLAS EXISTENTES (episodes & assets)
-- =============================================================================

-- Brief creativo estructurado en episodios (FR-004, FR-006):
-- objetivo, audiencia, tono, restricciones
ALTER TABLE public.episodes
  ADD COLUMN IF NOT EXISTS creative_brief JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Nombre legible y agrupación lógica de versiones en assets (FR-010, FR-011)
ALTER TABLE public.assets
  ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT 'Activo sin título';

ALTER TABLE public.assets
  ADD COLUMN IF NOT EXISTS asset_group_id UUID NOT NULL DEFAULT gen_random_uuid();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_assets_group_version'
  ) THEN
    ALTER TABLE public.assets
      ADD CONSTRAINT uq_assets_group_version UNIQUE (asset_group_id, version_number);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_assets_group_version
  ON public.assets(asset_group_id, version_number DESC);

-- =============================================================================
-- 3. TABLA `scripts` (GUIONES VERSIONADOS - FR-007)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.scripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES public.episodes(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number > 0),
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  content TEXT NOT NULL DEFAULT '',
  status public.script_status NOT NULL DEFAULT 'DRAFT',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_scripts_episode_version UNIQUE (episode_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_scripts_episode_version
  ON public.scripts(episode_id, version_number DESC);

CREATE INDEX IF NOT EXISTS idx_scripts_status
  ON public.scripts(status);

DROP TRIGGER IF EXISTS set_updated_at_scripts ON public.scripts;
CREATE TRIGGER set_updated_at_scripts
  BEFORE UPDATE ON public.scripts
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- =============================================================================
-- 4. PROTECCIÓN DE VERSIONES APROBADAS (FR-011) — TRIGGERS DE INMUTABILIDAD
-- =============================================================================

-- 4.1 Trigger en `public.assets`
-- Impide modificar uri, version_number, license_info (o atributos núcleo) ni
-- eliminar un activo cuyo status sea APPROVED. Para actualizarlo se debe crear
-- una nueva versión (version_number + 1) en estado DRAFT.
CREATE OR REPLACE FUNCTION public.protect_approved_asset()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_workspace_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'APPROVED' THEN
      RAISE EXCEPTION
        'Versión aprobada bloqueada (FR-011): no se puede eliminar el activo v% en estado APPROVED.',
        OLD.version_number
        USING ERRCODE = '22023';
    END IF;
    RETURN OLD;
  END IF;

  -- Mantener coherencia del flag booleano is_approved con status
  NEW.is_approved := (NEW.status = 'APPROVED');

  -- Validar rol de aprobación cuando un usuario autenticado intenta aprobar
  IF NEW.status = 'APPROVED' AND OLD.status IS DISTINCT FROM 'APPROVED' THEN
    IF auth.uid() IS NOT NULL THEN
      v_workspace_id := public.project_workspace_id(NEW.project_id);
      IF NOT public.has_workspace_role(
        v_workspace_id,
        ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
      ) THEN
        RAISE EXCEPTION
          'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar activos.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  -- Si la versión ya estaba APPROVED, bloquear modificaciones de campos inmutables
  IF OLD.status = 'APPROVED' THEN
    IF NEW.uri IS DISTINCT FROM OLD.uri
      OR NEW.version_number IS DISTINCT FROM OLD.version_number
      OR NEW.license_info IS DISTINCT FROM OLD.license_info
      OR NEW.type IS DISTINCT FROM OLD.type
      OR NEW.format IS DISTINCT FROM OLD.format
      OR NEW.name IS DISTINCT FROM OLD.name
      OR NEW.project_id IS DISTINCT FROM OLD.project_id
      OR NEW.character_id IS DISTINCT FROM OLD.character_id
      OR NEW.asset_group_id IS DISTINCT FROM OLD.asset_group_id
    THEN
      RAISE EXCEPTION
        'Versión aprobada bloqueada (FR-011): no se puede modificar uri, version_number ni license_info de un activo APPROVED. Crea una nueva versión (v%) en estado DRAFT.',
        OLD.version_number + 1
        USING ERRCODE = '22023';
    END IF;

    -- Solo se permite mantener APPROVED o marcarlo como OBSOLETE (nunca volver a DRAFT/IN_REVIEW)
    IF NEW.status NOT IN ('APPROVED', 'OBSOLETE') THEN
      RAISE EXCEPTION
        'Versión aprobada bloqueada (FR-011): un activo APPROVED no puede revertirse a %. Crea una nueva versión (v%) en estado DRAFT.',
        NEW.status,
        OLD.version_number + 1
        USING ERRCODE = '22023';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_approved_asset ON public.assets;
CREATE TRIGGER trg_protect_approved_asset
  BEFORE UPDATE OR DELETE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.protect_approved_asset();

-- Garantizar que un INSERT en assets no pueda nacer directamente como APPROVED
-- sin rol autorizado y mantenga sincronizado is_approved.
CREATE OR REPLACE FUNCTION public.validate_asset_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_workspace_id UUID;
BEGIN
  NEW.is_approved := (NEW.status = 'APPROVED');

  IF NEW.status = 'APPROVED' AND auth.uid() IS NOT NULL THEN
    v_workspace_id := public.project_workspace_id(NEW.project_id);
    IF NOT public.has_workspace_role(
      v_workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
    ) THEN
      RAISE EXCEPTION
        'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden crear un activo en estado APPROVED.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_asset_insert ON public.assets;
CREATE TRIGGER trg_validate_asset_insert
  BEFORE INSERT ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.validate_asset_insert();

-- 4.2 Trigger en `public.scripts`
-- Impide modificar title, content, version_number o episode_id ni eliminar un
-- guion cuyo status sea APPROVED. Para actualizarlo, se debe guardar una nueva
-- versión (version_number + 1) en estado DRAFT.
CREATE OR REPLACE FUNCTION public.protect_approved_script()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_workspace_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'APPROVED' THEN
      RAISE EXCEPTION
        'Guion aprobado bloqueado (FR-011): no se puede eliminar la versión v% en estado APPROVED.',
        OLD.version_number
        USING ERRCODE = '22023';
    END IF;
    RETURN OLD;
  END IF;

  -- Validar rol de aprobación cuando un usuario autenticado intenta aprobar
  IF NEW.status = 'APPROVED' AND OLD.status IS DISTINCT FROM 'APPROVED' THEN
    IF auth.uid() IS NOT NULL THEN
      v_workspace_id := public.episode_workspace_id(NEW.episode_id);
      IF NOT public.has_workspace_role(
        v_workspace_id,
        ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
      ) THEN
        RAISE EXCEPTION
          'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar versiones de guion.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF OLD.status = 'APPROVED' THEN
    IF NEW.title IS DISTINCT FROM OLD.title
      OR NEW.content IS DISTINCT FROM OLD.content
      OR NEW.version_number IS DISTINCT FROM OLD.version_number
      OR NEW.episode_id IS DISTINCT FROM OLD.episode_id
    THEN
      RAISE EXCEPTION
        'Guion aprobado bloqueado (FR-011): no se puede modificar el contenido ni la versión de un guion APPROVED. Guarda una nueva versión (v%) en estado DRAFT.',
        OLD.version_number + 1
        USING ERRCODE = '22023';
    END IF;

    IF NEW.status NOT IN ('APPROVED', 'OBSOLETE') THEN
      RAISE EXCEPTION
        'Guion aprobado bloqueado (FR-011): un guion APPROVED no puede revertirse a %. Guarda una nueva versión (v%) en estado DRAFT.',
        NEW.status,
        OLD.version_number + 1
        USING ERRCODE = '22023';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_approved_script ON public.scripts;
CREATE TRIGGER trg_protect_approved_script
  BEFORE UPDATE OR DELETE ON public.scripts
  FOR EACH ROW EXECUTE FUNCTION public.protect_approved_script();

CREATE OR REPLACE FUNCTION public.validate_script_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_workspace_id UUID;
BEGIN
  IF NEW.status = 'APPROVED' AND auth.uid() IS NOT NULL THEN
    v_workspace_id := public.episode_workspace_id(NEW.episode_id);
    IF NOT public.has_workspace_role(
      v_workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
    ) THEN
      RAISE EXCEPTION
        'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden crear un guion en estado APPROVED.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_script_insert ON public.scripts;
CREATE TRIGGER trg_validate_script_insert
  BEFORE INSERT ON public.scripts
  FOR EACH ROW EXECUTE FUNCTION public.validate_script_insert();

-- =============================================================================
-- 5. RLS Y PRIVILEGIOS PARA `public.scripts`
-- =============================================================================

ALTER TABLE public.scripts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS scripts_select_member ON public.scripts;
CREATE POLICY scripts_select_member ON public.scripts
  FOR SELECT TO authenticated
  USING (
    public.is_active_workspace_member(public.episode_workspace_id(episode_id))
  );

DROP POLICY IF EXISTS scripts_insert_member ON public.scripts;
CREATE POLICY scripts_insert_member ON public.scripts
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_workspace_role(
      public.episode_workspace_id(episode_id),
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'WRITER']::public.workspace_role[]
    )
  );

DROP POLICY IF EXISTS scripts_update_member ON public.scripts;
CREATE POLICY scripts_update_member ON public.scripts
  FOR UPDATE TO authenticated
  USING (
    public.has_workspace_role(
      public.episode_workspace_id(episode_id),
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'WRITER']::public.workspace_role[]
    )
  )
  WITH CHECK (
    public.has_workspace_role(
      public.episode_workspace_id(episode_id),
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'WRITER']::public.workspace_role[]
    )
  );

DROP POLICY IF EXISTS scripts_delete_director ON public.scripts;
CREATE POLICY scripts_delete_director ON public.scripts
  FOR DELETE TO authenticated
  USING (
    public.has_workspace_role(
      public.episode_workspace_id(episode_id),
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.scripts TO authenticated;

-- =============================================================================
-- 6. SUPABASE STORAGE: BUCKET PRIVADO `studio-assets` Y POLÍTICAS RLS
-- =============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'studio-assets',
  'studio-assets',
  FALSE,
  52428800,
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp',
    'audio/wav',
    'audio/x-wav',
    'audio/mpeg',
    'audio/mp3'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Convención de ruta en Storage:
-- {workspace_id}/{project_id}/{asset_group_id}/v{version_number}/{timestamp}-{filename}
-- Esta función extrae de forma segura el UUID del workspace desde el primer segmento.
CREATE OR REPLACE FUNCTION public.storage_object_workspace_id(p_object_name TEXT)
RETURNS UUID
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_first_segment TEXT;
BEGIN
  v_first_segment := split_part(COALESCE(p_object_name, ''), '/', 1);
  IF v_first_segment ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN v_first_segment::UUID;
  END IF;
  RETURN NULL;
END;
$$;

GRANT EXECUTE ON FUNCTION public.storage_object_workspace_id(TEXT) TO authenticated;

DROP POLICY IF EXISTS studio_assets_select_member ON storage.objects;
CREATE POLICY studio_assets_select_member ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'studio-assets'
    AND public.is_active_workspace_member(public.storage_object_workspace_id(name))
  );

DROP POLICY IF EXISTS studio_assets_insert_member ON storage.objects;
CREATE POLICY studio_assets_insert_member ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'studio-assets'
    AND public.is_active_workspace_member(public.storage_object_workspace_id(name))
  );

DROP POLICY IF EXISTS studio_assets_update_member ON storage.objects;
CREATE POLICY studio_assets_update_member ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'studio-assets'
    AND public.is_active_workspace_member(public.storage_object_workspace_id(name))
  )
  WITH CHECK (
    bucket_id = 'studio-assets'
    AND public.is_active_workspace_member(public.storage_object_workspace_id(name))
  );

DROP POLICY IF EXISTS studio_assets_delete_admin ON storage.objects;
CREATE POLICY studio_assets_delete_admin ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'studio-assets'
    AND public.has_workspace_role(
      public.storage_object_workspace_id(name),
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
    )
  );
