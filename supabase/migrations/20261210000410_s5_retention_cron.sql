-- 20261210000410_s5_retention_cron.sql
-- S5 (WP-5.4): disparo diario de la retención PD-06 desde Supabase Cron.
-- Reutiliza los secretos de Vault del worker: la URL de la ruta de retención se
-- deriva de studio_worker_url (…/api/tasks/process → …/api/ops/retention).
-- La ruta Node solo borra archivos si RETENTION_PURGE_ENABLED=true en Vercel;
-- sin esa variable hace un simulacro (dry run) y solo informa candidatos.

create or replace function generation_internal.trigger_retention()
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
  if v_url !~ '^https://' or v_url !~ '/api/tasks/process/?$' then
    raise warning 'studio_worker_url no es una URL HTTPS de /api/tasks/process; no se dispara la retención.';
    return null;
  end if;
  if not exists (select 1 from public.retention_candidates(1)) then
    return null;
  end if;
  return net.http_post(
    url := regexp_replace(v_url, '/api/tasks/process/?$', '/api/ops/retention'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
    body := jsonb_build_object('source', 'supabase-cron'),
    timeout_milliseconds := 250000
  );
end;
$$;

revoke all on function generation_internal.trigger_retention() from public, anon, authenticated, service_role;

select cron.schedule('studio-retention-daily', '41 5 * * *',
  $$ select generation_internal.trigger_retention() $$);
