begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,email) values
  ('31000000-0000-4000-8000-000000000001','producer@s3.invalid'),
  ('31000000-0000-4000-8000-000000000002','qa@s3.invalid'),
  ('31000000-0000-4000-8000-000000000003','writer@s3.invalid');
insert into workspaces(id,name) values ('32000000-0000-4000-8000-000000000001','S3');
insert into workspace_members(workspace_id,user_id,role)
  select '32000000-0000-4000-8000-000000000001',id,role::workspace_role
  from (values ('31000000-0000-4000-8000-000000000001'::uuid,'PRODUCER_ADMIN'),
    ('31000000-0000-4000-8000-000000000002','QA_REVIEWER'),
    ('31000000-0000-4000-8000-000000000003','WRITER')) fixture(id,role);
insert into projects(id,workspace_id,title,format,style,budget_usd)
  values ('33000000-0000-4000-8000-000000000001','32000000-0000-4000-8000-000000000001','S3','2D','Test',1);
insert into episodes(id,project_id,number,title,budget_usd)
  values ('34000000-0000-4000-8000-000000000001','33000000-0000-4000-8000-000000000001',1,'S3',0.2);
insert into scenes(id,episode_id,order_index,created_by)
  values ('35000000-0000-4000-8000-000000000001','34000000-0000-4000-8000-000000000001',1,'31000000-0000-4000-8000-000000000003');

set local role authenticated;
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000003';
select throws_ok($$update episodes set scene_plan_approved_at=now()$$,'42501',null,'WRITER no fabrica la aprobación');
select throws_ok($$update episodes set budget_usd=900$$,'42501',null,'WRITER no amplía el presupuesto');
select is(validate_generation_preflight('35000000-0000-4000-8000-000000000001','IMAGE_CONCEPT')->>'error',
  'Primero aprueba el plan de escenas.','El plan se valida en la base');
select throws_ok($$select claim_generation_batch(1)$$,'42501',null,'La cola solo se reclama con service role');
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000001';
select lives_ok($$select approve_scene_plan('34000000-0000-4000-8000-000000000001')$$,'Producción aprueba el plan');
select is(validate_generation_preflight('35000000-0000-4000-8000-000000000001','VIDEO_CLIP')->>'error',
  'Vincula un personaje y un set aprobados.','Video requiere activos aprobados');
select is(validate_generation_preflight('35000000-0000-4000-8000-000000000001','VOICE_AUDIO')->>'error',
  'Añade diálogo y vincula un personaje aprobado con voz configurada.','Voz requiere diálogo y configuración');
reset role;
set local request.jwt.claim.sub='';

set local role service_role;
select lives_ok($$select enqueue_generation('31000000-0000-4000-8000-000000000003',
  '35000000-0000-4000-8000-000000000001','IMAGE_CONCEPT','mock-studio','mock-studio-v1','queue fixture','{}',0.15,'e3-first')$$,
  'Encola la primera reserva');
select throws_ok($$select enqueue_generation('31000000-0000-4000-8000-000000000003',
  '35000000-0000-4000-8000-000000000001','IMAGE_CONCEPT','mock-studio','mock-studio-v1','queue fixture','{}',0.15,'e3-second',true)$$,
  'P0001',null,'Una reserva en cola bloquea el exceso y el escritor no puede forzarlo');
select lives_ok($$select enqueue_generation('31000000-0000-4000-8000-000000000003',
  '35000000-0000-4000-8000-000000000001','IMAGE_CONCEPT','mock-studio','mock-studio-v1','queue fixture','{}',0.15,'e3-first')$$,
  'La repetición idempotente reutiliza la reserva');
select is((select count(*) from claim_generation_batch(2)),1::bigint,'Reclama el mensaje durable una vez');
select is((select count(*) from claim_generation_batch(2)),0::bigint,'Otro worker no reclama el mismo intento');
select ok((select heartbeat_at is not null and lease_id is not null from generation_tasks where scene_id='35000000-0000-4000-8000-000000000001'),
  'El reclamo inicia heartbeat y lease');
select is(finish_generation((select id from generation_tasks where status='RUNNING'),gen_random_uuid(),'{}'),
  false,'Un worker tardío no puede finalizar un lease ajeno');
select ok(finish_generation((select id from generation_tasks where status='RUNNING'),
  (select lease_id from generation_tasks where status='RUNNING'),
  '{"error_code":"HTTP_429","retryable":true}'),'Un error transitorio se persiste');
reset role;
select is((select count(*) from generation_tasks where attempt_number=2),1::bigint,'El fallo crea un único intento nuevo');
select ok((select next_attempt_at >= now()+interval '30 sec' from generation_tasks where attempt_number=2),'Primer backoff de 30 segundos');
select ok((select parent_task_id is not null from generation_tasks where attempt_number=2),'El intento conserva el padre');
update pgmq.q_studio_generation set vt=now();
update generation_tasks set next_attempt_at=now() where attempt_number=2;

set local role service_role;
select is((select count(*) from claim_generation_batch(2)),1::bigint,'Se consume el reintento cuando vence el backoff');
reset role;
update generation_tasks set heartbeat_at=now()-interval '3 min' where status='RUNNING';
set local role service_role;
select is(reap_generation_tasks(),1,'El reaper recupera el intento caído');
reset role;
select is((select error_code from generation_tasks where attempt_number=2),'TIMEOUT','El reaper registra TIMEOUT');
select ok((select next_attempt_at >= now()+interval '2 min' from generation_tasks where attempt_number=3),'Segundo backoff de dos minutos');
update pgmq.q_studio_generation set vt=now();
update generation_tasks set next_attempt_at=now() where attempt_number=3;
set local role service_role;
select is((select count(*) from claim_generation_batch(2)),1::bigint,'El tercer intento se puede reclamar');
select ok(finish_generation((select id from generation_tasks where status='RUNNING'),
  (select lease_id from generation_tasks where status='RUNNING'),
  '{"actual_cost_amount":0.02,"cost_currency":"USD","cost_source":"CALCULATED","units":1}'),
  'El tercer intento se completa');
reset role;
select is((select actual_cost_amount from generation_tasks where attempt_number=3),0.02::numeric,'Conserva el importe real');
select is((select estimated_cost_amount from generation_tasks where attempt_number=3),0.15::numeric,'Conserva aparte la estimación');
select is((select count(*) from audit_logs where action='generation_cost_recorded'),1::bigint,'Emite un evento de costo');
select is((select status::text from scenes where id='35000000-0000-4000-8000-000000000001'),'IN_REVIEW','El resultado pasa la escena a revisión');

set local role authenticated;
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000002';
select is((select count(*) from notifications where type='SCENE_IN_REVIEW'),1::bigint,'QA recibe la revisión');
select is((select count(*) from notifications where type like 'TASK_%'),0::bigint,'QA no ve las notificaciones privadas del escritor');
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000003';
select is((select count(*) from notifications where type='TASK_FAILED'),2::bigint,'El autor recibe cada intento fallido');
select is((select count(*) from notifications where type='TASK_COMPLETED'),1::bigint,'El autor recibe la finalización');
select lives_ok($$update notifications set read_at=now() where type='TASK_COMPLETED'$$,'El usuario marca su aviso como leído');
select throws_ok($$update notifications set payload='{}'$$,'42501',null,'El destinatario no cambia el contenido del aviso');
select lives_ok($$update scenes set description='Plan revisado' where id='35000000-0000-4000-8000-000000000001'$$,'Un cambio de escena modifica el plan');
select is(validate_generation_preflight('35000000-0000-4000-8000-000000000001','IMAGE_CONCEPT')->>'error',
  'Primero aprueba el plan de escenas.','El cambio invalida la aprobación');
reset role;

-- Rights and caps remain enforced when a retry is requested manually.
update generation_tasks set status='FAILED' where attempt_number=3;
set local request.jwt.claim.sub='';
set local role service_role;
select throws_ok(format('select enqueue_generation(%L,%L,%L,%L,%L,%L,%L,0.15,%L,false,%L)',
  '31000000-0000-4000-8000-000000000003','35000000-0000-4000-8000-000000000001','IMAGE_CONCEPT',
  'mock-studio','mock-studio-v1','manual retry','{}','manual',
  (select id from generation_tasks where attempt_number=3)), '22023',null,'El reintento manual respeta el límite');
reset role;
update auth.users set email_confirmed_at=now() where id='31000000-0000-4000-8000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000002';
select lives_ok($$select set_review_email_preference(true)$$,'QA activa el correo de revisión');
select throws_ok($$select claim_review_mail()$$,'42501',null,'Los clientes no leen destinatarios del buzón');
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000001';
select lives_ok($$select submit_scene_review('35000000-0000-4000-8000-000000000001',null,
  'CHANGES_REQUESTED','MINOR','Ajusta el encuadre')$$,'Dirección solicita cambios');
select lives_ok($$select approve_scene_plan('34000000-0000-4000-8000-000000000001')$$,'Dirección vuelve a aprobar el plan');
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000003';
select is((select count(*) from notifications where type='SCENE_CHANGES_REQUESTED'),1::bigint,'Aviso de cambios al autor');
reset role;
set local request.jwt.claim.sub='';
set local role service_role;
select lives_ok($$select enqueue_generation('31000000-0000-4000-8000-000000000003',
  '35000000-0000-4000-8000-000000000001','IMAGE_CONCEPT','mock-studio','mock-studio-v1','email fixture','{}',0.1,'e3-mail')$$,
  'Encola una nueva revisión');
select is((select count(*) from claim_generation_batch(2)),1::bigint,'El worker reclama la nueva revisión');
select ok(finish_generation((select id from generation_tasks where status='RUNNING'),
  (select lease_id from generation_tasks where status='RUNNING'),'{}'),'La salida vuelve a revisión');
select is((select email from claim_review_mail()),'qa@s3.invalid','Solo se prepara correo para el usuario que lo aceptó');
select is((select count(*) from claim_review_mail()),0::bigint,'El lease evita reclamar dos veces el mismo correo');
reset role;

set local role authenticated;
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000001';
select lives_ok($$update reviews set is_resolved=true where severity='MINOR'$$,'Resuelve la nota de cambios');
select lives_ok($$select submit_scene_review('35000000-0000-4000-8000-000000000001',null,
  'APPROVED','INFO',null)$$,'Dirección aprueba la escena para probar el master');
reset role;
alter table episodes disable trigger trg_enforce_episode_lifecycle;
update episodes set status='APPROVED' where id='34000000-0000-4000-8000-000000000001';
alter table episodes enable trigger trg_enforce_episode_lifecycle;
set local role authenticated;
select lives_ok($$insert into exports(workspace_id,project_id,episode_id,version_number,preset,format,
  resolution,destination,master_uri,bundle_uri,duration_sec,metadata)
  values ('32000000-0000-4000-8000-000000000001','33000000-0000-4000-8000-000000000001','34000000-0000-4000-8000-000000000001',1,'MASTER_16_9','MP4','1920x1080',
  'INTERNAL_MASTER','32000000-0000-4000-8000-000000000001/exports/34000000-0000-4000-8000-000000000001/v1/master-16x9.mp4','32000000-0000-4000-8000-000000000001/exports/34000000-0000-4000-8000-000000000001/v1/paquete-produccion.json',0,'{}')$$,
  'Se registra la exportación');
select lives_ok($$update exports set status='PROCESSING' where episode_id='34000000-0000-4000-8000-000000000001'$$,'La exportación se procesa');
select lives_ok($$update exports set status='VALIDATING',validation='{"passed":true}',checksum_sha256=repeat('a',64)
  where episode_id='34000000-0000-4000-8000-000000000001'$$,'El master entra en validación');
select is((select count(*) from notifications where type='MASTER_VALIDATING'),1::bigint,'Producción recibe el aviso del master');
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000002';
select is((select count(*) from notifications where type='MASTER_VALIDATING'),0::bigint,'QA no recibe el aviso de aprobación de master');
reset role;

set local request.jwt.claim.sub='';
set local role service_role;
select ok((generation_health()->>'reaped')::integer > 0,'La ventana de alertas detecta el reaper');
select ok(jsonb_array_length(generation_health()->'provider_failures') > 0,'Detecta un proveedor con más de 20% de fallos');
reset role;
set local role authenticated;
set local request.jwt.claim.sub='31000000-0000-4000-8000-000000000001';
select lives_ok($$select configure_generation_budget('33000000-0000-4000-8000-000000000001',
  '34000000-0000-4000-8000-000000000001',0.01,0.01,true)$$,'Producción puede ajustar los dos límites');
reset role;
set local request.jwt.claim.sub='';
set local role service_role;
select ok((generation_health()->>'budget_exceeded')::integer > 0,'El gasto real activa el umbral de presupuesto');
reset role;
select * from finish();
rollback;

