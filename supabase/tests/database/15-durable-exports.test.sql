begin;
select plan(20);

alter table public.episodes disable trigger trg_enforce_episode_lifecycle;
update public.episodes set status = 'APPROVED' where id = '30000000-0000-4000-a000-000000000001';
alter table public.episodes enable trigger trg_enforce_episode_lifecycle;

create temporary table receipts (kind text, id uuid, token uuid);
grant all on receipts to service_role;
set local role service_role;

insert into receipts
select 'initial', id, null from public.enqueue_export('{
  "workspace_id": "10000000-0000-4000-a000-000000000001",
  "project_id": "20000000-0000-4000-a000-000000000001",
  "episode_id": "30000000-0000-4000-a000-000000000001",
  "created_by": "00000000-0000-4000-a000-000000000006",
  "preset": "MASTER_16_9", "format": "MP4", "resolution": "1920x1080",
  "source": "IN_APP", "destination": "YOUTUBE", "duration_sec": 60, "metadata": {}
}', '40000000-0000-4000-a000-000000000001');

select is(
  (select id from public.enqueue_export(
    (select to_jsonb(e) from public.exports e join receipts r on r.id = e.id),
    '40000000-0000-4000-a000-000000000001')),
  (select id from receipts where kind = 'initial'),
  'reentregar una solicitud devuelve la misma exportación');

insert into receipts select 'first', id, lease_token from public.claim_export();
select is((select attempt from public.exports where id = (select id from receipts where kind = 'first')),
  1, 'se reclama el primer intento');
select is((select count(*) from public.claim_export()), 0::bigint, 'otro consumidor no recibe un lease vigente');
select is((select public.advance_export(id, token, 'assembling', 25) from receipts where kind = 'first'),
  true, 'el lease vigente permite guardar progreso');
select is((select progress from public.exports where id = (select id from receipts where kind = 'first')),
  25, 'el progreso queda persistido');

update public.exports set lease_until = clock_timestamp() - interval '31 seconds'
where id = (select id from receipts where kind = 'first');
insert into receipts select 'second', id, lease_token from public.claim_export();
select is((select attempt from public.exports where id = (select id from receipts where kind = 'second')),
  2, 'otro worker recupera el trabajo abandonado');
select is((select public.advance_export(id, token, 'heartbeat') from receipts where kind = 'first'),
  false, 'un lease anterior no puede renovarse');
select is((select public.advance_export(id, token, 'completed') from receipts where kind = 'first'),
  false, 'un lease anterior tampoco puede publicar');
select is((select public.advance_export(id, token, 'retry_wait', null, null, 'Timeout') from receipts where kind = 'second'),
  true, 'una interrupción transitoria se reencola');
select ok((select available_at > clock_timestamp() + interval '55 seconds'
  from public.exports where id = (select id from receipts where kind = 'second')), 'el segundo fallo espera 60 segundos');
select is((select count(*) from public.claim_export()), 0::bigint, 'el backoff evita una reclamación inmediata');

update public.exports set available_at = clock_timestamp() - interval '1 second'
where id = (select id from receipts where kind = 'first');
insert into receipts select 'third', id, lease_token from public.claim_export();
select is((select public.advance_export(id, token, 'retry_wait', null, null, 'Timeout') from receipts where kind = 'third'),
  true, 'se registra el último fallo');
select is((select status::text from public.exports where id = (select id from receipts where kind = 'third')),
  'FAILED', 'el tercer fallo agota los intentos');
select is((select count(*) from public.claim_export()), 0::bigint, 'una exportación terminal no se entrega de nuevo');

insert into receipts
select 'new', id, null from public.enqueue_export(
  (select to_jsonb(e) from public.exports e where e.id = (select id from receipts where kind = 'initial')),
  '40000000-0000-4000-a000-000000000002');
insert into receipts select 'publication', id, lease_token from public.claim_export();
select throws_ok(
  $$select public.advance_export(id, token, 'completed') from receipts where kind = 'publication'$$,
  '22023', null, 'no se puede completar sin los siete artefactos');

create temporary table outputs as
select k.key, e.workspace_id || '/exports/' || e.episode_id || '/render-attempts/' || e.id || '/' || e.lease_token || '/' || k.key as path
from public.exports e cross join unnest(array['master','vertical','srt','vtt','thumbnail','cover','bundle']) as k(key)
where e.id = (select id from receipts where kind = 'publication');
insert into storage.objects (bucket_id, name, created_at, metadata)
select 'studio-assets', path, now() - interval '8 days', '{"size": 5}'::jsonb from outputs;
select is((select count(*) from public.export_orphan_objects() where object_path in (select path from outputs)),
  0::bigint, 'la limpieza conserva un intento con lease');
select is((select public.advance_export(id, token, 'completed', 100, jsonb_build_object(
  'master_uri', (select path from outputs where key = 'master'),
  'bundle_uri', (select path from outputs where key = 'bundle'),
  'checksum_sha256', repeat('a', 64),
  'validation', '{"passed":true}'::jsonb,
  'metadata', jsonb_build_object('files', (select jsonb_object_agg(key,path) from outputs)),
  'technical_metadata', jsonb_build_object('artifact_bytes', (select jsonb_object_agg(key,5) from outputs))
)) from receipts where kind = 'publication'), true, 'publica el resultado completo una sola vez');
select is((select status::text from public.exports where id = (select id from receipts where kind = 'publication')),
  'VALIDATING', 'conserva el contrato de revisión editorial');
select is((select count(*) from public.export_orphan_objects() where object_path in (select path from outputs)),
  0::bigint, 'la limpieza conserva los archivos publicados');

reset role;
select ok(not has_function_privilege('authenticated', 'public.claim_export()', 'EXECUTE'),
  'solo el servicio puede reclamar exportaciones');
select * from finish();
rollback;
