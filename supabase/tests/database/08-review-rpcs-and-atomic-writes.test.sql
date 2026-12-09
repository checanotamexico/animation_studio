-- WP-2.5 (A-04, FR-020) y WP-2.6 (M-07, M-08): solicitud de cambios,
-- aprobaciones transaccionales y escrituras atómicas.
begin;
select plan(19);

-- ---------------------------------------------------------------------------
-- Activos
-- ---------------------------------------------------------------------------
select tests.authenticate_as('director@studio.test');
select throws_ok(
  $$ select public.approve_asset_version('50000000-0000-4000-a000-000000000002') $$,
  '22023', null,
  'no se aprueba un activo en DRAFT'
);

select tests.authenticate_as('disenador@studio.test');
update public.assets set status = 'IN_REVIEW' where id = '50000000-0000-4000-a000-000000000002';

select tests.authenticate_as('qa@studio.test');
select throws_ok(
  $$ select public.request_asset_changes('50000000-0000-4000-a000-000000000002', ' ') $$,
  '22023', null,
  'solicitar cambios exige comentario'
);
select lives_ok(
  $$ select public.request_asset_changes('50000000-0000-4000-a000-000000000002', 'El lazo debe ser rosa') $$,
  'QA solicita cambios sobre un activo en revisión'
);
select is(
  (select status::text from public.assets where id = '50000000-0000-4000-a000-000000000002'),
  'DRAFT',
  'el activo regresa a DRAFT'
);
select is(
  (select decision::text from public.reviews
    where target_type = 'ASSET' and target_id = '50000000-0000-4000-a000-000000000002'),
  'CHANGES_REQUESTED',
  'la solicitud queda registrada en reviews'
);

-- Nueva versión con numeración atómica y obsolescencia opcional
select tests.authenticate_as('disenador@studio.test');
select is(
  (public.create_asset_version('51000000-0000-4000-a000-000000000002', 'ruta/v2.png', 'image/png', '{}'::jsonb)).version_number,
  2,
  'create_asset_version calcula la siguiente versión'
);

select tests.authenticate_as('productor@studio.test');
update public.workspaces
   set settings = settings || '{"obsolete_previous_asset_on_approve": true}'::jsonb
 where id = '10000000-0000-4000-a000-000000000001';

select tests.authenticate_as('director@studio.test');
update public.assets set status = 'IN_REVIEW' where asset_group_id = '51000000-0000-4000-a000-000000000002';
select public.approve_asset_version('50000000-0000-4000-a000-000000000002');
select is(
  (public.approve_asset_version(
     (select id from public.assets where asset_group_id = '51000000-0000-4000-a000-000000000002' and version_number = 2)
   ) ->> 'obsoleted_versions')::int,
  1,
  'con la opción activa, aprobar v2 marca v1 como OBSOLETE'
);
select is(
  (select status::text from public.assets where id = '50000000-0000-4000-a000-000000000002'),
  'OBSOLETE',
  'v1 quedó OBSOLETE'
);

-- ---------------------------------------------------------------------------
-- Guiones
-- ---------------------------------------------------------------------------
select tests.authenticate_as('guionista@studio.test');
select is(
  (public.create_script_version('30000000-0000-4000-a000-000000000001', 'Guion piloto', 'INT. SET')).version_number,
  1,
  'primera versión de guion'
);
select is(
  (public.create_script_version('30000000-0000-4000-a000-000000000001', 'Guion piloto', 'INT. SET — v2')).version_number,
  2,
  'segunda versión de guion'
);
update public.scripts set status = 'IN_REVIEW' where episode_id = '30000000-0000-4000-a000-000000000001';

select throws_ok(
  $$ select public.approve_script_version(
       (select id from public.scripts where episode_id = '30000000-0000-4000-a000-000000000001' and version_number = 1)) $$,
  '42501', null,
  'un guionista no aprueba guiones'
);

select tests.authenticate_as('director@studio.test');
select public.approve_script_version(
  (select id from public.scripts where episode_id = '30000000-0000-4000-a000-000000000001' and version_number = 1));
select lives_ok(
  $$ select public.request_script_changes(
       (select id from public.scripts where episode_id = '30000000-0000-4000-a000-000000000001' and version_number = 2),
       'Falta el remate final') $$,
  'el director solicita cambios a v2'
);
select is(
  (select status::text from public.scripts where episode_id = '30000000-0000-4000-a000-000000000001' and version_number = 2),
  'DRAFT',
  'v2 regresa a DRAFT'
);

select tests.authenticate_as('guionista@studio.test');
update public.scripts set status = 'IN_REVIEW'
 where episode_id = '30000000-0000-4000-a000-000000000001' and version_number = 2;
select tests.authenticate_as('director@studio.test');
select public.approve_script_version(
  (select id from public.scripts where episode_id = '30000000-0000-4000-a000-000000000001' and version_number = 2));
select is(
  (select array_agg(status::text order by version_number) from public.scripts
    where episode_id = '30000000-0000-4000-a000-000000000001'),
  array['OBSOLETE', 'APPROVED'],
  'al aprobar v2, la v1 aprobada pasa a OBSOLETE en la misma transacción'
);
select throws_ok(
  $$ insert into public.scripts (episode_id, version_number, title, content, status)
     values ('30000000-0000-4000-a000-000000000001', 9, 'Atajo', 'x', 'APPROVED') $$,
  '22023', null,
  'no se inserta un guion directamente APPROVED'
);

-- ---------------------------------------------------------------------------
-- Reordenamiento atómico de escenas
-- ---------------------------------------------------------------------------
select tests.authenticate_as('animador@studio.test');
select lives_ok(
  $$ select public.reorder_scenes('30000000-0000-4000-a000-000000000001', array[
       '60000000-0000-4000-a000-000000000003',
       '60000000-0000-4000-a000-000000000001',
       '60000000-0000-4000-a000-000000000002']::uuid[]) $$,
  'reorder_scenes aplica el nuevo orden'
);
select is(
  (select array_agg(id::text order by order_index) from public.scenes
    where episode_id = '30000000-0000-4000-a000-000000000001'),
  array['60000000-0000-4000-a000-000000000003',
        '60000000-0000-4000-a000-000000000001',
        '60000000-0000-4000-a000-000000000002'],
  'el orden quedó 3, 1, 2'
);
select throws_ok(
  $$ select public.reorder_scenes('30000000-0000-4000-a000-000000000001', array[
       '60000000-0000-4000-a000-000000000003',
       '60000000-0000-4000-a000-000000000003',
       '60000000-0000-4000-a000-000000000002']::uuid[]) $$,
  '22023', null,
  'un orden con escenas repetidas o faltantes se rechaza'
);
select throws_ok(
  $$ insert into public.assets (project_id, type, uri, name, status)
     values ('20000000-0000-4000-a000-000000000001', 'PROP', 'x.png', 'Atajo', 'APPROVED') $$,
  '42501', null,
  'un rol sin aprobación no inserta activos APPROVED'
);

select tests.clear_authentication();
select * from finish();
rollback;
