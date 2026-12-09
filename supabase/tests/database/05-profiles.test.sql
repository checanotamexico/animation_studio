-- WP-2.2 (M-03): perfiles visibles entre colegas y editables solo por su dueño.
begin;
select plan(7);

select is(
  (select display_name from public.profiles where user_id = tests.user_id('director@studio.test')),
  'Diego Director',
  'el trigger de auth.users crea el perfil con el nombre del usuario'
);

select tests.authenticate_as('qa@studio.test');
select is(
  (select count(*)::int from public.profiles),
  7,
  'un miembro ve los perfiles de sus 7 colegas (incluido el propio)'
);
select is(
  (select count(*)::int from public.profiles where user_id = tests.user_id('externo@otro-estudio.test')),
  0,
  'no ve perfiles de otros workspaces'
);

select lives_ok(
  $$ update public.profiles set display_name = 'Quetzalli (QA)' where user_id = auth.uid() $$,
  'cada usuario edita su nombre'
);
select is(
  (select display_name from public.profiles where user_id = auth.uid()),
  'Quetzalli (QA)',
  'el nombre se actualizó'
);

update public.profiles set display_name = 'Hackeado' where user_id = tests.user_id('director@studio.test');
select is(
  (select display_name from public.profiles where user_id = tests.user_id('director@studio.test')),
  'Diego Director',
  'no se puede editar el perfil de otro usuario'
);
select throws_ok(
  $$ update public.profiles set email = 'falso@studio.test' where user_id = auth.uid() $$,
  '42501', null,
  'el correo del perfil no es editable'
);

select tests.clear_authentication();
select * from finish();
rollback;
