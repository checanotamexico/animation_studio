-- =============================================================================
-- AI Animation Studio — S4 · Medios, consentimiento, exportaciones y personajes
-- Archivo: supabase/migrations/20261210000100_s4_media_consent_exports.sql
--
-- WP-4.1  Bucket: tipos de archivo de producción y límite de 500 MB (carga directa)
-- WP-4.2  Ficha de personaje versionada (character_versions) y aprobación
-- WP-4.3  Exportaciones: origen, checksum, metadatos técnicos y validación
-- WP-4.4  Aprobación solo desde VALIDATING con validación automática aprobada;
--         master aprobado inmutable (cierra C-03); descarga auditada
-- WP-4.5  Consentimiento de voz/imagen: bloquea aprobar activos y el episodio
-- =============================================================================

-- =============================================================================
-- 1. BUCKET `studio-assets` (WP-4.1)
-- =============================================================================
-- 500 MB por archivo. En Supabase alojado, el límite global del proyecto
-- (Storage → Settings) también debe ser ≥ 500 MB (plan Pro o superior).

UPDATE storage.buckets
SET file_size_limit = 524288000,
    allowed_mime_types = ARRAY[
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/svg+xml',
      'audio/wav',
      'audio/x-wav',
      'audio/wave',
      'audio/mpeg',
      'audio/mp3',
      'audio/mp4',
      'audio/aac',
      'video/mp4',
      'video/quicktime',
      'video/webm',
      'model/gltf-binary',
      'model/gltf+json',
      'text/plain',
      'text/vtt',
      'application/x-subrip',
      'application/json',
      'application/pdf',
      'application/zip',
      'application/octet-stream'
    ]
WHERE id = 'studio-assets';

-- =============================================================================
-- 2. CONSENTIMIENTO DE VOZ E IMAGEN (WP-4.5, FR-010 / NFR legal)
-- =============================================================================
-- Devuelve NULL si la licencia está en regla, o el motivo del bloqueo.
-- Campos de `license_info`:
--   consent_confirmed       BOOLEAN  confirmación de licencia/consentimiento
--   represents_real_person  BOOLEAN  voz o imagen de una persona real
--   consent_document_uri    TEXT     ruta del documento firmado (Storage)
--   consent_valid_until     DATE     vigencia (vacío = sin vencimiento)
--   consent_scope           TEXT     alcance del uso autorizado

CREATE OR REPLACE FUNCTION public.asset_consent_problem(p_license_info JSONB)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_info JSONB := COALESCE(p_license_info, '{}'::jsonb);
  v_until DATE;
BEGIN
  IF v_info ? 'consent_confirmed'
     AND jsonb_typeof(v_info -> 'consent_confirmed') = 'boolean'
     AND (v_info ->> 'consent_confirmed')::BOOLEAN = FALSE THEN
    RETURN 'licencia y consentimiento sin confirmar';
  END IF;

  IF COALESCE(v_info ->> 'represents_real_person', 'false') = 'true' THEN
    IF COALESCE(trim(v_info ->> 'consent_document_uri'), '') = '' THEN
      RETURN 'falta el documento de consentimiento de la persona real';
    END IF;
    IF COALESCE(trim(v_info ->> 'consent_scope'), '') = '' THEN
      RETURN 'falta el alcance del consentimiento';
    END IF;
    IF COALESCE(trim(v_info ->> 'consent_valid_until'), '') <> '' THEN
      BEGIN
        v_until := (v_info ->> 'consent_valid_until')::DATE;
      EXCEPTION WHEN others THEN
        RETURN 'la vigencia del consentimiento no es una fecha válida';
      END;
      IF v_until < CURRENT_DATE THEN
        RETURN format('el consentimiento venció el %s', v_until);
      END IF;
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

GRANT EXECUTE ON FUNCTION public.asset_consent_problem(JSONB) TO authenticated;

-- Ningún camino (RPC, UPDATE directo, servicio) aprueba un activo con el
-- consentimiento incompleto.
CREATE OR REPLACE FUNCTION public.enforce_asset_consent()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_problem TEXT;
BEGIN
  IF NEW.status = 'APPROVED' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'APPROVED') THEN
    v_problem := public.asset_consent_problem(NEW.license_info);
    IF v_problem IS NOT NULL THEN
      RAISE EXCEPTION 'No se puede aprobar el activo: %.', v_problem
        USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_asset_consent ON public.assets;
CREATE TRIGGER trg_enforce_asset_consent
  BEFORE INSERT OR UPDATE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_asset_consent();

-- Activos vinculados al episodio con el consentimiento incompleto o vencido
CREATE OR REPLACE FUNCTION public.episode_consent_issues(p_episode_id UUID)
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COUNT(DISTINCT a.id)::INTEGER
  FROM public.scene_asset_links sal
  JOIN public.scenes s ON s.id = sal.scene_id
  JOIN public.assets a ON a.id = sal.asset_id
  WHERE s.episode_id = p_episode_id
    AND public.asset_consent_problem(a.license_info) IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.episode_consent_issues(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.episode_consent_issues(UUID) TO authenticated;

-- =============================================================================
-- 3. PUERTAS DE CALIDAD Y CICLO DE VIDA CON CONSENTIMIENTO (WP-4.5)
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
  v_consent_issues INTEGER := 0;
BEGIN
  -- S1 (WP-1.3): solo miembros activos consultan las puertas. Las llamadas sin
  -- sesión (triggers del backend de confianza, seed) no pasan por aquí desde la API.
  IF auth.uid() IS NOT NULL
     AND NOT COALESCE(public.is_active_workspace_member(public.episode_workspace_id(p_episode_id)), FALSE) THEN
    RAISE EXCEPTION 'Se requiere membresía activa.' USING ERRCODE = '42501';
  END IF;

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

  v_consent_issues := public.episode_consent_issues(p_episode_id);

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
    'consent_issues', v_consent_issues,
    'all_consents_valid', (v_consent_issues = 0),
    'can_approve', (
      v_has_approved_script
      AND v_total_scenes > 0
      AND v_total_scenes = v_approved_scenes
      AND v_unapproved_linked_assets = 0
      AND v_open_critical_defects = 0
      AND v_consent_issues = 0
    )
  );
END;
$$;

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
      IF NOT COALESCE((v_gates ->> 'all_consents_valid')::BOOLEAN, TRUE) THEN
        v_missing := v_missing || format('%s activo(s) con consentimiento incompleto o vencido', v_gates ->> 'consent_issues');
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

-- =============================================================================
-- 4. EXPORTACIONES: MASTER REAL, VALIDACIÓN Y APROBACIÓN CONTROLADA (WP-4.3/4.4)
-- =============================================================================

ALTER TABLE public.exports
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'IN_APP',
  ADD COLUMN IF NOT EXISTS checksum_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS technical_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS validation JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_exports_source') THEN
    ALTER TABLE public.exports
      ADD CONSTRAINT chk_exports_source CHECK (source IN ('IN_APP', 'EXTERNAL'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_exports_checksum') THEN
    ALTER TABLE public.exports
      ADD CONSTRAINT chk_exports_checksum CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[0-9a-f]{64}$');
  END IF;
END
$$;

COMMENT ON COLUMN public.exports.source IS 'IN_APP: ensamblado por el estudio con FFmpeg. EXTERNAL: master terminado fuera (p. ej. Clipchamp) y validado al subirlo.';
COMMENT ON COLUMN public.exports.validation IS 'Resultado de la validación automática (ffprobe + checklist). La aprobación exige passed = true.';

-- S1 dejó una máquina de estados más corta (guard_export_status) y una RPC que
-- saltaba directo a VALIDATING sin validar (stage_episode_export). S4 las
-- reemplaza por validate_export_insert + enforce_export_update, que agregan
-- FAILED y exigen validación técnica, master y checksum para aprobar.
DROP TRIGGER IF EXISTS guard_export_status ON public.exports;
DROP FUNCTION IF EXISTS public.guard_export_status();
DROP FUNCTION IF EXISTS public.stage_episode_export(UUID, UUID, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, JSONB);

-- Inserción: una exportación nunca nace aprobada; pasa por VALIDATING.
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

    IF NEW.status = 'APPROVED' THEN
      RAISE EXCEPTION
        'Una exportación no se crea aprobada: se valida (VALIDATING) y luego la aprueba un CREATIVE_DIRECTOR o PRODUCER_ADMIN.'
        USING ERRCODE = '22023';
    END IF;

    NEW.created_by := auth.uid();
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.export_status_transition_allowed(
  p_from public.export_status,
  p_to public.export_status
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_from = p_to THEN p_from <> 'APPROVED'
    WHEN p_from = 'PENDING' THEN p_to IN ('PROCESSING', 'VALIDATING', 'FAILED')
    WHEN p_from = 'PROCESSING' THEN p_to IN ('VALIDATING', 'FAILED')
    WHEN p_from = 'VALIDATING' THEN p_to IN ('APPROVED', 'FAILED')
    ELSE FALSE
  END;
$$;

GRANT EXECUTE ON FUNCTION public.export_status_transition_allowed(public.export_status, public.export_status) TO authenticated;

-- Actualización: cierra C-03 (un EDITOR ya no se autoaprueba) y vuelve
-- inmutable el master aprobado.
CREATE OR REPLACE FUNCTION public.enforce_export_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'APPROVED' THEN
    RAISE EXCEPTION 'La exportación v% ya está aprobada y es inmutable; genera una versión nueva.', OLD.version_number
      USING ERRCODE = '42501';
  END IF;

  IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.episode_id IS DISTINCT FROM OLD.episode_id
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'No se puede cambiar el episodio, la versión ni el autor de una exportación.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.export_status_transition_allowed(OLD.status, NEW.status) THEN
    RAISE EXCEPTION 'Transición de exportación no permitida: % → %.', OLD.status, NEW.status
      USING ERRCODE = '22023';
  END IF;

  IF NEW.status = 'APPROVED' THEN
    IF auth.uid() IS NOT NULL AND NOT public.has_workspace_role(
      NEW.workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
    ) THEN
      RAISE EXCEPTION 'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar un master de exportación.'
        USING ERRCODE = '42501';
    END IF;

    IF COALESCE(NEW.validation ->> 'passed', 'false') <> 'true' THEN
      RAISE EXCEPTION 'El master no pasó la validación automática; no se puede aprobar.'
        USING ERRCODE = '22023';
    END IF;

    IF NEW.master_uri IS NULL OR NEW.checksum_sha256 IS NULL THEN
      RAISE EXCEPTION 'Solo se aprueba una exportación con master de video y checksum.'
        USING ERRCODE = '22023';
    END IF;

    NEW.approved_by := COALESCE(auth.uid(), NEW.approved_by);
    NEW.approved_at := NOW();
  ELSE
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_export_update ON public.exports;
CREATE TRIGGER trg_enforce_export_update
  BEFORE UPDATE ON public.exports
  FOR EACH ROW EXECUTE FUNCTION public.enforce_export_update();

-- Una exportación aprobada no se borra (trazabilidad §18)
DROP POLICY IF EXISTS exports_delete_admin ON public.exports;
CREATE POLICY exports_delete_admin ON public.exports
  FOR DELETE TO authenticated
  USING (
    status <> 'APPROVED'
    AND public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[])
  );

-- Aprobación atómica: exportación APPROVED + episodio EXPORTED + revisión + auditoría.
-- S1 la creó con retorno UUID; aquí devuelve JSONB, así que se recrea.
DROP FUNCTION IF EXISTS public.approve_export(UUID, TEXT);
CREATE OR REPLACE FUNCTION public.approve_export(
  p_export_id UUID,
  p_comments TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_export public.exports;
  v_episode public.episodes;
  v_review_id UUID;
  v_comments TEXT := public.normalize_review_comment(p_comments, FALSE);
BEGIN
  SELECT * INTO v_export FROM public.exports WHERE id = p_export_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Exportación no encontrada.' USING ERRCODE = '22023';
  END IF;

  PERFORM public.require_workspace_roles(
    v_export.workspace_id,
    ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[],
    'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar un master de exportación.'
  );

  IF v_export.status <> 'VALIDATING' THEN
    RAISE EXCEPTION 'Solo se aprueba una exportación en validación (VALIDATING); estado actual: %.', v_export.status
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.exports SET status = 'APPROVED' WHERE id = v_export.id
  RETURNING * INTO v_export;

  SELECT * INTO v_episode FROM public.episodes WHERE id = v_export.episode_id FOR UPDATE;
  IF v_episode.status = 'APPROVED' THEN
    UPDATE public.episodes SET status = 'EXPORTED' WHERE id = v_episode.id;
  END IF;

  INSERT INTO public.reviews (workspace_id, target_type, target_id, reviewer_id, decision, comments, created_by)
  VALUES (
    v_export.workspace_id, 'EXPORT', v_export.id, auth.uid(), 'APPROVED',
    COALESCE(v_comments, format('Master v%s aprobado (%s, %s).', v_export.version_number, v_export.preset, v_export.resolution)),
    auth.uid()
  )
  RETURNING id INTO v_review_id;

  PERFORM public.write_audit_event(
    v_export.workspace_id, 'EXPORT_COMPLETED', 'export', v_export.id,
    jsonb_build_object(
      'project_id', v_export.project_id,
      'episode_id', v_export.episode_id,
      'version_number', v_export.version_number,
      'preset', v_export.preset,
      'source', v_export.source,
      'checksum_sha256', v_export.checksum_sha256,
      'review_id', v_review_id
    )
  );

  RETURN jsonb_build_object('export_id', v_export.id, 'review_id', v_review_id, 'episode_status',
    CASE WHEN v_episode.status = 'APPROVED' THEN 'EXPORTED' ELSE v_episode.status::TEXT END);
END;
$$;

-- Descarga controlada: solo masters aprobados y queda en la auditoría
CREATE OR REPLACE FUNCTION public.record_export_download(
  p_export_id UUID,
  p_file TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_export public.exports;
  v_path TEXT;
BEGIN
  SELECT * INTO v_export FROM public.exports WHERE id = p_export_id;
  IF NOT FOUND OR NOT public.is_active_workspace_member(v_export.workspace_id) THEN
    RAISE EXCEPTION 'Exportación no encontrada.' USING ERRCODE = '42501';
  END IF;

  IF v_export.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Solo se descargan exportaciones aprobadas.' USING ERRCODE = '22023';
  END IF;

  v_path := CASE p_file
    WHEN 'master' THEN v_export.master_uri
    WHEN 'bundle' THEN v_export.bundle_uri
    ELSE v_export.metadata -> 'files' ->> p_file
  END;

  IF v_path IS NULL OR v_path = '' THEN
    RAISE EXCEPTION 'El archivo "%" no existe en esta exportación.', p_file USING ERRCODE = '22023';
  END IF;

  PERFORM public.write_audit_event(
    v_export.workspace_id, 'EXPORT_DOWNLOADED', 'export', v_export.id,
    jsonb_build_object(
      'episode_id', v_export.episode_id,
      'version_number', v_export.version_number,
      'file', p_file
    )
  );

  RETURN v_path;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_export(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_export_download(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_export(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_export_download(UUID, TEXT) TO authenticated;

-- Eventos semánticos que la app registra (amplía log_event de S1).
-- EXPORT_DOWNLOADED: solo de exportaciones aprobadas (igual que en S1).
-- EDIT_PACKAGE_EXPORTED: paquete de edición para acabado externo (PD-04); no
-- tiene fila propia, así que el trigger de auditoría no lo vería.
CREATE OR REPLACE FUNCTION public.log_event(
  p_workspace_id UUID, p_action TEXT, p_entity_type TEXT, p_entity_id UUID, p_metadata JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_active_workspace_member(p_workspace_id), FALSE) THEN
    RAISE EXCEPTION 'Evento no autorizado.' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'EXPORT_DOWNLOADED' AND p_entity_type = 'export' AND EXISTS (
    SELECT 1 FROM public.exports
    WHERE id = p_entity_id AND workspace_id = p_workspace_id AND status = 'APPROVED'
  ) THEN
    NULL;
  ELSIF p_action = 'EDIT_PACKAGE_EXPORTED' AND p_entity_type = 'episode'
    AND public.episode_workspace_id(p_entity_id) = p_workspace_id
    AND public.has_workspace_role(
      p_workspace_id, ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'EDITOR']::public.workspace_role[]
    ) THEN
    NULL;
  ELSE
    RAISE EXCEPTION 'Evento no autorizado.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.audit_logs (workspace_id, user_id, action, entity_type, entity_id, metadata, created_by)
  VALUES (p_workspace_id, auth.uid(), p_action, p_entity_type, p_entity_id,
    COALESCE(p_metadata, '{}'::jsonb), auth.uid());
END;
$$;
REVOKE ALL ON FUNCTION public.log_event(UUID, TEXT, TEXT, UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_event(UUID, TEXT, TEXT, UUID, JSONB) TO authenticated;

-- Archivos de exportaciones en Storage (amplía la política restrictiva de S1).
-- Antes de la aprobación solo los roles que exportan (y por tanto validan,
-- previsualizan y aprueban) leen los archivos; después, cualquier miembro, y
-- la descarga sigue pasando por record_export_download (auditada).
DROP POLICY IF EXISTS studio_assets_read_published_exports ON storage.objects;
CREATE POLICY studio_assets_read_published_exports ON storage.objects
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    bucket_id <> 'studio-assets'
    OR name NOT LIKE '%/exports/%'
    OR public.has_workspace_role(
      public.storage_object_workspace_id(name),
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'EDITOR']::public.workspace_role[]
    )
    OR EXISTS (
      SELECT 1 FROM public.exports e
      WHERE e.status = 'APPROVED'
        AND e.workspace_id = public.storage_object_workspace_id(name)
        AND (
          name IN (e.master_uri, e.bundle_uri)
          OR name IN (SELECT jsonb_each_text.value FROM jsonb_each_text(COALESCE(e.metadata -> 'files', '{}'::jsonb)))
        )
    )
  );

-- =============================================================================
-- 5. FICHA DE PERSONAJE VERSIONADA (WP-4.2, FR-008)
-- =============================================================================

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS version_number INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_characters_status') THEN
    ALTER TABLE public.characters
      ADD CONSTRAINT chk_characters_status CHECK (status IN ('DRAFT', 'APPROVED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_characters_version') THEN
    ALTER TABLE public.characters
      ADD CONSTRAINT chk_characters_version CHECK (version_number > 0);
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.character_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id UUID NOT NULL REFERENCES public.characters(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  name TEXT NOT NULL,
  description TEXT,
  locked_traits JSONB NOT NULL DEFAULT '{}'::jsonb,
  voice_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_character_versions UNIQUE (character_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_character_versions_character
  ON public.character_versions(character_id, version_number DESC);

ALTER TABLE public.character_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS character_versions_select_member ON public.character_versions;
CREATE POLICY character_versions_select_member ON public.character_versions
  FOR SELECT TO authenticated
  USING (public.is_active_workspace_member(public.project_workspace_id(project_id)));

REVOKE ALL ON TABLE public.character_versions FROM anon, authenticated;
GRANT SELECT ON TABLE public.character_versions TO authenticated;

-- Cambiar rasgos, voz, nombre o descripción abre una versión nueva en DRAFT;
-- aprobar es de aprobadores.
CREATE OR REPLACE FUNCTION public.enforce_character_versioning()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_workspace_id UUID := public.project_workspace_id(NEW.project_id);
  v_content_changed BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.version_number := 1;
    IF auth.uid() IS NOT NULL THEN
      NEW.status := 'DRAFT';
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    RAISE EXCEPTION 'Un personaje no puede moverse a otro proyecto.' USING ERRCODE = '22023';
  END IF;

  v_content_changed := NEW.name IS DISTINCT FROM OLD.name
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.locked_traits IS DISTINCT FROM OLD.locked_traits
    OR NEW.voice_config IS DISTINCT FROM OLD.voice_config;

  IF v_content_changed THEN
    IF NEW.status = 'APPROVED' AND OLD.status <> 'APPROVED' THEN
      RAISE EXCEPTION 'Aprueba el personaje sin cambiar su contenido en la misma operación.'
        USING ERRCODE = '22023';
    END IF;
    NEW.version_number := OLD.version_number + 1;
    NEW.status := 'DRAFT';
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
    RETURN NEW;
  END IF;

  NEW.version_number := OLD.version_number;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF auth.uid() IS NOT NULL AND NOT public.has_workspace_role(
      v_workspace_id,
      ARRAY['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[]
    ) THEN
      RAISE EXCEPTION 'Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar o reabrir un personaje.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'APPROVED' THEN
      NEW.approved_by := COALESCE(auth.uid(), NEW.approved_by);
      NEW.approved_at := NOW();
    ELSE
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    END IF;
  ELSE
    NEW.approved_by := OLD.approved_by;
    NEW.approved_at := OLD.approved_at;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_character_versioning ON public.characters;
CREATE TRIGGER trg_enforce_character_versioning
  BEFORE INSERT OR UPDATE ON public.characters
  FOR EACH ROW EXECUTE FUNCTION public.enforce_character_versioning();

CREATE OR REPLACE FUNCTION public.snapshot_character_version()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.character_versions (
    character_id, project_id, version_number, name, description,
    locked_traits, voice_config, status, created_by
  )
  VALUES (
    NEW.id, NEW.project_id, NEW.version_number, NEW.name, NEW.description,
    NEW.locked_traits, NEW.voice_config, NEW.status, COALESCE(auth.uid(), NEW.created_by)
  )
  ON CONFLICT (character_id, version_number)
  DO UPDATE SET status = EXCLUDED.status;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.write_audit_event(
      public.project_workspace_id(NEW.project_id),
      CASE WHEN NEW.status = 'APPROVED' THEN 'CHARACTER_APPROVED' ELSE 'CHARACTER_REOPENED' END,
      'character', NEW.id,
      jsonb_build_object('project_id', NEW.project_id, 'name', NEW.name, 'version_number', NEW.version_number)
    );
  ELSIF TG_OP = 'UPDATE' AND NEW.version_number <> OLD.version_number THEN
    PERFORM public.write_audit_event(
      public.project_workspace_id(NEW.project_id),
      'CHARACTER_UPDATED', 'character', NEW.id,
      jsonb_build_object('project_id', NEW.project_id, 'name', NEW.name,
        'previous_version', OLD.version_number, 'version_number', NEW.version_number)
    );
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_snapshot_character_version ON public.characters;
CREATE TRIGGER trg_snapshot_character_version
  AFTER INSERT OR UPDATE ON public.characters
  FOR EACH ROW EXECUTE FUNCTION public.snapshot_character_version();

-- Personajes existentes: versión 1 en el historial
INSERT INTO public.character_versions (
  character_id, project_id, version_number, name, description, locked_traits, voice_config, status, created_by
)
SELECT c.id, c.project_id, c.version_number, c.name, c.description, c.locked_traits, c.voice_config, c.status, c.created_by
FROM public.characters c
ON CONFLICT (character_id, version_number) DO NOTHING;
