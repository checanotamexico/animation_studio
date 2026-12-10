-- Endurecimiento: pg_net fuera de public, triggers fuera de la API y
-- auxiliares de RLS sin acceso anónimo.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

select is((select extnamespace::regnamespace::text from pg_extension where extname = 'pg_net'),
  'extensions', 'pg_net vive en el esquema extensions');

select is((
  select count(*)::int from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.prorettype = 'trigger'::regtype
    and (has_function_privilege('anon', p.oid, 'execute')
         or has_function_privilege('authenticated', p.oid, 'execute'))
), 0, 'Ninguna función de trigger es invocable por anon o authenticated');

select is((
  select count(*)::int from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('asset_workspace_id', 'episode_workspace_id', 'project_workspace_id',
                      'scene_workspace_id', 'has_workspace_role', 'is_active_workspace_member')
    and has_function_privilege('anon', p.oid, 'execute')
), 0, 'anon no ejecuta las auxiliares de RLS');

select ok(has_function_privilege('authenticated',
  'public.has_workspace_role(uuid, public.workspace_role[])', 'execute'),
  'authenticated conserva has_workspace_role para las políticas RLS');

select is((
  select count(*)::int from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('storage_object_workspace_id', 'handle_updated_at', 'default_display_name',
                      'hash_invitation_token', 'project_status_transition_allowed',
                      'normalize_review_comment', 'episode_status_rank',
                      'episode_status_transition_allowed', 'export_status_transition_allowed')
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
), 0, 'Las funciones señaladas tienen search_path fijo');

-- Que los triggers sigan disparándose para usuarios sin EXECUTE lo cubren
-- las pruebas 03, 07, 08 y 10, que ejecutan como authenticated.

select * from finish();
rollback;
