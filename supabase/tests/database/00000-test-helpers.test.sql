-- =============================================================================
-- Helpers de pruebas pgTAP (se ejecuta primero y NO hace rollback: los helpers
-- quedan instalados en el esquema `tests` de la base local para el resto de
-- archivos de `supabase test db`). Nunca se despliega a un proyecto remoto:
-- vive en supabase/tests, no en supabase/migrations.
--
-- Uso típico en un archivo de prueba:
--   select tests.authenticate_as('director@studio.test');   -- rol authenticated + JWT
--   ... consultas / throws_ok bajo RLS ...
--   select tests.clear_authentication();                     -- vuelve a postgres
-- =============================================================================
create extension if not exists pgtap with schema extensions;

create schema if not exists tests;
grant usage on schema tests to anon, authenticated, service_role;

-- UUID de un usuario del seed por email (SECURITY DEFINER: auth.users no es legible por authenticated)
create or replace function tests.user_id(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from auth.users u where u.email = p_email
$$;

-- Actúa como un usuario del seed: rol `authenticated` + claims JWT (auth.uid()).
create or replace function tests.authenticate_as(p_email text)
returns void
language plpgsql
as $$
declare
  v_user_id uuid := tests.user_id(p_email);
begin
  if v_user_id is null then
    raise exception 'Usuario de seed no encontrado: %', p_email;
  end if;

  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user_id, 'role', 'authenticated', 'email', p_email)::text,
    true
  );
  perform set_config('request.jwt.claim.sub', v_user_id::text, true);
end;
$$;

-- Actúa como visitante anónimo (rol `anon`, sin auth.uid()).
create or replace function tests.authenticate_as_anon()
returns void
language plpgsql
as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

-- Vuelve al rol de la sesión (postgres) y limpia los claims.
create or replace function tests.clear_authentication()
returns void
language plpgsql
as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

-- Crea un usuario de prueba (para invitaciones). Úsalo dentro de una prueba con rollback.
create or replace function tests.create_user(p_email text, p_confirmed boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', p_email, '',
    case when p_confirmed then now() else null end,
    '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', ''
  );
  return v_id;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

select plan(5);
select has_function('tests', 'user_id', array['text'], 'helper tests.user_id instalado');
select has_function('tests', 'authenticate_as', array['text'], 'helper tests.authenticate_as instalado');
select has_function('tests', 'clear_authentication', 'helper tests.clear_authentication instalado');
select has_function('tests', 'create_user', array['text', 'boolean'], 'helper tests.create_user instalado');
select isnt(tests.user_id('productor@studio.test'), null, 'el seed contiene al usuario productor');
select * from finish();
