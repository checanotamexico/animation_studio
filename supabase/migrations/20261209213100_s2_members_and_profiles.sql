-- =============================================================================
-- AI Animation Studio — S2 · Administración de miembros y perfiles
-- Archivo: supabase/migrations/20261209000100_s2_members_and_profiles.sql
--
-- WP-2.1 (C-04, FR-001, FR-002, US-09): invitaciones, cambio de rol, suspensión
--        y reactivación; el workspace conserva siempre un PRODUCER_ADMIN activo.
-- WP-2.2 (M-03): perfiles visibles (nombre en lugar de UUID).
-- =============================================================================

-- =============================================================================
-- 0. AUDITORÍA INTERNA DESDE SQL
-- =============================================================================
-- Las RPC de gobierno registran su propio evento. La función no es invocable
-- por clientes: solo la usan otras funciones SECURITY DEFINER.

CREATE OR REPLACE FUNCTION public.write_audit_event(
  p_workspace_id UUID,
  p_action TEXT,
  p_entity_type TEXT,
  p_entity_id UUID,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.audit_logs (workspace_id, user_id, action, entity_type, entity_id, metadata, created_by)
  VALUES (p_workspace_id, auth.uid(), p_action, p_entity_type, p_entity_id, COALESCE(p_metadata, '{}'::jsonb), auth.uid());
$$;

REVOKE ALL ON FUNCTION public.write_audit_event(UUID, TEXT, TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 1. PERFILES (WP-2.2)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.profiles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 1 AND 80),
  avatar_url TEXT CHECK (avatar_url IS NULL OR avatar_url ~* '^https://'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS set_updated_at_profiles ON public.profiles;
CREATE TRIGGER set_updated_at_profiles
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE OR REPLACE FUNCTION public.default_display_name(p_email TEXT, p_meta JSONB)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT left(COALESCE(
    NULLIF(trim(p_meta ->> 'full_name'), ''),
    NULLIF(trim(p_meta ->> 'name'), ''),
    NULLIF(split_part(COALESCE(p_email, ''), '@', 1), ''),
    'Usuario'
  ), 80);
$$;

CREATE OR REPLACE FUNCTION public.sync_profile_from_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, email, display_name)
  VALUES (NEW.id, NEW.email, public.default_display_name(NEW.email, NEW.raw_user_meta_data))
  ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_from_auth_user();

DROP TRIGGER IF EXISTS on_auth_user_email_changed_profile ON auth.users;
CREATE TRIGGER on_auth_user_email_changed_profile
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_from_auth_user();

-- Usuarios existentes
INSERT INTO public.profiles (user_id, email, display_name)
SELECT u.id, u.email, public.default_display_name(u.email, u.raw_user_meta_data)
FROM auth.users u
ON CONFLICT (user_id) DO NOTHING;

-- ¿El usuario autenticado comparte algún workspace con p_user_id?
-- (incluye miembros suspendidos para que el historial siga mostrando nombres)
CREATE OR REPLACE FUNCTION public.shares_workspace_with(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members me
    JOIN public.workspace_members other ON other.workspace_id = me.workspace_id
    WHERE me.user_id = auth.uid()
      AND me.status = 'ACTIVE'
      AND other.user_id = p_user_id
  );
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profiles_select_colleague ON public.profiles;
CREATE POLICY profiles_select_colleague ON public.profiles
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.shares_workspace_with(user_id));

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Solo se editan nombre y avatar; el correo lo sincroniza el trigger.
REVOKE ALL ON TABLE public.profiles FROM anon, authenticated;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (display_name, avatar_url) ON TABLE public.profiles TO authenticated;

-- =============================================================================
-- 2. REGLA: SIEMPRE AL MENOS UN PRODUCER_ADMIN ACTIVO (WP-2.1)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.protect_last_workspace_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
          OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'No se puede mover una membresía a otro workspace o usuario.'
      USING ERRCODE = '22023';
  END IF;

  IF OLD.role <> 'PRODUCER_ADMIN' OR OLD.status <> 'ACTIVE' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.role = 'PRODUCER_ADMIN' AND NEW.status = 'ACTIVE' THEN
    RETURN NEW;
  END IF;

  -- Borrado en cascada del workspace completo: no hay nada que proteger.
  IF TG_OP = 'DELETE'
     AND NOT EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = OLD.workspace_id) THEN
    RETURN OLD;
  END IF;

  -- Serializa cambios concurrentes sobre los administradores del workspace.
  PERFORM 1 FROM public.workspaces w WHERE w.id = OLD.workspace_id FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    WHERE wm.workspace_id = OLD.workspace_id
      AND wm.id <> OLD.id
      AND wm.role = 'PRODUCER_ADMIN'
      AND wm.status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'El workspace debe conservar al menos un PRODUCER_ADMIN activo.'
      USING ERRCODE = '22023';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_last_workspace_admin ON public.workspace_members;
CREATE TRIGGER trg_protect_last_workspace_admin
  BEFORE UPDATE OR DELETE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.protect_last_workspace_admin();

-- =============================================================================
-- 3. INVITACIONES (WP-2.1)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.workspace_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  role public.workspace_role NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  invited_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspace_invitations_workspace
  ON public.workspace_invitations(workspace_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_workspace_invitations_pending_email
  ON public.workspace_invitations(workspace_id, lower(email))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

DROP TRIGGER IF EXISTS set_updated_at_workspace_invitations ON public.workspace_invitations;
CREATE TRIGGER set_updated_at_workspace_invitations
  BEFORE UPDATE ON public.workspace_invitations
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.workspace_invitations ENABLE ROW LEVEL SECURITY;

-- Solo lectura para administradores; toda escritura pasa por las RPC.
DROP POLICY IF EXISTS workspace_invitations_select_admin ON public.workspace_invitations;
CREATE POLICY workspace_invitations_select_admin ON public.workspace_invitations
  FOR SELECT TO authenticated
  USING (public.has_workspace_role(workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]));

REVOKE ALL ON TABLE public.workspace_invitations FROM anon, authenticated;
GRANT SELECT (id, workspace_id, email, role, expires_at, invited_by, accepted_at,
              accepted_by, revoked_at, created_at, updated_at)
  ON TABLE public.workspace_invitations TO authenticated;

CREATE OR REPLACE FUNCTION public.hash_invitation_token(p_token TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT encode(sha256(convert_to(COALESCE(p_token, ''), 'UTF8')), 'hex');
$$;

CREATE OR REPLACE FUNCTION public.require_workspace_admin(p_workspace_id UUID)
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
  IF NOT public.has_workspace_role(p_workspace_id, ARRAY['PRODUCER_ADMIN']::public.workspace_role[]) THEN
    RAISE EXCEPTION 'Solo un PRODUCER_ADMIN puede administrar los miembros del workspace.'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.require_workspace_admin(UUID) FROM PUBLIC, anon, authenticated;

-- 3.1 Invitar: devuelve el token en claro UNA sola vez (solo se guarda su hash).
CREATE OR REPLACE FUNCTION public.invite_member(
  p_workspace_id UUID,
  p_email TEXT,
  p_role public.workspace_role,
  p_expires_in_days INTEGER DEFAULT 7
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_token TEXT;
  v_invitation public.workspace_invitations;
BEGIN
  PERFORM public.require_workspace_admin(p_workspace_id);

  IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'Correo electrónico inválido.' USING ERRCODE = '22023';
  END IF;

  IF p_role IS NULL THEN
    RAISE EXCEPTION 'Selecciona un rol para la invitación.' USING ERRCODE = '22023';
  END IF;

  IF p_expires_in_days IS NULL OR p_expires_in_days NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'La vigencia de la invitación debe estar entre 1 y 30 días.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    JOIN auth.users u ON u.id = wm.user_id
    WHERE wm.workspace_id = p_workspace_id
      AND lower(u.email) = v_email
  ) THEN
    RAISE EXCEPTION 'Ese correo ya pertenece a un miembro del workspace (si está suspendido, reactívalo).'
      USING ERRCODE = '23505';
  END IF;

  -- Una sola invitación pendiente por correo: la nueva sustituye a la anterior.
  UPDATE public.workspace_invitations
  SET revoked_at = NOW()
  WHERE workspace_id = p_workspace_id
    AND lower(email) = v_email
    AND accepted_at IS NULL
    AND revoked_at IS NULL;

  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO public.workspace_invitations (workspace_id, email, role, token_hash, expires_at, invited_by)
  VALUES (
    p_workspace_id,
    v_email,
    p_role,
    public.hash_invitation_token(v_token),
    NOW() + make_interval(days => p_expires_in_days),
    auth.uid()
  )
  RETURNING * INTO v_invitation;

  PERFORM public.write_audit_event(
    p_workspace_id, 'MEMBER_INVITED', 'workspace_invitation', v_invitation.id,
    jsonb_build_object('email', v_email, 'role', p_role, 'expires_at', v_invitation.expires_at)
  );

  RETURN jsonb_build_object(
    'invitation_id', v_invitation.id,
    'token', v_token,
    'expires_at', v_invitation.expires_at
  );
END;
$$;

-- 3.2 Lógica común de aceptación (privada)
CREATE OR REPLACE FUNCTION public.accept_invitation_row(p_invitation_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_user_email TEXT;
  v_inv public.workspace_invitations;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para aceptar la invitación.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv FROM public.workspace_invitations WHERE id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La invitación no existe.' USING ERRCODE = '22023';
  END IF;

  IF v_inv.accepted_at IS NOT NULL THEN
    IF v_inv.accepted_by = v_user_id THEN
      RETURN jsonb_build_object('workspace_id', v_inv.workspace_id, 'role', v_inv.role, 'already_accepted', true);
    END IF;
    RAISE EXCEPTION 'La invitación ya fue utilizada.' USING ERRCODE = '22023';
  END IF;

  IF v_inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'La invitación fue revocada por un administrador.' USING ERRCODE = '22023';
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'La invitación expiró. Pide al administrador una nueva.' USING ERRCODE = '22023';
  END IF;

  SELECT lower(u.email) INTO v_user_email FROM auth.users u WHERE u.id = v_user_id;
  IF v_user_email IS DISTINCT FROM lower(v_inv.email) THEN
    RAISE EXCEPTION 'Esta invitación es para otro correo electrónico.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.workspace_members (workspace_id, user_id, role, status, created_by)
  VALUES (v_inv.workspace_id, v_user_id, v_inv.role, 'ACTIVE', v_inv.invited_by)
  ON CONFLICT (workspace_id, user_id)
  DO UPDATE SET role = EXCLUDED.role, status = 'ACTIVE';

  UPDATE public.workspace_invitations
  SET accepted_at = NOW(), accepted_by = v_user_id
  WHERE id = v_inv.id;

  PERFORM public.write_audit_event(
    v_inv.workspace_id, 'MEMBER_JOINED', 'workspace_member', v_user_id,
    jsonb_build_object('email', v_inv.email, 'role', v_inv.role, 'invitation_id', v_inv.id)
  );

  RETURN jsonb_build_object('workspace_id', v_inv.workspace_id, 'role', v_inv.role, 'already_accepted', false);
END;
$$;

REVOKE ALL ON FUNCTION public.accept_invitation_row(UUID) FROM PUBLIC, anon, authenticated;

-- 3.3 Aceptar con el token del enlace
CREATE OR REPLACE FUNCTION public.accept_invitation(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  SELECT i.id INTO v_id
  FROM public.workspace_invitations i
  WHERE i.token_hash = public.hash_invitation_token(p_token);

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'El enlace de invitación no es válido.' USING ERRCODE = '22023';
  END IF;

  RETURN public.accept_invitation_row(v_id);
END;
$$;

-- 3.4 Aceptar desde "mis invitaciones" (requiere correo confirmado)
CREATE OR REPLACE FUNCTION public.accept_invitation_by_id(p_invitation_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Confirma tu correo electrónico o usa el enlace de la invitación.'
      USING ERRCODE = '42501';
  END IF;

  RETURN public.accept_invitation_row(p_invitation_id);
END;
$$;

-- 3.5 Vista previa del enlace de invitación
CREATE OR REPLACE FUNCTION public.get_invitation(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.workspace_invitations;
  v_workspace_name TEXT;
  v_user_email TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM public.workspace_invitations i
  WHERE i.token_hash = public.hash_invitation_token(p_token);

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'INVALID');
  END IF;

  SELECT w.name INTO v_workspace_name FROM public.workspaces w WHERE w.id = v_inv.workspace_id;
  SELECT lower(u.email) INTO v_user_email FROM auth.users u WHERE u.id = auth.uid();

  RETURN jsonb_build_object(
    'status', CASE
      WHEN v_inv.accepted_at IS NOT NULL THEN 'ACCEPTED'
      WHEN v_inv.revoked_at IS NOT NULL THEN 'REVOKED'
      WHEN v_inv.expires_at <= NOW() THEN 'EXPIRED'
      ELSE 'PENDING'
    END,
    'workspace_id', v_inv.workspace_id,
    'workspace_name', v_workspace_name,
    'role', v_inv.role,
    'email', v_inv.email,
    'email_matches', v_user_email = lower(v_inv.email),
    'expires_at', v_inv.expires_at
  );
END;
$$;

-- 3.6 Invitaciones pendientes para el correo del usuario autenticado
CREATE OR REPLACE FUNCTION public.my_pending_invitations()
RETURNS TABLE (
  invitation_id UUID,
  workspace_id UUID,
  workspace_name TEXT,
  role public.workspace_role,
  invitation_expires_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT i.id, i.workspace_id, w.name, i.role, i.expires_at
  FROM public.workspace_invitations i
  JOIN public.workspaces w ON w.id = i.workspace_id
  JOIN auth.users u ON u.id = auth.uid()
  WHERE lower(i.email) = lower(u.email)
    AND i.accepted_at IS NULL
    AND i.revoked_at IS NULL
    AND i.expires_at > NOW()
  ORDER BY i.created_at DESC;
$$;

-- 3.7 Revocar
CREATE OR REPLACE FUNCTION public.revoke_invitation(p_invitation_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.workspace_invitations;
BEGIN
  SELECT * INTO v_inv FROM public.workspace_invitations WHERE id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La invitación no existe.' USING ERRCODE = '22023';
  END IF;

  PERFORM public.require_workspace_admin(v_inv.workspace_id);

  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'La invitación ya fue aceptada; suspende al miembro si es necesario.' USING ERRCODE = '22023';
  END IF;

  IF v_inv.revoked_at IS NULL THEN
    UPDATE public.workspace_invitations SET revoked_at = NOW() WHERE id = v_inv.id;
    PERFORM public.write_audit_event(
      v_inv.workspace_id, 'MEMBER_INVITATION_REVOKED', 'workspace_invitation', v_inv.id,
      jsonb_build_object('email', v_inv.email, 'role', v_inv.role)
    );
  END IF;
END;
$$;

-- =============================================================================
-- 4. CAMBIO DE ROL Y ESTADO DE MIEMBROS (WP-2.1)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.change_member_role(
  p_member_id UUID,
  p_role public.workspace_role
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.workspace_members;
BEGIN
  SELECT * INTO v_member FROM public.workspace_members WHERE id = p_member_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Miembro no encontrado.' USING ERRCODE = '22023';
  END IF;

  PERFORM public.require_workspace_admin(v_member.workspace_id);

  IF p_role IS NULL THEN
    RAISE EXCEPTION 'Selecciona un rol.' USING ERRCODE = '22023';
  END IF;

  IF v_member.role = p_role THEN
    RETURN;
  END IF;

  UPDATE public.workspace_members SET role = p_role WHERE id = v_member.id;

  PERFORM public.write_audit_event(
    v_member.workspace_id, 'MEMBER_ROLE_CHANGED', 'workspace_member', v_member.user_id,
    jsonb_build_object('previous_role', v_member.role, 'new_role', p_role)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_member_status(
  p_member_id UUID,
  p_status public.member_status
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.workspace_members;
BEGIN
  SELECT * INTO v_member FROM public.workspace_members WHERE id = p_member_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Miembro no encontrado.' USING ERRCODE = '22023';
  END IF;

  PERFORM public.require_workspace_admin(v_member.workspace_id);

  IF p_status IS NULL OR p_status NOT IN ('ACTIVE', 'SUSPENDED') THEN
    RAISE EXCEPTION 'Estado inválido: usa ACTIVE o SUSPENDED.' USING ERRCODE = '22023';
  END IF;

  IF v_member.status = p_status THEN
    RETURN;
  END IF;

  UPDATE public.workspace_members SET status = p_status WHERE id = v_member.id;

  PERFORM public.write_audit_event(
    v_member.workspace_id,
    CASE WHEN p_status = 'SUSPENDED' THEN 'MEMBER_SUSPENDED' ELSE 'MEMBER_REACTIVATED' END,
    'workspace_member', v_member.user_id,
    jsonb_build_object('previous_status', v_member.status, 'new_status', p_status, 'role', v_member.role)
  );
END;
$$;

-- =============================================================================
-- 5. PRIVILEGIOS DE FUNCIONES
-- =============================================================================

REVOKE ALL ON FUNCTION public.invite_member(UUID, TEXT, public.workspace_role, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_invitation(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_invitation_by_id(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_invitation(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_pending_invitations() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_invitation(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.change_member_role(UUID, public.workspace_role) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_member_status(UUID, public.member_status) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shares_workspace_with(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.invite_member(UUID, TEXT, public.workspace_role, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_invitation(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_invitation_by_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_invitation(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_pending_invitations() TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_invitation(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.change_member_role(UUID, public.workspace_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_member_status(UUID, public.member_status) TO authenticated;
GRANT EXECUTE ON FUNCTION public.shares_workspace_with(UUID) TO authenticated;
