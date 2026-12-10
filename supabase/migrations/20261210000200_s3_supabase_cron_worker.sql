-- 20261210000200_s3_supabase_cron_worker.sql
-- S3 (WP-3.1): el disparo del worker de generación se mueve a Supabase Cron.
-- El plan Hobby de Vercel solo permite crons diarios; aquí pg_cron llama cada
-- minuto a /api/tasks/process con pg_net. El worker sigue en Vercel (los
-- adaptadores de IA y FFmpeg viven en Node).
--
-- La URL y el token NO van en el repositorio: se guardan en Supabase Vault.
--   select vault.create_secret('https://<tu-app>.vercel.app/api/tasks/process', 'studio_worker_url');
--   select vault.create_secret('<INTERNAL_WORKER_TOKEN>', 'studio_worker_token');
-- Sin esos secretos el job no hace nada.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function generation_internal.trigger_worker()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_token text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'studio_worker_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'studio_worker_token';
  if coalesce(v_url, '') = '' or coalesce(v_token, '') = '' then
    return null;
  end if;
  if v_url !~ '^https://' then
    raise warning 'studio_worker_url debe usar HTTPS; no se dispara el worker.';
    return null;
  end if;
  -- Solo despierta al worker si hay trabajo pendiente o intentos que vigilar
  -- (reaper y correos de revisión), para no gastar invocaciones en vano.
  if not exists (
    select 1 from public.generation_tasks where status in ('QUEUED', 'RUNNING')
  ) and not exists (
    select 1 from generation_internal.review_mail
    where finished_at is null and attempts < 4 and queued_at > now() - interval '12 hours'
  ) then
    return null;
  end if;
  -- El worker tarda hasta 240 s (maxDuration); pg_net es asíncrono, así que
  -- esperar la respuesta no bloquea la base.
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
    body := jsonb_build_object('source', 'supabase-cron'),
    timeout_milliseconds := 250000
  );
end;
$$;

revoke all on function generation_internal.trigger_worker() from public, anon, authenticated, service_role;

-- Mismo nombre = reemplazo (upsert), así que la migración es idempotente.
select cron.schedule('studio-generation-worker', '* * * * *',
  $$ select generation_internal.trigger_worker() $$);

-- cron.job_run_details no se limpia solo: conserva 7 días de historial.
select cron.schedule('studio-cron-history-cleanup', '17 4 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '7 days' $$);
