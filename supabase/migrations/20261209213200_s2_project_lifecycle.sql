-- =============================================================================
-- AI Animation Studio — S2 · Proyectos: ciclo de vida, duplicado y equipo
-- Archivo: supabase/migrations/20261209000200_s2_project_lifecycle.sql
--
-- WP-2.3 (A-02, FR-003):
--   * Transiciones válidas: DRAFT→ACTIVE→PAUSED↔ACTIVE→CLOSED→ARCHIVED
--     (además, un borrador puede descartarse: DRAFT→ARCHIVED).
--   * Un proyecto ARCHIVED es de solo lectura.
--   * duplicate_project(): copia transaccional del proyecto, plantillas,
--     personajes y la última versión aprobada de cada activo.
--   * project_members: equipo del proyecto con responsabilidad.
-- =============================================================================

-- =============================================================================
-- 1. TRANSICIONES DE ESTADO
-- =============================================================================

CREATE OR REPLACE FUNCTION public.project_status_transition_allowed(
  p_from public.project_status,
  p_to public.project_status
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_from = p_to OR (p_from::text, p_to::text) IN (
    ('DRAFT', 'ACTIVE'),
    ('DRAFT', 'ARCHIVED'),
    ('ACTIVE', 'PAUSED'),
    ('ACTIVE', 'CLOSED'),
    ('PAUSED', 'ACTIVE'),
    ('PAUSED', 'CLOSED'),
    ('CLOSED', 'ARCHIVED')
  );
$$;

GRANT EXECUTE ON FUNCTION public.project_status_transition_allowed(public.project_status, public.project_status) TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_project_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Un proyecto nuevo siempre nace en DRAFT (recibido: %).', NEW.status
        USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
    RAISE EXCEPTION 'Un proyecto no puede moverse a otro workspace.' USING ERRCODE = '22023';
  END IF;

  IF OLD.status = 'ARCHIVED' THEN
    RAISE EXCEPTION 'El proyecto está archivado y es de solo lectura.' USING ERRCODE = '22023';
  END IF;

  IF NOT public.project_status_transition_allowed(OLD.status, NEW.status) THEN
    RAISE EXCEPTION 'Transición de proyecto no permitida: % → %.', OLD.status, NEW.status
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_project_lifecycle ON public.projects;
CREATE TRIGGER trg_enforce_project_lifecycle
  BEFORE INSERT OR UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.enforce_project_lifecycle();

-- =============================================================================
-- 2. EQUIPO DEL PROYECTO
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.project_members (
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  responsibility TEXT NOT NULL DEFAULT '' CHECK (char_length(responsibility) <= 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_members_user_id ON public.project_members(user_id);

DROP TRIGGER IF EXISTS set_updated_at_project_members ON public.project_members;
CREATE TRIGGER set_updated_at_project_members
  BEFORE UPDATE ON public.project_members
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE OR REPLACE FUNCTION public.validate_project_member()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'Solo se puede cambiar la responsabilidad de un integrante.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    WHERE wm.workspace_id = public.project_workspace_id(NEW.project_id)
      AND wm.user_id = NEW.user_id
      AND wm.status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Solo puedes asignar al proyecto miembros activos de su workspace.'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_project_member ON public.project_members;
CREATE TRIGGER trg_validate_project_member
  BEFORE INSERT OR UPDATE ON public.project_members
  FOR EACH ROW EXECUTE FUNCTION public.validate_project_member();

ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_members_select_member ON public.project_members;
CREATE POLICY project_members_select_member ON public.project_members
  FOR SELECT TO authenticated
  USING (public.is_active_workspace_member(public.project_workspace_id(project_id)));

DROP POLICY IF EXISTS project_members_insert_manager ON public.project_members;
CREATE POLICY project_members_insert_manager ON public.project_members
  FOR INSERT TO authenticated
  WITH CHECK (public.has_workspace_role(
    public.project_workspace_id(project_id),
    ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
  ));

DROP POLICY IF EXISTS project_members_update_manager ON public.project_members;
CREATE POLICY project_members_update_manager ON public.project_members
  FOR UPDATE TO authenticated
  USING (public.has_workspace_role(
    public.project_workspace_id(project_id),
    ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
  ))
  WITH CHECK (public.has_workspace_role(
    public.project_workspace_id(project_id),
    ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
  ));

DROP POLICY IF EXISTS project_members_delete_manager ON public.project_members;
CREATE POLICY project_members_delete_manager ON public.project_members
  FOR DELETE TO authenticated
  USING (public.has_workspace_role(
    public.project_workspace_id(project_id),
    ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
  ));

REVOKE ALL ON TABLE public.project_members FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.project_members TO authenticated;

-- =============================================================================
-- 3. ALTA DE ACTIVOS APROBADOS SOLO DESDE PROCESOS CONTROLADOS
-- =============================================================================
-- Un usuario autenticado no puede insertar un activo directamente en APPROVED:
-- la aprobación exige pasar por revisión (WP-2.5). La única excepción es la
-- copia de activos ya aprobados que hace duplicate_project(), que activa la
-- variable de transacción `app.allow_approved_insert`.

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

    IF COALESCE(current_setting('app.allow_approved_insert', true), '') <> 'on' THEN
      RAISE EXCEPTION
        'Un activo nuevo nace en DRAFT; la aprobación requiere pasar por revisión (FR-020).'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- =============================================================================
-- 4. DUPLICAR PROYECTO (transaccional)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.duplicate_project(
  p_project_id UUID,
  p_title TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src public.projects;
  v_new_id UUID;
  v_title TEXT;
  v_char RECORD;
  v_char_map JSONB := '{}'::jsonb;
  v_new_char_id UUID;
  v_templates INTEGER := 0;
  v_characters INTEGER := 0;
  v_assets INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_src FROM public.projects WHERE id = p_project_id;
  IF NOT FOUND OR NOT public.is_active_workspace_member(v_src.workspace_id) THEN
    RAISE EXCEPTION 'Proyecto no encontrado.' USING ERRCODE = '22023';
  END IF;

  IF NOT public.has_workspace_role(v_src.workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]) THEN
    RAISE EXCEPTION 'Solo un PRODUCER_ADMIN puede duplicar proyectos.' USING ERRCODE = '42501';
  END IF;

  v_title := left(COALESCE(NULLIF(trim(p_title), ''), v_src.title || ' (copia)'), 120);

  INSERT INTO public.projects (workspace_id, title, format, style, creative_bible, status, created_by)
  VALUES (v_src.workspace_id, v_title, v_src.format, v_src.style, v_src.creative_bible, 'DRAFT', auth.uid())
  RETURNING id INTO v_new_id;

  -- Plantillas de prompts del proyecto
  INSERT INTO public.prompt_templates (
    workspace_id, project_id, name, task_type, template_body, default_provider, default_model, created_by
  )
  SELECT pt.workspace_id, v_new_id, pt.name, pt.task_type, pt.template_body,
         pt.default_provider, pt.default_model, auth.uid()
  FROM public.prompt_templates pt
  WHERE pt.project_id = v_src.id;
  GET DIAGNOSTICS v_templates = ROW_COUNT;

  -- Personajes (con mapa de ids para re-enlazar los activos)
  FOR v_char IN
    SELECT * FROM public.characters c WHERE c.project_id = v_src.id ORDER BY c.created_at
  LOOP
    INSERT INTO public.characters (project_id, name, locked_traits, voice_config, created_by)
    VALUES (v_new_id, v_char.name, v_char.locked_traits, v_char.voice_config, auth.uid())
    RETURNING id INTO v_new_char_id;
    v_char_map := v_char_map || jsonb_build_object(v_char.id::text, v_new_char_id);
    v_characters := v_characters + 1;
  END LOOP;

  -- Última versión APPROVED de cada grupo de activos. Se referencia el mismo
  -- archivo de Storage (no se copia el binario) y nace como v1 APPROVED.
  PERFORM set_config('app.allow_approved_insert', 'on', true);

  INSERT INTO public.assets (
    project_id, character_id, type, uri, format, license_info,
    version_number, status, name, created_by
  )
  SELECT DISTINCT ON (a.asset_group_id)
    v_new_id,
    NULLIF(v_char_map ->> a.character_id::text, '')::uuid,
    a.type,
    a.uri,
    a.format,
    a.license_info || jsonb_build_object(
      'duplicated_from_asset_id', a.id,
      'duplicated_from_project_id', v_src.id
    ),
    1,
    'APPROVED',
    a.name,
    auth.uid()
  FROM public.assets a
  WHERE a.project_id = v_src.id
    AND a.status = 'APPROVED'
  ORDER BY a.asset_group_id, a.version_number DESC;
  GET DIAGNOSTICS v_assets = ROW_COUNT;

  PERFORM set_config('app.allow_approved_insert', 'off', true);

  PERFORM public.write_audit_event(
    v_src.workspace_id, 'PROJECT_DUPLICATED', 'project', v_new_id,
    jsonb_build_object(
      'title', v_title,
      'source_project_id', v_src.id,
      'source_title', v_src.title,
      'prompt_templates', v_templates,
      'characters', v_characters,
      'approved_assets', v_assets
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.duplicate_project(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.duplicate_project(UUID, TEXT) TO authenticated;
