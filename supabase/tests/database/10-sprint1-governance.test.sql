begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'writer@e1.invalid'),
  ('10000000-0000-4000-8000-000000000002', 'qa@e1.invalid'),
  ('10000000-0000-4000-8000-000000000003', 'director@e1.invalid'),
  ('10000000-0000-4000-8000-000000000004', 'editor@e1.invalid'),
  ('10000000-0000-4000-8000-000000000005', 'external@e1.invalid');
insert into workspaces (id, name) values ('20000000-0000-4000-8000-000000000001', 'Sprint E1');
insert into workspace_members (workspace_id, user_id, role) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'WRITER'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'QA_REVIEWER'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'CREATIVE_DIRECTOR'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', 'EDITOR');
insert into projects (id, workspace_id, title, format, style)
values ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Prueba', '2D', 'Prueba');
insert into episodes (id, project_id, number, title)
values ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 1, 'Episodio');
insert into scenes (id, episode_id, order_index)
values ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 1);
insert into storage.objects (bucket_id, name, owner_id)
values ('studio-assets', '20000000-0000-4000-8000-000000000001/approved.png', '10000000-0000-4000-8000-000000000003');
insert into assets (id, project_id, type, uri, name)
values ('60000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'PROP',
        '20000000-0000-4000-8000-000000000001/approved.png', 'Accesorio');
-- S2: solo se aprueba un activo que está en revisión.
update assets set status = 'IN_REVIEW' where id = '60000000-0000-4000-8000-000000000001';
insert into generation_tasks (id, workspace_id, scene_id, provider, model, prompt)
values ('70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        '50000000-0000-4000-8000-000000000001', 'mock', 'mock', 'Fixture');

set local role service_role;
update generation_tasks set status = 'COMPLETED' where id = '70000000-0000-4000-8000-000000000001';
reset role;
select is((select metadata->>'actor' from audit_logs
  where entity_id = '70000000-0000-4000-8000-000000000001' and action = 'UPDATE'),
  'system', 'El worker queda registrado como system');

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
select is_empty($$delete from episodes
  where id = '40000000-0000-4000-8000-000000000001' returning id$$, 'QA no borra episodios');
select throws_ok($$select submit_scene_review('50000000-0000-4000-8000-000000000001',
  null, 'APPROVED', 'INFO', null)$$, '42501', null, 'QA no aprueba escenas');
select lives_ok($$select submit_scene_review('50000000-0000-4000-8000-000000000001',
  null, 'QA_RECOMMENDED', 'INFO', 'Recomendada')$$, 'QA recomienda aprobar');
select is((select status::text from scenes where id = '50000000-0000-4000-8000-000000000001'),
  'DRAFT', 'Recomendar no cambia el estado');
select lives_ok($$select submit_scene_review('50000000-0000-4000-8000-000000000001',
  null, 'COMMENTED', 'CRITICAL', 'Defecto crítico')$$, 'QA registra defectos');
select throws_ok($$update reviews set comments = 'alterado' where severity = 'CRITICAL'$$,
  '42501', null, 'QA no modifica las columnas de la revisión');

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
select throws_ok($$update scenes set status = 'APPROVED' where id = '50000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'Guion no aprueba mediante UPDATE de escena');
select throws_ok($$insert into episodes (project_id, number, title, status)
  values ('30000000-0000-4000-8000-000000000001', 2, 'Inválido', 'EXPORTED')$$,
  '42501', null, 'Un episodio no puede nacer exportado');
select is_empty($$update assets set status = 'OBSOLETE'
  where id = '60000000-0000-4000-8000-000000000001' returning id$$, 'Guion no marca activos obsoletos');
select throws_ok($$insert into reviews (workspace_id, target_type, target_id, reviewer_id, decision, created_by)
  values ('20000000-0000-4000-8000-000000000001', 'SCENE', '50000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000003', 'APPROVED', '10000000-0000-4000-8000-000000000003')$$,
  '42501', null, 'Un miembro no puede registrar una aprobación ajena');
select is_empty($$update reviews set is_resolved = true where severity = 'CRITICAL' returning id$$,
  'Guion no resuelve un defecto crítico');
select throws_ok($$insert into audit_logs (workspace_id, action, entity_type, entity_id)
  values ('20000000-0000-4000-8000-000000000001', 'INSERT', 'scenes', '50000000-0000-4000-8000-000000000001')$$,
  '42501', null, 'Ningún miembro escribe auditoría directamente');
select throws_ok($$update generation_tasks set status = 'FAILED' where id = '70000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'Las tareas se actualizan por el worker');

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000005';
select throws_ok($$select check_episode_quality_gates('40000000-0000-4000-8000-000000000001')$$,
  '42501', null, 'Las puertas de calidad exigen membresía');

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000004';
select throws_ok($$update assets set status = 'OBSOLETE' where id = '60000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'Un editor de activos tampoco puede marcarlos obsoletos');

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000003';
select lives_ok($$update assets set status = 'APPROVED' where id = '60000000-0000-4000-8000-000000000001'$$,
  'Dirección puede aprobar el activo');
select is_empty($$update storage.objects set metadata = '{"overwrite":true}'
  where bucket_id = 'studio-assets' and name = '20000000-0000-4000-8000-000000000001/approved.png' returning id$$,
  'Ni un aprobador puede sobrescribir objetos');
select throws_ok($$delete from storage.objects
  where bucket_id = 'studio-assets' and name = '20000000-0000-4000-8000-000000000001/approved.png'$$,
  '42501', null, 'El objeto de un activo aprobado no se elimina');
select throws_ok($$select submit_scene_review('50000000-0000-4000-8000-000000000001',
  null, 'APPROVED', 'INFO', null)$$, '22023', null, 'Un defecto crítico bloquea aprobación');
select lives_ok($$update reviews set is_resolved = true where severity = 'CRITICAL'$$,
  'Dirección puede cerrar un defecto');
select ok((select resolved_by = auth.uid() and resolved_at is not null
  from reviews where severity = 'CRITICAL'), 'El cierre registra el actor y la hora');
select lives_ok($$select submit_scene_review('50000000-0000-4000-8000-000000000001',
  '70000000-0000-4000-8000-000000000001', 'APPROVED', 'INFO', 'Toma final')$$,
  'Dirección aprueba la escena por la RPC');
select ok((select status = 'APPROVED' and approved_task_id = '70000000-0000-4000-8000-000000000001'
  from scenes where id = '50000000-0000-4000-8000-000000000001'), 'La escena apunta a la toma aprobada');
select is((select count(*) from reviews where decision = 'APPROVED'
  and target_id = '50000000-0000-4000-8000-000000000001'), 1::bigint, 'Se registra una revisión de aprobación');
select is((select count(*) from audit_logs where entity_id = '50000000-0000-4000-8000-000000000001'
  and metadata #>> '{changes,status,new}' = 'APPROVED' and metadata->>'comments' = 'Toma final'),
  1::bigint, 'La transición genera un evento con el comentario de revisión');

insert into storage.objects (bucket_id, name, owner_id)
values ('studio-assets', '20000000-0000-4000-8000-000000000001/exports/40000000-0000-4000-8000-000000000001/v1/master-16x9.mp4', auth.uid()::text);
-- S2 obliga a recorrer el ciclo del episodio; aquí solo se prepara el estado.
reset role;
alter table episodes disable trigger trg_enforce_episode_lifecycle;
update episodes set status = 'APPROVED' where id = '40000000-0000-4000-8000-000000000001';
alter table episodes enable trigger trg_enforce_episode_lifecycle;
set local role authenticated;
-- S4 reemplazó stage_episode_export: la exportación nace PENDING y solo llega a
-- VALIDATING con la validación técnica aprobada.
select lives_ok($$insert into exports (workspace_id, project_id, episode_id, version_number,
  preset, format, resolution, destination, master_uri, bundle_uri, duration_sec, metadata)
  values ('20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 1, 'MASTER_16_9', 'MP4',
  '1920x1080', 'INTERNAL_MASTER', '20000000-0000-4000-8000-000000000001/exports/40000000-0000-4000-8000-000000000001/v1/master-16x9.mp4',
  '20000000-0000-4000-8000-000000000001/exports/40000000-0000-4000-8000-000000000001/v1/paquete-produccion.json', 0, '{}')$$, 'Se prepara la exportación');
select lives_ok($$update exports set status = 'PROCESSING' where episode_id = '40000000-0000-4000-8000-000000000001'$$,
  'La exportación se procesa');
select lives_ok($$update exports set status = 'VALIDATING', validation = '{"passed": true}',
  checksum_sha256 = repeat('a', 64) where episode_id = '40000000-0000-4000-8000-000000000001'$$, 'El master validado espera aprobación');
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
select is_empty($$select id from storage.objects where name = '20000000-0000-4000-8000-000000000001/exports/40000000-0000-4000-8000-000000000001/v1/master-16x9.mp4'$$,
  'Storage oculta el master a quien no exporta durante la validación');
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000004';
select throws_ok($$update exports set status = 'APPROVED' where episode_id = '40000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'EDITOR no aprueba la exportación');
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000003';
select lives_ok($$select approve_export(id, 'Aprobada') from exports
  where episode_id = '40000000-0000-4000-8000-000000000001'$$, 'Dirección aprueba y entrega la exportación');
select ok((select status = 'APPROVED' and approved_by = auth.uid() and approved_at is not null
  from exports where episode_id = '40000000-0000-4000-8000-000000000001'),
  'La base registra quién aprobó la exportación');
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
select is((select count(*) from storage.objects where name = '20000000-0000-4000-8000-000000000001/exports/40000000-0000-4000-8000-000000000001/v1/master-16x9.mp4'),
  1::bigint, 'Storage publica el objeto aprobado a miembros');
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000003';
select throws_ok($$delete from storage.objects where name = '20000000-0000-4000-8000-000000000001/exports/40000000-0000-4000-8000-000000000001/v1/master-16x9.mp4'$$,
  '42501', null, 'Un objeto de exportación aprobado no se elimina');
select throws_ok($$update exports set master_uri = 'changed' where episode_id = '40000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'La exportación aprobada es inmutable');

reset role;
select throws_ok($$update audit_logs set action = 'altered'$$, '42501', null, 'El dueño no altera auditoría');
select throws_ok($$delete from audit_logs$$, '42501', null, 'El dueño no borra auditoría');
insert into auth.audit_log_entries (id, payload) values
  ('80000000-0000-4000-8000-000000000001',
   '{"action":"login","actor_id":"10000000-0000-4000-8000-000000000003"}');
select is((select action from audit_logs where entity_id = '80000000-0000-4000-8000-000000000001'
  and entity_type = 'auth'), 'login', 'Los accesos de Auth se copian a auditoría');

set local role authenticated;
select throws_ok($$select log_password_sign_in_failure()$$,
  '42501', null, 'Un cliente autenticado no puede fabricar fallos de Auth');
reset role;
set local role service_role;
select lives_ok($$select log_password_sign_in_failure()$$, 'El servidor registra credenciales rechazadas');
reset role;
select is((select count(*) from audit_logs where entity_type = 'auth' and action = 'login_failed'),
  1::bigint, 'Se conserva el rechazo sin registrar credenciales');
select * from finish();
rollback;



