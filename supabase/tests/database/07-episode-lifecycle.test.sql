-- WP-2.4 (A-03, FR-004, FR-006): transiciones del episodio y plan de escenas.
begin;
select plan(14);

select tests.authenticate_as('guionista@studio.test');

select throws_ok(
  $$ insert into public.episodes (project_id, number, title, status)
     values ('20000000-0000-4000-a000-000000000001', 2, 'Atajo', 'IN_PRODUCTION') $$,
  '42501', null,
  'un episodio nuevo no puede nacer fuera de DRAFT'
);
select throws_ok(
  $$ update public.episodes set status = 'IN_PRODUCTION' where id = '30000000-0000-4000-a000-000000000001' $$,
  '22023', null,
  'no se pueden saltar etapas (DRAFT → IN_PRODUCTION)'
);
select lives_ok(
  $$ update public.episodes set status = 'IN_PREP', format = 'Vertical 9:16'
     where id = '30000000-0000-4000-a000-000000000001' $$,
  'DRAFT → IN_PREP y edición del formato'
);
select throws_ok(
  $$ update public.episodes set status = 'IN_PRODUCTION' where id = '30000000-0000-4000-a000-000000000001' $$,
  '22023', null,
  'no se pasa a IN_PRODUCTION sin plan de escenas aprobado'
);
select throws_ok(
  $$ select public.review_scene_plan('30000000-0000-4000-a000-000000000001', 'APPROVED') $$,
  '42501', null,
  'un guionista no aprueba el plan de escenas'
);

select tests.authenticate_as('editor@studio.test');
select is_empty(
  $$ update public.episodes set status = 'DRAFT' where id = '30000000-0000-4000-a000-000000000001' returning id $$,
  'un editor no cambia la etapa del episodio (RLS de S1 no le da UPDATE)'
);

select tests.authenticate_as('director@studio.test');
select throws_ok(
  $$ select public.review_scene_plan('30000000-0000-4000-a000-000000000001', 'CHANGES_REQUESTED', '') $$,
  '22023', null,
  'pedir cambios al plan exige comentario'
);
select lives_ok(
  $$ select public.review_scene_plan('30000000-0000-4000-a000-000000000001', 'APPROVED', 'Plan listo') $$,
  'el director aprueba el plan de escenas'
);
select is(
  (public.check_episode_quality_gates('30000000-0000-4000-a000-000000000001') ->> 'scene_plan_approved')::boolean,
  true,
  'las puertas de calidad reportan el plan aprobado'
);

select tests.authenticate_as('guionista@studio.test');
select lives_ok(
  $$ update public.episodes set status = 'IN_PRODUCTION' where id = '30000000-0000-4000-a000-000000000001' $$,
  'con plan aprobado, IN_PREP → IN_PRODUCTION'
);
select lives_ok(
  $$ update public.episodes set status = 'IN_PREP' where id = '30000000-0000-4000-a000-000000000001' $$,
  'se puede retroceder una etapa'
);

-- Episodio aprobado: contenido bloqueado y EXPORTED solo con exportación aprobada
select tests.clear_authentication();
alter table public.episodes disable trigger trg_enforce_episode_lifecycle;
update public.episodes set status = 'APPROVED' where id = '30000000-0000-4000-a000-000000000001';
alter table public.episodes enable trigger trg_enforce_episode_lifecycle;

select tests.authenticate_as('director@studio.test');
select throws_ok(
  $$ update public.episodes set title = 'Otro título' where id = '30000000-0000-4000-a000-000000000001' $$,
  '22023', null,
  'un episodio APPROVED no se edita'
);
select throws_ok(
  $$ update public.episodes set status = 'EXPORTED' where id = '30000000-0000-4000-a000-000000000001' $$,
  '22023', null,
  'EXPORTED exige una exportación aprobada'
);
select lives_ok(
  $$ update public.episodes set status = 'IN_REVIEW' where id = '30000000-0000-4000-a000-000000000001' $$,
  'un aprobador puede reabrir un episodio aprobado (APPROVED → IN_REVIEW)'
);

select tests.clear_authentication();
select * from finish();
rollback;
