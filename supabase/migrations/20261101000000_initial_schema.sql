-- =============================================================================
-- AI Animation Studio — Fase 1: Migración Inicial
-- Archivo: supabase/migrations/20261101000000_initial_schema.sql
-- Compatible con Supabase SQL Editor y Supabase CLI (`supabase db push`)
-- =============================================================================

-- Extensión para generación de UUIDs
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =============================================================================
-- 1. TIPOS ENUM
-- =============================================================================

CREATE TYPE public.workspace_role AS ENUM (
  'PRODUCER_ADMIN',
  'CREATIVE_DIRECTOR',
  'WRITER',
  'CHARACTER_DESIGNER',
  'ANIMATOR_3D',
  'EDITOR',
  'QA_REVIEWER'
);

CREATE TYPE public.member_status AS ENUM (
  'ACTIVE',
  'INVITED',
  'SUSPENDED'
);

CREATE TYPE public.project_status AS ENUM (
  'DRAFT',
  'ACTIVE',
  'PAUSED',
  'ARCHIVED'
);

CREATE TYPE public.episode_status AS ENUM (
  'DRAFT',
  'IN_PREP',
  'IN_PRODUCTION',
  'IN_REVIEW',
  'APPROVED',
  'EXPORTED'
);

CREATE TYPE public.scene_status AS ENUM (
  'DRAFT',
  'READY_TO_GENERATE',
  'GENERATING',
  'IN_REVIEW',
  'CHANGES_REQUESTED',
  'APPROVED'
);

CREATE TYPE public.asset_type AS ENUM (
  'CHARACTER',
  'SET',
  'PROP',
  'AUDIO',
  'RENDER'
);

CREATE TYPE public.asset_status AS ENUM (
  'DRAFT',
  'IN_REVIEW',
  'APPROVED',
  'OBSOLETE'
);

CREATE TYPE public.generation_task_status AS ENUM (
  'QUEUED',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'CANCELLED'
);

CREATE TYPE public.review_target_type AS ENUM (
  'SCRIPT',
  'ASSET',
  'SCENE',
  'EXPORT'
);

CREATE TYPE public.review_decision AS ENUM (
  'APPROVED',
  'CHANGES_REQUESTED',
  'REJECTED'
);

-- =============================================================================
-- 2. FUNCIÓN GENÉRICA DE AUDITORÍA (updated_at)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- =============================================================================
-- 3. TABLAS DEL DOMINIO
-- =============================================================================

-- 3.1 workspaces
CREATE TABLE public.workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  plan TEXT NOT NULL DEFAULT 'free',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_workspaces_created_by ON public.workspaces(created_by);

-- 3.2 workspace_members
CREATE TABLE public.workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.workspace_role NOT NULL,
  status public.member_status NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT uq_workspace_members_workspace_user UNIQUE (workspace_id, user_id)
);

CREATE INDEX idx_workspace_members_user_id ON public.workspace_members(user_id);
CREATE INDEX idx_workspace_members_workspace_status ON public.workspace_members(workspace_id, status);

-- 3.3 projects
CREATE TABLE public.projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  format TEXT NOT NULL CHECK (char_length(trim(format)) > 0),
  style TEXT NOT NULL CHECK (char_length(trim(style)) > 0),
  creative_bible JSONB NOT NULL DEFAULT '{}'::jsonb,
  status public.project_status NOT NULL DEFAULT 'DRAFT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_projects_workspace_id ON public.projects(workspace_id);
CREATE INDEX idx_projects_workspace_status ON public.projects(workspace_id, status);

-- 3.4 episodes
CREATE TABLE public.episodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number > 0),
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  target_duration_sec INTEGER CHECK (target_duration_sec IS NULL OR target_duration_sec > 0),
  due_date TIMESTAMPTZ,
  status public.episode_status NOT NULL DEFAULT 'DRAFT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT uq_episodes_project_number UNIQUE (project_id, number)
);

CREATE INDEX idx_episodes_project_id ON public.episodes(project_id);
CREATE INDEX idx_episodes_status ON public.episodes(status);

-- 3.5 scenes
CREATE TABLE public.scenes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES public.episodes(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL CHECK (order_index >= 0),
  duration_sec INTEGER CHECK (duration_sec IS NULL OR duration_sec > 0),
  description TEXT,
  action TEXT,
  dialogue TEXT,
  status public.scene_status NOT NULL DEFAULT 'DRAFT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_scenes_episode_order ON public.scenes(episode_id, order_index);
CREATE INDEX idx_scenes_status ON public.scenes(status);

-- 3.6 shots
CREATE TABLE public.shots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scene_id UUID NOT NULL REFERENCES public.scenes(id) ON DELETE CASCADE,
  shot_type TEXT NOT NULL,
  camera_lens TEXT,
  duration_sec INTEGER CHECK (duration_sec IS NULL OR duration_sec > 0),
  framing TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_shots_scene_id ON public.shots(scene_id);

-- 3.7 characters
CREATE TABLE public.characters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  locked_traits JSONB NOT NULL DEFAULT '{}'::jsonb,
  voice_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_characters_project_id ON public.characters(project_id);

-- 3.8 assets
CREATE TABLE public.assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  character_id UUID REFERENCES public.characters(id) ON DELETE SET NULL,
  type public.asset_type NOT NULL,
  uri TEXT NOT NULL,
  format TEXT,
  license_info JSONB NOT NULL DEFAULT '{}'::jsonb,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number > 0),
  is_approved BOOLEAN NOT NULL DEFAULT FALSE,
  status public.asset_status NOT NULL DEFAULT 'DRAFT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_assets_project_id ON public.assets(project_id);
CREATE INDEX idx_assets_character_id ON public.assets(character_id);
CREATE INDEX idx_assets_project_type_status ON public.assets(project_id, type, status);

-- 3.9 scene_asset_links
CREATE TABLE public.scene_asset_links (
  scene_id UUID NOT NULL REFERENCES public.scenes(id) ON DELETE CASCADE,
  asset_id UUID NOT NULL REFERENCES public.assets(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (scene_id, asset_id)
);

CREATE INDEX idx_scene_asset_links_asset_id ON public.scene_asset_links(asset_id);

-- 3.10 generation_tasks
CREATE TABLE public.generation_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  scene_id UUID REFERENCES public.scenes(id) ON DELETE SET NULL,
  asset_id UUID REFERENCES public.assets(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt TEXT NOT NULL,
  parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
  status public.generation_task_status NOT NULL DEFAULT 'QUEUED',
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
  result_uri TEXT,
  error_message TEXT,
  cost_amount NUMERIC(12, 6),
  cost_currency TEXT NOT NULL DEFAULT 'USD',
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_generation_tasks_workspace_status ON public.generation_tasks(workspace_id, status);
CREATE INDEX idx_generation_tasks_scene_id ON public.generation_tasks(scene_id);
CREATE INDEX idx_generation_tasks_asset_id ON public.generation_tasks(asset_id);
CREATE INDEX idx_generation_tasks_created_by ON public.generation_tasks(created_by);

-- 3.11 reviews
CREATE TABLE public.reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  target_type public.review_target_type NOT NULL,
  target_id UUID NOT NULL,
  reviewer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  decision public.review_decision NOT NULL,
  comments TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_reviews_workspace_id ON public.reviews(workspace_id);
CREATE INDEX idx_reviews_target ON public.reviews(target_type, target_id);
CREATE INDEX idx_reviews_reviewer_id ON public.reviews(reviewer_id);

-- 3.12 audit_logs
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_audit_logs_workspace_created ON public.audit_logs(workspace_id, created_at DESC);
CREATE INDEX idx_audit_logs_entity ON public.audit_logs(entity_type, entity_id);
CREATE INDEX idx_audit_logs_user_id ON public.audit_logs(user_id);

-- =============================================================================
-- 4. TRIGGERS DE updated_at
-- =============================================================================

CREATE TRIGGER set_updated_at_workspaces
  BEFORE UPDATE ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_workspace_members
  BEFORE UPDATE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_projects
  BEFORE UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_episodes
  BEFORE UPDATE ON public.episodes
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_scenes
  BEFORE UPDATE ON public.scenes
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_shots
  BEFORE UPDATE ON public.shots
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_characters
  BEFORE UPDATE ON public.characters
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_assets
  BEFORE UPDATE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_scene_asset_links
  BEFORE UPDATE ON public.scene_asset_links
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_generation_tasks
  BEFORE UPDATE ON public.generation_tasks
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_reviews
  BEFORE UPDATE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER set_updated_at_audit_logs
  BEFORE UPDATE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- =============================================================================
-- 5. FUNCIONES HELPER DE SEGURIDAD (RLS & ONBOARDING ATÓMICO)
-- =============================================================================

-- Verifica si el usuario autenticado es miembro ACTIVE del workspace
CREATE OR REPLACE FUNCTION public.is_active_workspace_member(p_workspace_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    WHERE wm.workspace_id = p_workspace_id
      AND wm.user_id = auth.uid()
      AND wm.status = 'ACTIVE'
  );
$$;

-- Verifica si el usuario autenticado es miembro ACTIVE con alguno de los roles permitidos
CREATE OR REPLACE FUNCTION public.has_workspace_role(
  p_workspace_id UUID,
  p_roles public.workspace_role[]
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    WHERE wm.workspace_id = p_workspace_id
      AND wm.user_id = auth.uid()
      AND wm.status = 'ACTIVE'
      AND wm.role = ANY(p_roles)
  );
$$;

-- Helpers para resolver workspace_id desde tablas hijas sin recursión de RLS
CREATE OR REPLACE FUNCTION public.project_workspace_id(p_project_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.workspace_id FROM public.projects p WHERE p.id = p_project_id;
$$;

CREATE OR REPLACE FUNCTION public.episode_workspace_id(p_episode_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.workspace_id
  FROM public.episodes e
  JOIN public.projects p ON p.id = e.project_id
  WHERE e.id = p_episode_id;
$$;

CREATE OR REPLACE FUNCTION public.scene_workspace_id(p_scene_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.workspace_id
  FROM public.scenes s
  JOIN public.episodes e ON e.id = s.episode_id
  JOIN public.projects p ON p.id = e.project_id
  WHERE s.id = p_scene_id;
$$;

CREATE OR REPLACE FUNCTION public.asset_workspace_id(p_asset_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.workspace_id
  FROM public.assets a
  JOIN public.projects p ON p.id = a.project_id
  WHERE a.id = p_asset_id;
$$;

-- Onboarding atómico: crea un workspace y asigna al creador como PRODUCER_ADMIN
-- Evita el problema de RLS al crear el primer workspace sin relajar workspace_members.
CREATE OR REPLACE FUNCTION public.create_workspace_with_admin(
  p_name TEXT,
  p_plan TEXT DEFAULT 'free',
  p_settings JSONB DEFAULT '{}'::jsonb
)
RETURNS public.workspaces
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_workspace public.workspaces;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_name IS NULL OR char_length(trim(p_name)) = 0 THEN
    RAISE EXCEPTION 'Workspace name is required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.workspaces (name, plan, settings, created_by)
  VALUES (trim(p_name), COALESCE(NULLIF(trim(p_plan), ''), 'free'), COALESCE(p_settings, '{}'::jsonb), v_user_id)
  RETURNING * INTO v_workspace;

  INSERT INTO public.workspace_members (workspace_id, user_id, role, status, created_by)
  VALUES (v_workspace.id, v_user_id, 'PRODUCER_ADMIN', 'ACTIVE', v_user_id);

  RETURN v_workspace;
END;
$$;

REVOKE ALL ON FUNCTION public.create_workspace_with_admin(TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_workspace_with_admin(TEXT, TEXT, JSONB) TO authenticated;

-- =============================================================================
-- 6. ROW LEVEL SECURITY (RLS) EN TODAS LAS TABLAS
-- =============================================================================

ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scenes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.characters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scene_asset_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.generation_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 6.1 workspaces
CREATE POLICY workspaces_select_member ON public.workspaces
  FOR SELECT TO authenticated
  USING (public.is_active_workspace_member(id));

CREATE POLICY workspaces_update_admin ON public.workspaces
  FOR UPDATE TO authenticated
  USING (public.has_workspace_role(id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]))
  WITH CHECK (public.has_workspace_role(id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]));

CREATE POLICY workspaces_delete_admin ON public.workspaces
  FOR DELETE TO authenticated
  USING (public.has_workspace_role(id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]));

-- 6.2 workspace_members
CREATE POLICY workspace_members_select_member ON public.workspace_members
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_active_workspace_member(workspace_id)
  );

CREATE POLICY workspace_members_insert_admin ON public.workspace_members
  FOR INSERT TO authenticated
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]));

CREATE POLICY workspace_members_update_admin ON public.workspace_members
  FOR UPDATE TO authenticated
  USING (public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]));

CREATE POLICY workspace_members_delete_admin ON public.workspace_members
  FOR DELETE TO authenticated
  USING (public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]));

-- 6.3 projects (lectura para miembros ACTIVE; creación/edición/archivado solo PRODUCER_ADMIN)
CREATE POLICY projects_select_member ON public.projects
  FOR SELECT TO authenticated
  USING (public.is_active_workspace_member(workspace_id));

CREATE POLICY projects_insert_admin ON public.projects
  FOR INSERT TO authenticated
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]));

CREATE POLICY projects_update_admin ON public.projects
  FOR UPDATE TO authenticated
  USING (public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]))
  WITH CHECK (public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]));

CREATE POLICY projects_delete_admin ON public.projects
  FOR DELETE TO authenticated
  USING (public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]));

-- 6.4 episodes
CREATE POLICY episodes_all_member ON public.episodes
  FOR ALL TO authenticated
  USING (public.is_active_workspace_member(public.project_workspace_id(project_id)))
  WITH CHECK (public.is_active_workspace_member(public.project_workspace_id(project_id)));

-- 6.5 scenes
CREATE POLICY scenes_all_member ON public.scenes
  FOR ALL TO authenticated
  USING (public.is_active_workspace_member(public.episode_workspace_id(episode_id)))
  WITH CHECK (public.is_active_workspace_member(public.episode_workspace_id(episode_id)));

-- 6.6 shots
CREATE POLICY shots_all_member ON public.shots
  FOR ALL TO authenticated
  USING (public.is_active_workspace_member(public.scene_workspace_id(scene_id)))
  WITH CHECK (public.is_active_workspace_member(public.scene_workspace_id(scene_id)));

-- 6.7 characters
CREATE POLICY characters_all_member ON public.characters
  FOR ALL TO authenticated
  USING (public.is_active_workspace_member(public.project_workspace_id(project_id)))
  WITH CHECK (public.is_active_workspace_member(public.project_workspace_id(project_id)));

-- 6.8 assets
CREATE POLICY assets_all_member ON public.assets
  FOR ALL TO authenticated
  USING (public.is_active_workspace_member(public.project_workspace_id(project_id)))
  WITH CHECK (public.is_active_workspace_member(public.project_workspace_id(project_id)));

-- 6.9 scene_asset_links (garantiza que escena y activo pertenezcan al mismo workspace)
CREATE POLICY scene_asset_links_all_member ON public.scene_asset_links
  FOR ALL TO authenticated
  USING (
    public.is_active_workspace_member(public.scene_workspace_id(scene_id))
    AND public.scene_workspace_id(scene_id) = public.asset_workspace_id(asset_id)
  )
  WITH CHECK (
    public.is_active_workspace_member(public.scene_workspace_id(scene_id))
    AND public.scene_workspace_id(scene_id) = public.asset_workspace_id(asset_id)
  );

-- 6.10 generation_tasks
CREATE POLICY generation_tasks_all_member ON public.generation_tasks
  FOR ALL TO authenticated
  USING (public.is_active_workspace_member(workspace_id))
  WITH CHECK (
    public.is_active_workspace_member(workspace_id)
    AND (scene_id IS NULL OR public.scene_workspace_id(scene_id) = workspace_id)
    AND (asset_id IS NULL OR public.asset_workspace_id(asset_id) = workspace_id)
  );

-- 6.11 reviews
CREATE POLICY reviews_all_member ON public.reviews
  FOR ALL TO authenticated
  USING (public.is_active_workspace_member(workspace_id))
  WITH CHECK (public.is_active_workspace_member(workspace_id));

-- 6.12 audit_logs (solo lectura e inserción por miembros ACTIVE; inmutable sin UPDATE/DELETE)
CREATE POLICY audit_logs_select_member ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_active_workspace_member(workspace_id));

CREATE POLICY audit_logs_insert_member ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_workspace_member(workspace_id)
    AND (user_id IS NULL OR user_id = auth.uid())
  );

-- =============================================================================
-- 7. PRIVILEGIOS EXPLÍCITOS PARA EL ROL `authenticated` (PostgREST + RLS)
-- =============================================================================

GRANT USAGE ON SCHEMA public TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.workspaces,
  public.workspace_members,
  public.projects,
  public.episodes,
  public.scenes,
  public.shots,
  public.characters,
  public.assets,
  public.scene_asset_links,
  public.generation_tasks,
  public.reviews
TO authenticated;

GRANT SELECT, INSERT ON TABLE public.audit_logs TO authenticated;

GRANT EXECUTE ON FUNCTION public.is_active_workspace_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_workspace_role(UUID, public.workspace_role[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.project_workspace_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.episode_workspace_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.scene_workspace_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.asset_workspace_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_workspace_with_admin(TEXT, TEXT, JSONB) TO authenticated;
