-- Aislamiento entre workspaces (NFR-003) y acceso anónimo.
begin;
select plan(8);

-- Miembro del workspace demo
select tests.authenticate_as('productor@studio.test');

select is(
  (select count(*)::int from public.workspaces),
  1,
  'el productor solo ve su workspace'
);
select is(
  (select title from public.projects where id = '20000000-0000-4000-a000-000000000001'),
  'El Michinoticiero',
  'el productor ve el proyecto piloto'
);

-- Usuario de otro workspace
select tests.authenticate_as('externo@otro-estudio.test');

select is(
  (select count(*)::int from public.projects where id = '20000000-0000-4000-a000-000000000001'),
  0,
  'un usuario externo no ve proyectos de otro workspace'
);
select is(
  (select count(*)::int from public.scenes),
  0,
  'un usuario externo no ve escenas de otro workspace'
);
select is(
  (select count(*)::int from public.assets),
  0,
  'un usuario externo no ve activos de otro workspace'
);
select throws_ok(
  $$ insert into public.projects (workspace_id, title, format, style)
     values ('10000000-0000-4000-a000-000000000001', 'Intruso', 'Corto', 'Plano') $$,
  '42501',
  null,
  'un usuario externo no puede crear proyectos en otro workspace'
);
select is_empty(
  $$ update public.episodes set title = 'Hackeado'
     where id = '30000000-0000-4000-a000-000000000001' returning id $$,
  'un usuario externo no puede modificar episodios de otro workspace'
);

-- Visitante anónimo: Supabase concede privilegios de tabla a `anon` por
-- defecto; la protección efectiva es RLS (todas las políticas son TO authenticated).
select tests.authenticate_as_anon();
select is(
  (select count(*)::int from public.projects),
  0,
  'el rol anon no ve proyectos'
);

select tests.clear_authentication();
select * from finish();
rollback;
