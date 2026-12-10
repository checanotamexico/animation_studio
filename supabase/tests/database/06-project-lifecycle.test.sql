-- WP-2.3 (A-02, FR-003): ciclo de vida, duplicado y equipo del proyecto.
begin;
select plan(13);

-- Un activo aprobado en el proyecto piloto (para verificar la copia)
select tests.authenticate_as('director@studio.test');
update public.assets set status = 'IN_REVIEW' where id = '50000000-0000-4000-a000-000000000001';
select public.approve_asset_version('50000000-0000-4000-a000-000000000001');

select tests.authenticate_as('productor@studio.test');

-- Transiciones
select throws_ok(
  $$ update public.projects set status = 'DRAFT' where id = '20000000-0000-4000-a000-000000000001' $$,
  '22023', null,
  'ACTIVE → DRAFT no está permitido'
);
select throws_ok(
  $$ update public.projects set status = 'ARCHIVED' where id = '20000000-0000-4000-a000-000000000001' $$,
  '22023', null,
  'no se archiva un proyecto activo sin cerrarlo'
);
select lives_ok(
  $$ update public.projects set status = 'PAUSED' where id = '20000000-0000-4000-a000-000000000001' $$,
  'ACTIVE → PAUSED'
);
select lives_ok(
  $$ update public.projects set status = 'CLOSED' where id = '20000000-0000-4000-a000-000000000001' $$,
  'PAUSED → CLOSED'
);
select throws_ok(
  $$ insert into public.projects (workspace_id, title, format, style, status)
     values ('10000000-0000-4000-a000-000000000001', 'Atajo', 'Corto', '2D', 'ACTIVE') $$,
  '22023', null,
  'un proyecto nuevo no puede nacer ACTIVE'
);

-- Duplicar
select set_config(
  'tests.copy_id',
  public.duplicate_project('20000000-0000-4000-a000-000000000001', 'Michinoticiero T2')::text,
  true
);
select is(
  (select status::text from public.projects where id = current_setting('tests.copy_id')::uuid),
  'DRAFT',
  'la copia nace en DRAFT'
);
select is(
  (select count(*)::int from public.characters where project_id = current_setting('tests.copy_id')::uuid),
  2,
  'se copian los personajes'
);
select is(
  (select count(*)::int from public.assets where project_id = current_setting('tests.copy_id')::uuid),
  1,
  'solo se copian los activos aprobados'
);
select is(
  (select c.name from public.assets a join public.characters c on c.id = a.character_id
    where a.project_id = current_setting('tests.copy_id')::uuid),
  'Michi Conductor',
  'el activo copiado apunta al personaje copiado'
);
select ok(
  exists(select 1 from public.audit_logs where action = 'PROJECT_DUPLICATED'
         and entity_id = current_setting('tests.copy_id')::uuid),
  'el duplicado queda auditado'
);

select tests.authenticate_as('director@studio.test');
select throws_ok(
  $$ select public.duplicate_project('20000000-0000-4000-a000-000000000001') $$,
  '42501', null,
  'solo un PRODUCER_ADMIN duplica proyectos'
);

-- Equipo
select lives_ok(
  $$ insert into public.project_members (project_id, user_id, responsibility)
     values ('20000000-0000-4000-a000-000000000001', tests.user_id('animador@studio.test'), 'Animación 3D') $$,
  'el director asigna un miembro del workspace al proyecto'
);
select throws_ok(
  $$ insert into public.project_members (project_id, user_id)
     values ('20000000-0000-4000-a000-000000000001', tests.user_id('externo@otro-estudio.test')) $$,
  '22023', null,
  'no se puede asignar a alguien de otro workspace'
);

select tests.clear_authentication();
select * from finish();
rollback;
