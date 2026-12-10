-- S4 (WP-4.1/4.2/4.4/4.5): tipos de medio, consentimiento, exportaciones y personajes.
begin;
select plan(31);

-- ---------------------------------------------------------------------------
-- Tipos de activo y bucket (WP-4.1/4.2)
-- ---------------------------------------------------------------------------
select ok(
  enum_range(null::public.asset_type)::text[] @> array['VIDEO', 'MODEL_3D', 'RIG', 'SUBTITLE', 'OTHER'],
  'asset_type incluye video, 3D, rig, subtítulos y otros'
);
select ok(
  (select allowed_mime_types @> array['video/mp4', 'video/quicktime', 'model/gltf-binary', 'text/vtt', 'application/x-subrip']
   from storage.buckets where id = 'studio-assets'),
  'el bucket acepta video, glTF y subtítulos'
);
select is(
  (select file_size_limit from storage.buckets where id = 'studio-assets'),
  524288000::bigint,
  'el bucket admite archivos de hasta 500 MB'
);

-- ---------------------------------------------------------------------------
-- Consentimiento (WP-4.5)
-- ---------------------------------------------------------------------------
select isnt(public.asset_consent_problem('{"consent_confirmed": false}'), null,
  'licencia sin confirmar es un problema');
select isnt(public.asset_consent_problem('{"consent_confirmed": true, "represents_real_person": true}'), null,
  'persona real sin documento es un problema');
select is(public.asset_consent_problem(jsonb_build_object(
    'consent_confirmed', true, 'represents_real_person', true,
    'consent_document_uri', 'ws/consent.pdf', 'consent_scope', 'Voz del episodio 1',
    'consent_valid_until', (current_date + 30)::text)), null,
  'persona real con documento, alcance y vigencia está en regla');
select isnt(public.asset_consent_problem(jsonb_build_object(
    'consent_confirmed', true, 'represents_real_person', true,
    'consent_document_uri', 'ws/consent.pdf', 'consent_scope', 'Voz',
    'consent_valid_until', (current_date - 1)::text)), null,
  'consentimiento vencido es un problema');
select is(public.asset_consent_problem('{"origin": "ORIGINAL_STUDIO"}'), null,
  'activos antiguos sin campos de consentimiento no se bloquean');

-- Activo con licencia sin confirmar (p. ej. salida de IA promovida) en revisión
update public.assets
set status = 'IN_REVIEW', license_info = license_info || '{"consent_confirmed": false}'
where id = '50000000-0000-4000-a000-000000000003';

select tests.authenticate_as('director@studio.test');
select throws_ok(
  $$ select public.approve_asset_version('50000000-0000-4000-a000-000000000003') $$,
  '22023', null,
  'no se aprueba un activo con la licencia sin confirmar'
);
select tests.clear_authentication();

update public.assets
set license_info = license_info || jsonb_build_object(
  'consent_confirmed', true, 'represents_real_person', true,
  'consent_document_uri', 'ws/consent.pdf', 'consent_scope', 'Voz del set',
  'consent_valid_until', (current_date + 10)::text)
where id = '50000000-0000-4000-a000-000000000003';

select tests.authenticate_as('director@studio.test');
select lives_ok(
  $$ select public.approve_asset_version('50000000-0000-4000-a000-000000000003') $$,
  'con consentimiento completo el director aprueba el activo'
);
select tests.clear_authentication();

-- El consentimiento vence después de aprobar: el episodio queda bloqueado
insert into public.scene_asset_links (scene_id, asset_id)
values ('60000000-0000-4000-a000-000000000001', '50000000-0000-4000-a000-000000000003')
on conflict do nothing;
alter table public.assets disable trigger user;
update public.assets
set license_info = license_info || jsonb_build_object('consent_valid_until', (current_date - 1)::text)
where id = '50000000-0000-4000-a000-000000000003';
alter table public.assets enable trigger user;

select is(
  (public.check_episode_quality_gates('30000000-0000-4000-a000-000000000001') ->> 'consent_issues')::int,
  1,
  'las puertas de calidad cuentan el consentimiento vencido'
);
select is(
  (public.check_episode_quality_gates('30000000-0000-4000-a000-000000000001') ->> 'can_approve')::boolean,
  false,
  'con un consentimiento vencido el episodio no se puede aprobar'
);

-- ---------------------------------------------------------------------------
-- Exportaciones (WP-4.3/4.4, C-03)
-- ---------------------------------------------------------------------------
alter table public.episodes disable trigger trg_enforce_episode_lifecycle;
update public.episodes set status = 'APPROVED' where id = '30000000-0000-4000-a000-000000000001';
alter table public.episodes enable trigger trg_enforce_episode_lifecycle;

select tests.authenticate_as('editor@studio.test');
select throws_ok(
  $$ insert into public.exports (workspace_id, project_id, episode_id, version_number, preset, format, resolution, status)
     values ('10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000001',
             '30000000-0000-4000-a000-000000000001', 1, 'MASTER_16_9', 'MP4', '1920x1080', 'APPROVED') $$,
  '22023', null,
  'una exportación no nace aprobada'
);
select lives_ok(
  $$ insert into public.exports (id, workspace_id, project_id, episode_id, version_number, preset, format, resolution, status)
     values ('90000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000001',
             '20000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000001',
             1, 'MASTER_16_9', 'MP4', '1920x1080', 'PENDING') $$,
  'el editor crea una exportación pendiente'
);
select throws_ok(
  $$ update public.exports set status = 'APPROVED' where id = '90000000-0000-4000-a000-000000000001' $$,
  '22023', null,
  'no se salta de PENDING a APPROVED'
);
select lives_ok(
  $$ update public.exports
     set status = 'VALIDATING', master_uri = 'ws/master.mp4',
         checksum_sha256 = repeat('a', 64), validation = '{"passed": false}'
     where id = '90000000-0000-4000-a000-000000000001' $$,
  'el editor deja el master en validación'
);

select tests.authenticate_as('director@studio.test');
select throws_ok(
  $$ select public.approve_export('90000000-0000-4000-a000-000000000001') $$,
  '22023', null,
  'no se aprueba un master que no pasó la validación automática'
);

select tests.authenticate_as('editor@studio.test');
select lives_ok(
  $$ update public.exports set validation = '{"passed": true}' where id = '90000000-0000-4000-a000-000000000001' $$,
  'la validación automática queda registrada'
);
select throws_ok(
  $$ update public.exports set status = 'APPROVED' where id = '90000000-0000-4000-a000-000000000001' $$,
  '42501', null,
  'un editor no se autoaprueba el master (C-03)'
);
select throws_ok(
  $$ select public.record_export_download('90000000-0000-4000-a000-000000000001', 'master') $$,
  '22023', null,
  'no se descarga un master sin aprobar'
);

select tests.authenticate_as('director@studio.test');
select lives_ok(
  $$ select public.approve_export('90000000-0000-4000-a000-000000000001', 'Listo para publicar') $$,
  'el director aprueba el master validado'
);
select is(
  (select status::text from public.episodes where id = '30000000-0000-4000-a000-000000000001'),
  'EXPORTED',
  'al aprobar el master el episodio pasa a EXPORTED'
);
select is(
  (select approved_by from public.exports where id = '90000000-0000-4000-a000-000000000001'),
  tests.user_id('director@studio.test'),
  'el aprobador queda registrado'
);
select throws_ok(
  $$ update public.exports set master_uri = 'otro.mp4' where id = '90000000-0000-4000-a000-000000000001' $$,
  '42501', null,
  'un master aprobado es inmutable'
);

select tests.authenticate_as('editor@studio.test');
select is(
  public.record_export_download('90000000-0000-4000-a000-000000000001', 'master'),
  'ws/master.mp4',
  'la descarga devuelve la ruta del master aprobado'
);
select is(
  (select count(*)::int from public.audit_logs
   where action = 'EXPORT_DOWNLOADED' and entity_id = '90000000-0000-4000-a000-000000000001'),
  1,
  'la descarga queda en la auditoría'
);

-- ---------------------------------------------------------------------------
-- Ficha de personaje versionada (WP-4.2)
-- ---------------------------------------------------------------------------
select tests.authenticate_as('disenador@studio.test');
select lives_ok(
  $$ update public.characters set locked_traits = '{"pelaje": "naranja"}'
     where id = '40000000-0000-4000-a000-000000000001' $$,
  'el diseñador edita los rasgos del personaje'
);
select is(
  (select version_number from public.characters where id = '40000000-0000-4000-a000-000000000001'),
  2,
  'editar rasgos abre la versión 2'
);
select is(
  (select count(*)::int from public.character_versions where character_id = '40000000-0000-4000-a000-000000000001'),
  2,
  'el historial guarda ambas versiones'
);
select throws_ok(
  $$ update public.characters set status = 'APPROVED' where id = '40000000-0000-4000-a000-000000000001' $$,
  '42501', null,
  'el diseñador no aprueba el personaje'
);

select tests.authenticate_as('director@studio.test');
select lives_ok(
  $$ update public.characters set status = 'APPROVED' where id = '40000000-0000-4000-a000-000000000001' $$,
  'el director aprueba la ficha del personaje'
);

select tests.clear_authentication();
select * from finish();
rollback;
