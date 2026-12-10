-- Estructura base: tablas del dominio, RLS activo, enums y bucket privado.
begin;
select plan(21);

select has_table('public', t, format('existe la tabla public.%s', t))
from unnest(array[
  'workspaces', 'workspace_members', 'projects', 'episodes', 'scenes', 'shots',
  'characters', 'assets', 'scene_asset_links', 'generation_tasks', 'reviews',
  'audit_logs', 'scripts', 'prompt_templates', 'exports'
]) as t;

select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0,
  'todas las tablas de public tienen RLS habilitado (NFR-003)'
);

select enum_has_labels(
  'public', 'workspace_role',
  array['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'WRITER', 'CHARACTER_DESIGNER',
        'ANIMATOR_3D', 'EDITOR', 'QA_REVIEWER'],
  'los 7 roles del PRD (§3) existen'
);

select has_function('public', 'check_episode_quality_gates', array['uuid'],
  'existe la evaluación de puertas de calidad (FR-022)');

select is(
  (select public from storage.buckets where id = 'studio-assets'),
  false,
  'el bucket studio-assets es privado'
);

select is(
  (select count(*)::int from public.workspace_members
    where workspace_id = '10000000-0000-4000-a000-000000000001'),
  7,
  'el seed crea un miembro por cada rol en el workspace demo'
);

select is(
  (select count(*)::int from public.scenes
    where episode_id = '30000000-0000-4000-a000-000000000001'),
  3,
  'el seed crea 3 escenas en el episodio piloto'
);

select * from finish();
rollback;
