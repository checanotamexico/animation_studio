-- S5: reporte del piloto (PD-07), búsqueda global y operación (PD-06).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

-- ---------------------------------------------------------------------------
-- Métricas del piloto
-- ---------------------------------------------------------------------------
select is(public.business_days_between('2026-12-07 10:00+00', '2026-12-11 18:00+00'), 4,
  'Lunes a viernes = 4 días hábiles');
select is(public.business_days_between('2026-12-11 10:00+00', '2026-12-14 09:00+00'), 1,
  'Viernes a lunes = 1 día hábil (sin fin de semana)');

select tests.authenticate_as('director@studio.test');
select is((select scenes_total from public.pilot_episode_metrics
           where episode_id = '30000000-0000-4000-a000-000000000001'), 3,
  'La vista por episodio cuenta las escenas del piloto');
select is((select count(*)::int from public.pilot_scene_metrics
           where episode_id = '30000000-0000-4000-a000-000000000001'), 3,
  'La vista por escena devuelve una fila por escena');
select lives_ok($$select public.set_pilot_episode_inputs('30000000-0000-4000-a000-000000000001', 12.5, 4.2, 'Panel de 5 personas')$$,
  'Dirección creativa registra horas y panel');
select is((select (person_hours, panel_score)::text from public.pilot_episode_metrics
           where episode_id = '30000000-0000-4000-a000-000000000001'), '(12.50,4.20)',
  'Las métricas reflejan los insumos manuales');
select throws_ok($$select public.set_pilot_episode_inputs('30000000-0000-4000-a000-000000000001', 1, 6, null)$$,
  '22023', null, 'La calificación del panel va de 1 a 5');
select throws_ok($$insert into public.pilot_episode_inputs (episode_id, workspace_id) values ('30000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000001')$$,
  '42501', null, 'Los insumos no se escriben directamente');
select tests.clear_authentication();

select is((select count(*)::int from public.audit_logs where action = 'pilot_inputs_updated'
           and entity_id = '30000000-0000-4000-a000-000000000001'), 1,
  'El cambio de insumos queda auditado');

select tests.authenticate_as('guionista@studio.test');
select throws_ok($$select public.set_pilot_episode_inputs('30000000-0000-4000-a000-000000000001', 1, 3, null)$$,
  '42501', null, 'Un guionista no registra datos del piloto');
select tests.clear_authentication();

select tests.authenticate_as('externo@otro-estudio.test');
select is((select count(*)::int from public.pilot_episode_metrics), 0,
  'Otro workspace no ve las métricas del piloto');

-- ---------------------------------------------------------------------------
-- Búsqueda
-- ---------------------------------------------------------------------------
select is((select count(*)::int from public.search_workspace('10000000-0000-4000-a000-000000000001', 'noticiero')), 0,
  'La búsqueda respeta la RLS de otro workspace');
select tests.clear_authentication();

select tests.authenticate_as('director@studio.test');
select ok((select count(*) from public.search_workspace('10000000-0000-4000-a000-000000000001', 'noticiero')) >= 2,
  'Encuentra proyecto y escena por texto en español');
select ok(exists(select 1 from public.search_workspace('10000000-0000-4000-a000-000000000001', 'conductores')
                 where kind = 'SCENE'),
  'Aplica stemming en español (conductores → conductor)');
select is((select count(*)::int from public.search_workspace('10000000-0000-4000-a000-000000000001', 'n')), 0,
  'Consultas de un carácter no devuelven resultados');

-- ---------------------------------------------------------------------------
-- Retención y anonimización
-- ---------------------------------------------------------------------------
select throws_ok($$select * from public.retention_candidates(10)$$, '42501', null,
  'Los clientes no consultan candidatos de retención');
select throws_ok($$select public.anonymize_member_profile('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000003')$$,
  '42501', null, 'Solo producción anonimiza cuentas');
select tests.clear_authentication();

select ok(not public.retention_path_ok('10000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000099/x.png')
          and not public.retention_path_ok('10000000-0000-4000-a000-000000000001', 'https://cdn.example.com/x.png'),
  'La retención nunca toca rutas de otro workspace ni URLs externas');

set local session_replication_role = replica;
update public.assets set status = 'OBSOLETE', updated_at = now() - interval '13 months'
 where id = '50000000-0000-4000-a000-000000000003';
set local session_replication_role = origin;

select is((select count(*)::int from public.retention_candidates(100)
           where kind = 'OBSOLETE_ASSET_FILE' and entity_id = '50000000-0000-4000-a000-000000000003'), 1,
  'Un archivo OBSOLETE de más de 12 meses es candidato');
select public.record_retention_purge('OBSOLETE_ASSET_FILE', '10000000-0000-4000-a000-000000000001', 'asset',
  '50000000-0000-4000-a000-000000000003',
  '10000000-0000-4000-a000-000000000001/20000000-0000-4000-a000-000000000001/51000000-0000-4000-a000-000000000003/v1/seed-set.png',
  true);
select is((select count(*)::int from public.retention_candidates(100)
           where entity_id = '50000000-0000-4000-a000-000000000003'), 0,
  'Un archivo purgado ya no vuelve a ser candidato (la fila del activo se conserva)');

select tests.authenticate_as('productor@studio.test');
select throws_ok($$select public.anonymize_member_profile('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000003')$$,
  '22023', null, 'No se anonimiza a un miembro activo');
select tests.clear_authentication();

update public.workspace_members set status = 'SUSPENDED'
 where workspace_id = '10000000-0000-4000-a000-000000000001' and user_id = '00000000-0000-4000-a000-000000000003';
select tests.authenticate_as('productor@studio.test');
select public.anonymize_member_profile('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000003');
select tests.clear_authentication();
select is((select display_name || '|' || coalesce(email, '-') from public.profiles
           where user_id = '00000000-0000-4000-a000-000000000003'), 'Usuario eliminado|-',
  'La cuenta suspendida queda anonimizada');

select * from finish();
rollback;
