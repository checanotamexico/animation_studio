-- =============================================================================
-- AI Animation Studio — Fase 3: Motor Asíncrono, Cola de Trabajos y Adaptadores IA
-- Archivo: supabase/migrations/20261101000300_phase3_ai_orchestration.sql
-- Compatible con Supabase SQL Editor y Supabase CLI (`supabase db push`)
-- =============================================================================

-- =============================================================================
-- 1. TIPO ENUM PARA TIPO DE TAREA DE GENERACIÓN (FR-014, FR-016)
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'generation_task_type'
  ) THEN
    CREATE TYPE public.generation_task_type AS ENUM (
      'TEXT_SCRIPT',
      'IMAGE_CONCEPT',
      'VIDEO_CLIP',
      'VOICE_AUDIO'
    );
  END IF;
END
$$;

-- =============================================================================
-- 2. TABLA `prompt_templates` (PLANTILLAS DE PROMPTS - FR-014)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.prompt_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  task_type public.generation_task_type NOT NULL,
  template_body TEXT NOT NULL CHECK (char_length(trim(template_body)) > 0),
  default_provider TEXT NOT NULL DEFAULT 'mock-studio',
  default_model TEXT NOT NULL DEFAULT 'mock-studio-v1',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prompt_templates_workspace_type
  ON public.prompt_templates(workspace_id, task_type);

CREATE INDEX IF NOT EXISTS idx_prompt_templates_project_id
  ON public.prompt_templates(project_id);

DROP TRIGGER IF EXISTS set_updated_at_prompt_templates ON public.prompt_templates;
CREATE TRIGGER set_updated_at_prompt_templates
  BEFORE UPDATE ON public.prompt_templates
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.prompt_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS prompt_templates_select_member ON public.prompt_templates;
CREATE POLICY prompt_templates_select_member ON public.prompt_templates
  FOR SELECT TO authenticated
  USING (
    public.is_active_workspace_member(workspace_id)
  );

DROP POLICY IF EXISTS prompt_templates_insert_member ON public.prompt_templates;
CREATE POLICY prompt_templates_insert_member ON public.prompt_templates
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_workspace_role(
      workspace_id,
      ARRAY[
        'PRODUCER_ADMIN',
        'CREATIVE_DIRECTOR',
        'WRITER',
        'CHARACTER_DESIGNER',
        'ANIMATOR_3D',
        'EDITOR'
      ]::public.workspace_role[]
    )
    AND (project_id IS NULL OR public.project_workspace_id(project_id) = workspace_id)
  );

DROP POLICY IF EXISTS prompt_templates_update_member ON public.prompt_templates;
CREATE POLICY prompt_templates_update_member ON public.prompt_templates
  FOR UPDATE TO authenticated
  USING (
    public.has_workspace_role(
      workspace_id,
      ARRAY[
        'PRODUCER_ADMIN',
        'CREATIVE_DIRECTOR',
        'WRITER',
        'CHARACTER_DESIGNER',
        'ANIMATOR_3D',
        'EDITOR'
      ]::public.workspace_role[]
    )
  )
  WITH CHECK (
    public.has_workspace_role(
      workspace_id,
      ARRAY[
        'PRODUCER_ADMIN',
        'CREATIVE_DIRECTOR',
        'WRITER',
        'CHARACTER_DESIGNER',
        'ANIMATOR_3D',
        'EDITOR'
      ]::public.workspace_role[]
    )
    AND (project_id IS NULL OR public.project_workspace_id(project_id) = workspace_id)
  );

DROP POLICY IF EXISTS prompt_templates_delete_member ON public.prompt_templates;
CREATE POLICY prompt_templates_delete_member ON public.prompt_templates
  FOR DELETE TO authenticated
  USING (
    public.has_workspace_role(
      workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
    )
    OR (
      public.is_active_workspace_member(workspace_id)
      AND created_by = auth.uid()
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prompt_templates TO authenticated;

-- =============================================================================
-- 3. EXTENSIÓN DE `generation_tasks` (FR-016, FR-017, FR-018, FR-019)
-- =============================================================================

ALTER TABLE public.generation_tasks
  ADD COLUMN IF NOT EXISTS task_type public.generation_task_type NOT NULL DEFAULT 'IMAGE_CONCEPT';

ALTER TABLE public.generation_tasks
  ADD COLUMN IF NOT EXISTS attempt_number INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_generation_tasks_attempt_positive'
  ) THEN
    ALTER TABLE public.generation_tasks
      ADD CONSTRAINT chk_generation_tasks_attempt_positive CHECK (attempt_number > 0);
  END IF;
END
$$;

ALTER TABLE public.generation_tasks
  ADD COLUMN IF NOT EXISTS parent_task_id UUID REFERENCES public.generation_tasks(id) ON DELETE SET NULL;

ALTER TABLE public.generation_tasks
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;

ALTER TABLE public.generation_tasks
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

ALTER TABLE public.generation_tasks
  ADD COLUMN IF NOT EXISTS provider_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.generation_tasks
  ADD COLUMN IF NOT EXISTS output_asset_id UUID REFERENCES public.assets(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_generation_tasks_parent_task_id
  ON public.generation_tasks(parent_task_id);

CREATE INDEX IF NOT EXISTS idx_generation_tasks_workspace_created
  ON public.generation_tasks(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_generation_tasks_output_asset_id
  ON public.generation_tasks(output_asset_id);

-- =============================================================================
-- 4. ACTUALIZAR TIPOS MIME PERMITIDOS EN BUCKET PRIVADO `studio-assets`
--    (Incluye salidas generadas por adaptadores IA: PNG/JPEG/WEBP/SVG/WAV/MP3/MP4/WEBM/TXT)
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
  'text/plain'
]
WHERE id = 'studio-assets';
