-- =============================================================================
-- AI Animation Studio — Patch de Privilegios SQL para rol `authenticated`
-- Archivo: supabase/migrations/20261101000100_grant_authenticated_privileges.sql
--
-- Proyectos recientes de Supabase (con claves sb_publishable_) no otorgan
-- privilegios por defecto en tablas nuevas de `public` al rol `authenticated`.
-- Sin estos GRANT, PostgreSQL devuelve `42501: permission denied for table ...`
-- antes de evaluar las políticas RLS.
-- =============================================================================

GRANT USAGE ON SCHEMA public TO authenticated;

-- Tablas con acceso CRUD controlado por RLS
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

-- audit_logs es inmutable (append-only): solo SELECT e INSERT
GRANT SELECT, INSERT ON TABLE public.audit_logs TO authenticated;

-- Funciones helper de seguridad usadas por RLS y onboarding
GRANT EXECUTE ON FUNCTION public.is_active_workspace_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_workspace_role(UUID, public.workspace_role[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.project_workspace_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.episode_workspace_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.scene_workspace_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.asset_workspace_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_workspace_with_admin(TEXT, TEXT, JSONB) TO authenticated;

-- Permite que cada usuario siempre pueda leer su propia membresía en workspace_members
DROP POLICY IF EXISTS workspace_members_select_member ON public.workspace_members;
CREATE POLICY workspace_members_select_member ON public.workspace_members
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_active_workspace_member(workspace_id)
  );
