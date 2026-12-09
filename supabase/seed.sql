-- =============================================================================
-- AI Animation Studio — Datos semilla para desarrollo local y CI
-- Archivo: supabase/seed.sql
--
-- SOLO PARA ENTORNOS LOCALES / CI. `supabase db reset` lo ejecuta tras las
-- migraciones. `supabase db push` NO lo aplica (salvo `--include-seed`): nunca
-- lo uses contra un proyecto remoto.
--
-- Crea:
--   * 7 usuarios del workspace demo (uno por rol) + 1 usuario externo, con
--     nombre visible en `profiles` (lo crea el trigger de auth.users)
--     (contraseña de todos: Studio-Demo-2026!)
--   * Workspace "Estudio Demo" y workspace "Estudio Externo" (aislamiento)
--   * Proyecto piloto "El Michinoticiero", episodio 1 con brief, 3 escenas
--   * 2 personajes, 2 activos de personaje y 1 escenario (versión 1, DRAFT)
--
-- Los UUID son fijos para que las pruebas (pgTAP / Playwright) puedan
-- referenciarlos de forma estable.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Usuarios (auth.users + auth.identities)
-- -----------------------------------------------------------------------------
WITH seed_users(id, email, full_name) AS (
  VALUES
    ('00000000-0000-4000-a000-000000000001'::uuid, 'productor@studio.test', 'Paola Productora'),
    ('00000000-0000-4000-a000-000000000002'::uuid, 'director@studio.test', 'Diego Director'),
    ('00000000-0000-4000-a000-000000000003'::uuid, 'guionista@studio.test', 'Gabriela Guionista'),
    ('00000000-0000-4000-a000-000000000004'::uuid, 'disenador@studio.test', 'Daniel Diseñador'),
    ('00000000-0000-4000-a000-000000000005'::uuid, 'animador@studio.test', 'Ana Animadora'),
    ('00000000-0000-4000-a000-000000000006'::uuid, 'editor@studio.test', 'Eduardo Editor'),
    ('00000000-0000-4000-a000-000000000007'::uuid, 'qa@studio.test', 'Quetzalli QA'),
    ('00000000-0000-4000-a000-000000000099'::uuid, 'externo@otro-estudio.test', 'Ernesto Externo')
)
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
SELECT
  '00000000-0000-0000-0000-000000000000'::uuid,
  su.id,
  'authenticated',
  'authenticated',
  su.email,
  extensions.crypt('Studio-Demo-2026!', extensions.gen_salt('bf')),
  NOW(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', su.full_name),
  NOW(),
  NOW(),
  '', '', '', ''
FROM seed_users su
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.identities (
  id, provider_id, user_id, identity_data, provider,
  last_sign_in_at, created_at, updated_at
)
SELECT
  gen_random_uuid(),
  u.id::text,
  u.id,
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
  'email',
  NOW(), NOW(), NOW()
FROM auth.users u
WHERE u.email LIKE '%@studio.test' OR u.email LIKE '%@otro-estudio.test'
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Workspaces y membresías
-- -----------------------------------------------------------------------------
INSERT INTO public.workspaces (id, name, plan, settings, created_by)
VALUES
  ('10000000-0000-4000-a000-000000000001', 'Estudio Demo', 'studio',
   '{"timezone":"America/Mexico_City","default_fps":24}'::jsonb,
   '00000000-0000-4000-a000-000000000001'),
  ('10000000-0000-4000-a000-000000000099', 'Estudio Externo', 'free',
   '{"timezone":"UTC","default_fps":24}'::jsonb,
   '00000000-0000-4000-a000-000000000099')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.workspace_members (workspace_id, user_id, role, status, created_by)
VALUES
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000001', 'PRODUCER_ADMIN',     'ACTIVE', '00000000-0000-4000-a000-000000000001'),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000002', 'CREATIVE_DIRECTOR',  'ACTIVE', '00000000-0000-4000-a000-000000000001'),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000003', 'WRITER',             'ACTIVE', '00000000-0000-4000-a000-000000000001'),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000004', 'CHARACTER_DESIGNER', 'ACTIVE', '00000000-0000-4000-a000-000000000001'),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000005', 'ANIMATOR_3D',        'ACTIVE', '00000000-0000-4000-a000-000000000001'),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000006', 'EDITOR',             'ACTIVE', '00000000-0000-4000-a000-000000000001'),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000007', 'QA_REVIEWER',        'ACTIVE', '00000000-0000-4000-a000-000000000001'),
  ('10000000-0000-4000-a000-000000000099', '00000000-0000-4000-a000-000000000099', 'PRODUCER_ADMIN',     'ACTIVE', '00000000-0000-4000-a000-000000000099')
ON CONFLICT (workspace_id, user_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. Proyecto piloto, episodio y escenas
-- -----------------------------------------------------------------------------
INSERT INTO public.projects (id, workspace_id, title, format, style, status, creative_bible, created_by)
VALUES (
  '20000000-0000-4000-a000-000000000001',
  '10000000-0000-4000-a000-000000000001',
  'El Michinoticiero',
  'Serie corta 60–90 s',
  'Animación 3D estilizada',
  'ACTIVE',
  '{"logline":"Un noticiero conducido por gatos que explica la actualidad con humor."}'::jsonb,
  '00000000-0000-4000-a000-000000000001'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.episodes (
  id, project_id, number, title, target_duration_sec, due_date, status, creative_brief, created_by
)
VALUES (
  '30000000-0000-4000-a000-000000000001',
  '20000000-0000-4000-a000-000000000001',
  1,
  'Episodio piloto',
  75,
  NOW() + INTERVAL '30 days',
  'DRAFT',
  '{"objective":"Validar el flujo de producción end-to-end del MVP.","audience":"Público general 18–35 en redes sociales","tone":"Humorístico, ágil y amable","constraints":"Máximo 90 s, 2 personajes, 1 escenario"}'::jsonb,
  '00000000-0000-4000-a000-000000000001'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.scenes (id, episode_id, order_index, duration_sec, description, action, dialogue, status, created_by)
VALUES
  ('60000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000001', 1, 20,
   'Apertura en el set del noticiero', 'Zoom lento al escritorio de los conductores',
   '¡Buenas noches, Michi-audiencia!', 'DRAFT', '00000000-0000-4000-a000-000000000003'),
  ('60000000-0000-4000-a000-000000000002', '30000000-0000-4000-a000-000000000001', 2, 35,
   'Nota principal', 'La copresentadora presenta la noticia con gráficos',
   'Hoy les traemos la noticia más ronroneante de la semana.', 'DRAFT', '00000000-0000-4000-a000-000000000003'),
  ('60000000-0000-4000-a000-000000000003', '30000000-0000-4000-a000-000000000001', 3, 20,
   'Cierre', 'Ambos conductores se despiden',
   '¡Hasta la próxima, michis!', 'DRAFT', '00000000-0000-4000-a000-000000000003')
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. Personajes y activos (v1, DRAFT). Las URI no apuntan a archivos reales.
-- -----------------------------------------------------------------------------
INSERT INTO public.characters (id, project_id, name, locked_traits, voice_config, created_by)
VALUES
  ('40000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000001', 'Michi Conductor',
   '{"color_palette":"Gris atigrado, ojos ámbar","base_outfit":"Saco azul marino y corbata roja","visual_style":"Proporciones chibi 1:3","do_not_change":"Mancha blanca en el pecho"}'::jsonb,
   '{"tone":"Grave y cálido","pace":"Pausado","accent":"Neutro","reference_notes":"Voz sintética interna, sin persona real"}'::jsonb,
   '00000000-0000-4000-a000-000000000004'),
  ('40000000-0000-4000-a000-000000000002', '20000000-0000-4000-a000-000000000001', 'Michi Copresentadora',
   '{"color_palette":"Calicó (blanco, negro y naranja)","base_outfit":"Blusa amarilla","visual_style":"Proporciones chibi 1:3","do_not_change":"Lazo rosa en la oreja izquierda"}'::jsonb,
   '{"tone":"Brillante y enérgico","pace":"Rápido","accent":"Neutro","reference_notes":"Voz sintética interna, sin persona real"}'::jsonb,
   '00000000-0000-4000-a000-000000000004')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.assets (
  id, project_id, character_id, asset_group_id, name, type, uri, format,
  license_info, version_number, status, created_by
)
VALUES
  ('50000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000001',
   '40000000-0000-4000-a000-000000000001', '51000000-0000-4000-a000-000000000001',
   'Michi Conductor — hoja de modelo', 'CHARACTER',
   '10000000-0000-4000-a000-000000000001/20000000-0000-4000-a000-000000000001/51000000-0000-4000-a000-000000000001/v1/seed-conductor.png',
   'image/png',
   '{"origin":"ORIGINAL_STUDIO","license_type":"Propiedad del estudio","source_attribution":"Equipo de diseño","consent_confirmed":true}'::jsonb,
   1, 'DRAFT', '00000000-0000-4000-a000-000000000004'),
  ('50000000-0000-4000-a000-000000000002', '20000000-0000-4000-a000-000000000001',
   '40000000-0000-4000-a000-000000000002', '51000000-0000-4000-a000-000000000002',
   'Michi Copresentadora — hoja de modelo', 'CHARACTER',
   '10000000-0000-4000-a000-000000000001/20000000-0000-4000-a000-000000000001/51000000-0000-4000-a000-000000000002/v1/seed-copresentadora.png',
   'image/png',
   '{"origin":"ORIGINAL_STUDIO","license_type":"Propiedad del estudio","source_attribution":"Equipo de diseño","consent_confirmed":true}'::jsonb,
   1, 'DRAFT', '00000000-0000-4000-a000-000000000004'),
  ('50000000-0000-4000-a000-000000000003', '20000000-0000-4000-a000-000000000001',
   NULL, '51000000-0000-4000-a000-000000000003',
   'Set del noticiero', 'SET',
   '10000000-0000-4000-a000-000000000001/20000000-0000-4000-a000-000000000001/51000000-0000-4000-a000-000000000003/v1/seed-set.png',
   'image/png',
   '{"origin":"ORIGINAL_STUDIO","license_type":"Propiedad del estudio","source_attribution":"Equipo de arte 3D","consent_confirmed":true}'::jsonb,
   1, 'DRAFT', '00000000-0000-4000-a000-000000000005')
ON CONFLICT (id) DO NOTHING;
