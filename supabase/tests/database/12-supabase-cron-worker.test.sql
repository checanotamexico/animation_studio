-- S3: disparo del worker desde Supabase Cron (pg_cron + pg_net + Vault).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

select is((select schedule from cron.job where jobname = 'studio-generation-worker'),
  '* * * * *', 'El worker se dispara cada minuto desde Supabase Cron');
select is((select schedule from cron.job where jobname = 'studio-cron-history-cleanup'),
  '17 4 * * *', 'El historial de cron se limpia a diario');
select is(generation_internal.trigger_worker(), null::bigint,
  'Sin secretos en Vault el job no hace ninguna llamada');
select is((select schedule from cron.job where jobname = 'studio-retention-daily'),
  '41 5 * * *', 'La retención PD-06 se dispara a diario');
select is(generation_internal.trigger_retention(), null::bigint,
  'Sin secretos en Vault la retención no hace ninguna llamada');

select vault.create_secret('http://inseguro.invalid/api/tasks/process', 'studio_worker_url');
select vault.create_secret('token-de-prueba', 'studio_worker_token');
select is(generation_internal.trigger_worker(), null::bigint, 'Rechaza una URL sin HTTPS');

select vault.update_secret((select id from vault.secrets where name = 'studio_worker_url'),
  'https://studio.invalid/api/tasks/process');
select is(generation_internal.trigger_worker(), null::bigint, 'Sin trabajo pendiente no despierta al worker');

set local role authenticated;
select throws_ok($$select generation_internal.trigger_worker()$$, '42501', null,
  'Un usuario no puede disparar el worker');
reset role;

select * from finish();
rollback;
