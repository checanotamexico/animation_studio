-- Protecciones existentes que no deben retroceder:
-- puertas de calidad del episodio (FR-022, AC-08) e inmutabilidad de versiones aprobadas (FR-011).
begin;
select plan(8);

-- Puertas de calidad
select tests.authenticate_as('director@studio.test');

select is(
  (public.check_episode_quality_gates('30000000-0000-4000-a000-000000000001') ->> 'can_approve')::boolean,
  false,
  'el episodio piloto aún no cumple las puertas de calidad'
);
select throws_ok(
  $$ update public.episodes set status = 'APPROVED'
     where id = '30000000-0000-4000-a000-000000000001' $$,
  '22023',
  null,
  'no se puede aprobar un episodio con escenas sin aprobar'
);

select tests.authenticate_as('guionista@studio.test');
select throws_ok(
  $$ update public.episodes set status = 'APPROVED'
     where id = '30000000-0000-4000-a000-000000000001' $$,
  '42501',
  null,
  'un guionista no puede aprobar episodios'
);

-- Aprobación e inmutabilidad de activos
select tests.authenticate_as('disenador@studio.test');
select throws_ok(
  $$ update public.assets set status = 'APPROVED'
     where id = '50000000-0000-4000-a000-000000000001' $$,
  '42501',
  null,
  'un diseñador no puede aprobar activos'
);

select tests.authenticate_as('director@studio.test');
update public.assets set status = 'IN_REVIEW'
 where id = '50000000-0000-4000-a000-000000000001';
select lives_ok(
  $$ update public.assets set status = 'APPROVED'
     where id = '50000000-0000-4000-a000-000000000001' $$,
  'el director puede aprobar un activo en revisión'
);
select is(
  (select is_approved from public.assets where id = '50000000-0000-4000-a000-000000000001'),
  true,
  'is_approved se sincroniza con el estado APPROVED'
);
select throws_ok(
  $$ update public.assets set uri = 'otro/archivo.png'
     where id = '50000000-0000-4000-a000-000000000001' $$,
  '22023',
  null,
  'la URI de una versión aprobada es inmutable'
);
select throws_ok(
  $$ delete from public.assets where id = '50000000-0000-4000-a000-000000000001' $$,
  '22023',
  null,
  'una versión aprobada no se puede eliminar'
);

select tests.clear_authentication();
select * from finish();
rollback;
