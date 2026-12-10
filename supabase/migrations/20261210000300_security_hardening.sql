-- 20261210000300_security_hardening.sql
-- Endurecimiento a partir del revisor de seguridad de Supabase:
--   1. pg_net sale del esquema public (no es reubicable: se reinstala en extensions).
--   2. Las funciones de trigger no se pueden invocar por la API (/rest/v1/rpc).
--      Los triggers siguen disparándose: Postgres solo revisa EXECUTE al crearlos.
--   3. Las funciones auxiliares de RLS dejan de ser ejecutables por anon.
--   4. search_path fijo en las funciones que no lo tenían.

-- 1. pg_net en extensions. Sus objetos viven en el esquema net, así que
--    generation_internal.trigger_worker() (net.http_post) no cambia.
do $$
begin
  if exists (
    select 1 from pg_extension
    where extname = 'pg_net' and extnamespace = 'public'::regnamespace
  ) then
    drop extension pg_net;
    create extension pg_net with schema extensions;
  end if;
end
$$;

-- 2. Funciones de trigger: fuera de la API para todos los roles de cliente.
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end
$$;

-- 3. Auxiliares de RLS: solo usuarios autenticados (y service_role).
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'asset_workspace_id', 'episode_workspace_id', 'project_workspace_id',
        'scene_workspace_id', 'has_workspace_role', 'is_active_workspace_member'
      )
  loop
    execute format('grant execute on function %s to authenticated, service_role', f);
    execute format('revoke execute on function %s from public, anon', f);
  end loop;
end
$$;

-- 4. search_path fijo (pg_catalog siempre se busca primero).
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'storage_object_workspace_id', 'handle_updated_at', 'default_display_name',
        'hash_invitation_token', 'project_status_transition_allowed',
        'normalize_review_comment', 'episode_status_rank',
        'episode_status_transition_allowed', 'export_status_transition_allowed'
      )
      and not exists (
        select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'
      )
  loop
    execute format('alter function %s set search_path = public', f);
  end loop;
end
$$;
