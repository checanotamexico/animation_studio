-- =============================================================================
-- AI Animation Studio — S2 · Solicitud de cambios y escrituras atómicas
-- Archivo: supabase/migrations/20261209000400_s2_review_rpcs_and_atomic_writes.sql
--
-- WP-2.5 (A-04, FR-020):
--   * Aprobar un activo o un guion exige que esté IN_REVIEW.
--   * request_asset_changes / request_script_changes: comentario obligatorio,
--     registro en `reviews` (CHANGES_REQUESTED) y regreso a DRAFT.
--   * Opción del workspace `obsolete_previous_asset_on_approve`: al aprobar una
--     versión, las versiones aprobadas anteriores del mismo activo pasan a
--     OBSOLETE.
-- WP-2.6 (M-07, M-08):
--   * approve_asset_version / approve_script_version en una sola transacción.
--   * reorder_scenes(): reordenamiento atómico.
--   * create_script_version / create_asset_version: número de versión
--     calculado bajo bloqueo (sin carreras `max + 1`).
-- =============================================================================

-- =============================================================================
-- 1. LA APROBACIÓN EXIGE PASAR POR REVISIÓN
-- =============================================================================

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

  NEW.is_approved := (NEW.status = 'APPROVED');

  IF NEW.status = 'APPROVED' AND OLD.status IS DISTINCT FROM 'APPROVED' THEN
    IF auth.uid() IS NOT NULL THEN
      v_workspace_id := public.project_workspace_id(NEW.project_id);
      IF NOT public.has_workspace_role(
        v_workspace_id,
        ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
      ) THEN
        RAISE EXCEPTION 'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar activos.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF OLD.status <> 'IN_REVIEW' THEN
      RAISE EXCEPTION
        'Solo se aprueba un activo en revisión (IN_REVIEW); estado actual: %.', OLD.status
        USING ERRCODE = '22023';
    END IF;
  END IF;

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

  IF NEW.status = 'APPROVED' AND OLD.status IS DISTINCT FROM 'APPROVED' THEN
    IF auth.uid() IS NOT NULL THEN
      v_workspace_id := public.episode_workspace_id(NEW.episode_id);
      IF NOT public.has_workspace_role(
        v_workspace_id,
        ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
      ) THEN
        RAISE EXCEPTION 'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar versiones de guion.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF OLD.status <> 'IN_REVIEW' THEN
      RAISE EXCEPTION
        'Solo se aprueba un guion en revisión (IN_REVIEW); estado actual: %.', OLD.status
        USING ERRCODE = '22023';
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

CREATE OR REPLACE FUNCTION public.validate_script_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status <> 'DRAFT' AND auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'Una versión de guion nueva nace en DRAFT; la aprobación requiere revisión (FR-020).'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

-- =============================================================================
-- 2. HELPERS
-- =============================================================================

CREATE OR REPLACE FUNCTION public.require_workspace_roles(
  p_workspace_id UUID,
  p_roles public.workspace_role[],
  p_message TEXT
)
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_workspace_role(p_workspace_id, p_roles) THEN
    RAISE EXCEPTION '%', p_message USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.require_workspace_roles(UUID, public.workspace_role[], TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.normalize_review_comment(p_comments TEXT, p_required BOOLEAN)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v TEXT := NULLIF(trim(COALESCE(p_comments, '')), '');
BEGIN
  IF p_required AND (v IS NULL OR char_length(v) < 3) THEN
    RAISE EXCEPTION 'El comentario es obligatorio (mínimo 3 caracteres) para solicitar cambios.'
      USING ERRCODE = '22023';
  END IF;
  IF v IS NOT NULL AND char_length(v) > 2000 THEN
    RAISE EXCEPTION 'El comentario es demasiado largo (máximo 2000 caracteres).' USING ERRCODE = '22023';
  END IF;
  RETURN v;
END;
$$;

-- =============================================================================
-- 3. ACTIVOS: APROBAR Y SOLICITAR CAMBIOS
-- =============================================================================

CREATE OR REPLACE FUNCTION public.approve_asset_version(
  p_asset_id UUID,
  p_comments TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_asset public.assets;
  v_workspace_id UUID;
  v_obsolete_previous BOOLEAN;
  v_obsoleted INTEGER := 0;
  v_comments TEXT := public.normalize_review_comment(p_comments, FALSE);
  v_review_id UUID;
BEGIN
  SELECT * INTO v_asset FROM public.assets WHERE id = p_asset_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Activo no encontrado.' USING ERRCODE = '22023';
  END IF;

  v_workspace_id := public.project_workspace_id(v_asset.project_id);
  PERFORM public.require_workspace_roles(
    v_workspace_id,
    ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[],
    'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar activos.'
  );

  IF v_asset.status <> 'IN_REVIEW' THEN
    RAISE EXCEPTION 'Solo se aprueba un activo en revisión (IN_REVIEW); estado actual: %.', v_asset.status
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE((w.settings ->> 'obsolete_previous_asset_on_approve')::BOOLEAN, FALSE)
  INTO v_obsolete_previous
  FROM public.workspaces w WHERE w.id = v_workspace_id;

  IF v_obsolete_previous THEN
    UPDATE public.assets
    SET status = 'OBSOLETE'
    WHERE asset_group_id = v_asset.asset_group_id
      AND id <> v_asset.id
      AND status = 'APPROVED';
    GET DIAGNOSTICS v_obsoleted = ROW_COUNT;
  END IF;

  UPDATE public.assets SET status = 'APPROVED' WHERE id = v_asset.id;

  INSERT INTO public.reviews (workspace_id, target_type, target_id, reviewer_id, decision, comments, created_by)
  VALUES (
    v_workspace_id, 'ASSET', v_asset.id, auth.uid(), 'APPROVED',
    COALESCE(v_comments, format('Activo "%s" v%s aprobado y bloqueado (FR-011).', v_asset.name, v_asset.version_number)),
    auth.uid()
  )
  RETURNING id INTO v_review_id;

  PERFORM public.write_audit_event(
    v_workspace_id, 'ASSET_APPROVED', 'asset', v_asset.id,
    jsonb_build_object(
      'project_id', v_asset.project_id,
      'asset_group_id', v_asset.asset_group_id,
      'name', v_asset.name,
      'version_number', v_asset.version_number,
      'previous_status', v_asset.status,
      'new_status', 'APPROVED',
      'obsoleted_versions', v_obsoleted,
      'review_id', v_review_id
    )
  );

  RETURN jsonb_build_object('asset_id', v_asset.id, 'review_id', v_review_id, 'obsoleted_versions', v_obsoleted);
END;
$$;

CREATE OR REPLACE FUNCTION public.request_asset_changes(
  p_asset_id UUID,
  p_comments TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_asset public.assets;
  v_workspace_id UUID;
  v_comments TEXT := public.normalize_review_comment(p_comments, TRUE);
  v_review_id UUID;
BEGIN
  SELECT * INTO v_asset FROM public.assets WHERE id = p_asset_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Activo no encontrado.' USING ERRCODE = '22023';
  END IF;

  v_workspace_id := public.project_workspace_id(v_asset.project_id);
  PERFORM public.require_workspace_roles(
    v_workspace_id,
    ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'QA_REVIEWER']::public.workspace_role[],
    'Solo CREATIVE_DIRECTOR, PRODUCER_ADMIN o QA_REVIEWER pueden solicitar cambios.'
  );

  IF v_asset.status <> 'IN_REVIEW' THEN
    RAISE EXCEPTION 'Solo se solicitan cambios sobre un activo en revisión (estado actual: %).', v_asset.status
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.assets SET status = 'DRAFT' WHERE id = v_asset.id;

  INSERT INTO public.reviews (workspace_id, target_type, target_id, reviewer_id, decision, comments, created_by)
  VALUES (v_workspace_id, 'ASSET', v_asset.id, auth.uid(), 'CHANGES_REQUESTED', v_comments, auth.uid())
  RETURNING id INTO v_review_id;

  PERFORM public.write_audit_event(
    v_workspace_id, 'ASSET_CHANGES_REQUESTED', 'asset', v_asset.id,
    jsonb_build_object(
      'project_id', v_asset.project_id,
      'asset_group_id', v_asset.asset_group_id,
      'name', v_asset.name,
      'version_number', v_asset.version_number,
      'previous_status', 'IN_REVIEW',
      'new_status', 'DRAFT',
      'comments', v_comments,
      'review_id', v_review_id
    )
  );

  RETURN v_review_id;
END;
$$;

-- =============================================================================
-- 4. GUIONES: APROBAR Y SOLICITAR CAMBIOS
-- =============================================================================

CREATE OR REPLACE FUNCTION public.approve_script_version(
  p_script_id UUID,
  p_comments TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_script public.scripts;
  v_workspace_id UUID;
  v_obsoleted INTEGER := 0;
  v_comments TEXT := public.normalize_review_comment(p_comments, FALSE);
  v_review_id UUID;
BEGIN
  SELECT * INTO v_script FROM public.scripts WHERE id = p_script_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Versión de guion no encontrada.' USING ERRCODE = '22023';
  END IF;

  v_workspace_id := public.episode_workspace_id(v_script.episode_id);
  PERFORM public.require_workspace_roles(
    v_workspace_id,
    ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[],
    'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar versiones de guion.'
  );

  -- Bloquea todas las versiones del episodio: una sola aprobada a la vez.
  PERFORM 1 FROM public.scripts WHERE episode_id = v_script.episode_id FOR UPDATE;
  SELECT * INTO v_script FROM public.scripts WHERE id = p_script_id;

  IF v_script.status <> 'IN_REVIEW' THEN
    RAISE EXCEPTION 'Solo se aprueba un guion en revisión (IN_REVIEW); estado actual: %.', v_script.status
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.scripts
  SET status = 'OBSOLETE'
  WHERE episode_id = v_script.episode_id
    AND id <> v_script.id
    AND status = 'APPROVED';
  GET DIAGNOSTICS v_obsoleted = ROW_COUNT;

  UPDATE public.scripts SET status = 'APPROVED' WHERE id = v_script.id;

  INSERT INTO public.reviews (workspace_id, target_type, target_id, reviewer_id, decision, comments, created_by)
  VALUES (
    v_workspace_id, 'SCRIPT', v_script.id, auth.uid(), 'APPROVED',
    COALESCE(v_comments, format('Guion v%s aprobado y bloqueado (FR-011).', v_script.version_number)),
    auth.uid()
  )
  RETURNING id INTO v_review_id;

  PERFORM public.write_audit_event(
    v_workspace_id, 'SCRIPT_APPROVED', 'script', v_script.id,
    jsonb_build_object(
      'episode_id', v_script.episode_id,
      'version_number', v_script.version_number,
      'title', v_script.title,
      'previous_status', 'IN_REVIEW',
      'new_status', 'APPROVED',
      'obsoleted_versions', v_obsoleted,
      'review_id', v_review_id
    )
  );

  RETURN jsonb_build_object('script_id', v_script.id, 'review_id', v_review_id, 'obsoleted_versions', v_obsoleted);
END;
$$;

CREATE OR REPLACE FUNCTION public.request_script_changes(
  p_script_id UUID,
  p_comments TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_script public.scripts;
  v_workspace_id UUID;
  v_comments TEXT := public.normalize_review_comment(p_comments, TRUE);
  v_review_id UUID;
BEGIN
  SELECT * INTO v_script FROM public.scripts WHERE id = p_script_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Versión de guion no encontrada.' USING ERRCODE = '22023';
  END IF;

  v_workspace_id := public.episode_workspace_id(v_script.episode_id);
  PERFORM public.require_workspace_roles(
    v_workspace_id,
    ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'QA_REVIEWER']::public.workspace_role[],
    'Solo CREATIVE_DIRECTOR, PRODUCER_ADMIN o QA_REVIEWER pueden solicitar cambios.'
  );

  IF v_script.status <> 'IN_REVIEW' THEN
    RAISE EXCEPTION 'Solo se solicitan cambios sobre un guion en revisión (estado actual: %).', v_script.status
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.scripts SET status = 'DRAFT' WHERE id = v_script.id;

  INSERT INTO public.reviews (workspace_id, target_type, target_id, reviewer_id, decision, comments, created_by)
  VALUES (v_workspace_id, 'SCRIPT', v_script.id, auth.uid(), 'CHANGES_REQUESTED', v_comments, auth.uid())
  RETURNING id INTO v_review_id;

  PERFORM public.write_audit_event(
    v_workspace_id, 'SCRIPT_CHANGES_REQUESTED', 'script', v_script.id,
    jsonb_build_object(
      'episode_id', v_script.episode_id,
      'version_number', v_script.version_number,
      'previous_status', 'IN_REVIEW',
      'new_status', 'DRAFT',
      'comments', v_comments,
      'review_id', v_review_id
    )
  );

  RETURN v_review_id;
END;
$$;

-- =============================================================================
-- 5. ESCRITURAS ATÓMICAS (SECURITY INVOKER: aplican RLS y triggers del usuario)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.create_script_version(
  p_episode_id UUID,
  p_title TEXT,
  p_content TEXT
)
RETURNS public.scripts
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_next INTEGER;
  v_row public.scripts;
BEGIN
  -- Serializa la numeración de versiones del episodio.
  PERFORM pg_advisory_xact_lock(hashtextextended('scripts:' || p_episode_id::text, 0));

  SELECT COALESCE(MAX(version_number), 0) + 1 INTO v_next
  FROM public.scripts WHERE episode_id = p_episode_id;

  INSERT INTO public.scripts (episode_id, version_number, title, content, status, created_by)
  VALUES (p_episode_id, v_next, p_title, COALESCE(p_content, ''), 'DRAFT', auth.uid())
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_asset_version(
  p_asset_group_id UUID,
  p_uri TEXT,
  p_format TEXT,
  p_license_info JSONB
)
RETURNS public.assets
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_latest public.assets;
  v_row public.assets;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('assets:' || p_asset_group_id::text, 0));

  SELECT * INTO v_latest
  FROM public.assets
  WHERE asset_group_id = p_asset_group_id
  ORDER BY version_number DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró el activo base para versionar.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.assets (
    project_id, character_id, asset_group_id, name, type, uri, format,
    license_info, version_number, status, created_by
  )
  VALUES (
    v_latest.project_id, v_latest.character_id, p_asset_group_id, v_latest.name, v_latest.type,
    p_uri, p_format, COALESCE(p_license_info, '{}'::jsonb), v_latest.version_number + 1, 'DRAFT', auth.uid()
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.reorder_scenes(
  p_episode_id UUID,
  p_ordered_ids UUID[]
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_existing UUID[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('scenes:' || p_episode_id::text, 0));

  SELECT COALESCE(array_agg(s.id ORDER BY s.id), ARRAY[]::UUID[]) INTO v_existing
  FROM public.scenes s WHERE s.episode_id = p_episode_id;

  IF p_ordered_ids IS NULL
     OR cardinality(p_ordered_ids) <> cardinality(v_existing)
     OR (SELECT COUNT(DISTINCT x) FROM unnest(p_ordered_ids) x) <> cardinality(p_ordered_ids)
     OR (SELECT array_agg(x ORDER BY x) FROM unnest(p_ordered_ids) x) IS DISTINCT FROM v_existing THEN
    RAISE EXCEPTION 'El nuevo orden debe incluir exactamente una vez cada escena del episodio.'
      USING ERRCODE = '22023';
  END IF;

  IF cardinality(v_existing) = 0 THEN
    RETURN;
  END IF;

  UPDATE public.scenes s
  SET order_index = t.ord
  FROM unnest(p_ordered_ids) WITH ORDINALITY AS t(id, ord)
  WHERE s.id = t.id
    AND s.episode_id = p_episode_id
    AND s.order_index IS DISTINCT FROM t.ord::INTEGER;
END;
$$;

-- =============================================================================
-- 6. PRIVILEGIOS
-- =============================================================================

REVOKE ALL ON FUNCTION public.approve_asset_version(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.request_asset_changes(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.approve_script_version(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.request_script_changes(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_script_version(UUID, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_asset_version(UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reorder_scenes(UUID, UUID[]) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.approve_asset_version(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_asset_changes(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_script_version(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_script_changes(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_script_version(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_asset_version(UUID, TEXT, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_scenes(UUID, UUID[]) TO authenticated;
