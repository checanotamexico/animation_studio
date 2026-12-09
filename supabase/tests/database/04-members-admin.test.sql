-- WP-2.1 (C-04, FR-001, FR-002, US-09): invitaciones y administración de miembros.
begin;
select plan(19);

-- Usuario nuevo que recibirá la invitación (se descarta con el rollback)
select tests.create_user('nuevo.qa@studio.test');
select tests.create_user('sin.confirmar@studio.test', false);

-- ---------------------------------------------------------------------------
-- Invitar
-- ---------------------------------------------------------------------------
select tests.authenticate_as('director@studio.test');
select throws_ok(
  $$ select public.invite_member('10000000-0000-4000-a000-000000000001', 'nuevo.qa@studio.test', 'QA_REVIEWER') $$,
  '42501', null,
  'un no-admin no puede invitar'
);
select is(
  (select count(*)::int from public.workspace_invitations),
  0,
  'un no-admin no ve las invitaciones del workspace'
);

select tests.authenticate_as('productor@studio.test');
select set_config(
  'tests.invite_token',
  public.invite_member('10000000-0000-4000-a000-000000000001', 'Nuevo.QA@studio.test', 'QA_REVIEWER') ->> 'token',
  true
);
select is(
  (select email from public.workspace_invitations where accepted_at is null and revoked_at is null),
  'nuevo.qa@studio.test',
  'el admin invita y el correo se normaliza a minúsculas'
);
select throws_ok(
  $$ select public.invite_member('10000000-0000-4000-a000-000000000001', 'guionista@studio.test', 'EDITOR') $$,
  '23505', null,
  'no se puede invitar a quien ya es miembro'
);
select throws_ok(
  $$ select token_hash from public.workspace_invitations $$,
  '42501', null,
  'el hash del token no es legible desde la API'
);
select ok(
  exists(select 1 from public.audit_logs where action = 'MEMBER_INVITED'),
  'la invitación queda auditada'
);

-- ---------------------------------------------------------------------------
-- Aceptar
-- ---------------------------------------------------------------------------
select tests.authenticate_as('editor@studio.test');
select throws_ok(
  $$ select public.accept_invitation(current_setting('tests.invite_token')) $$,
  '42501', null,
  'otro usuario no puede usar la invitación'
);

select tests.authenticate_as('nuevo.qa@studio.test');
select is(
  public.get_invitation(current_setting('tests.invite_token')) ->> 'status',
  'PENDING',
  'la vista previa muestra la invitación pendiente'
);
select is(
  (select count(*)::int from public.my_pending_invitations()),
  1,
  'el invitado ve su invitación pendiente'
);
select is(
  public.accept_invitation(current_setting('tests.invite_token')) ->> 'role',
  'QA_REVIEWER',
  'el invitado acepta y recibe el rol de la invitación'
);
select ok(
  public.has_workspace_role('10000000-0000-4000-a000-000000000001', array['QA_REVIEWER']::public.workspace_role[]),
  'el invitado ya es miembro activo con rol QA_REVIEWER'
);
select throws_ok(
  $$ select public.invite_member('10000000-0000-4000-a000-000000000001', 'otro@studio.test', 'WRITER') $$,
  '42501', null,
  'el nuevo QA no puede invitar'
);

select tests.authenticate_as('productor@studio.test');
select set_config(
  'tests.invite_token_2',
  public.invite_member('10000000-0000-4000-a000-000000000001', 'sin.confirmar@studio.test', 'WRITER') ->> 'token',
  true
);
select lives_ok(
  $$ select public.revoke_invitation((select id from public.workspace_invitations
                                      where email = 'sin.confirmar@studio.test')) $$,
  'el admin revoca una invitación pendiente'
);
select tests.authenticate_as('sin.confirmar@studio.test');
select throws_ok(
  $$ select public.accept_invitation(current_setting('tests.invite_token_2')) $$,
  '22023', null,
  'una invitación revocada no se puede aceptar'
);

-- ---------------------------------------------------------------------------
-- Rol, suspensión y último admin
-- ---------------------------------------------------------------------------
select tests.authenticate_as('productor@studio.test');
select lives_ok(
  $$ select public.change_member_role(
       (select id from public.workspace_members where user_id = tests.user_id('animador@studio.test')),
       'EDITOR') $$,
  'el admin cambia el rol de un miembro'
);
select lives_ok(
  $$ select public.set_member_status(
       (select id from public.workspace_members where user_id = tests.user_id('animador@studio.test')),
       'SUSPENDED') $$,
  'el admin suspende a un miembro'
);
select throws_ok(
  $$ select public.change_member_role(
       (select id from public.workspace_members where user_id = tests.user_id('productor@studio.test')),
       'WRITER') $$,
  '22023', null,
  'no se puede degradar al último PRODUCER_ADMIN'
);
select throws_ok(
  $$ select public.set_member_status(
       (select id from public.workspace_members where user_id = tests.user_id('productor@studio.test')),
       'SUSPENDED') $$,
  '22023', null,
  'no se puede suspender al último PRODUCER_ADMIN'
);

select tests.authenticate_as('animador@studio.test');
select is(
  (select count(*)::int from public.projects),
  0,
  'un miembro suspendido deja de ver los proyectos'
);

select tests.clear_authentication();
select * from finish();
rollback;
