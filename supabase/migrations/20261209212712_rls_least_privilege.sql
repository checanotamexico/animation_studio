create function public.roles_episode_management() returns public.workspace_role[]
language sql immutable set search_path = '' as $$
  select array['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'WRITER']::public.workspace_role[];
$$;

create function public.roles_scene_edit() returns public.workspace_role[]
language sql immutable set search_path = '' as $$
  select array['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'WRITER', 'ANIMATOR_3D', 'EDITOR']::public.workspace_role[];
$$;

create function public.roles_asset_edit() returns public.workspace_role[]
language sql immutable set search_path = '' as $$
  select array['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'CHARACTER_DESIGNER', 'ANIMATOR_3D', 'EDITOR']::public.workspace_role[];
$$;

create function public.roles_generation() returns public.workspace_role[]
language sql immutable set search_path = '' as $$
  select array['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'WRITER', 'CHARACTER_DESIGNER', 'ANIMATOR_3D', 'EDITOR']::public.workspace_role[];
$$;

create function public.roles_approval() returns public.workspace_role[]
language sql immutable set search_path = '' as $$
  select array['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR']::public.workspace_role[];
$$;

create function public.roles_review_decision() returns public.workspace_role[]
language sql immutable set search_path = '' as $$
  select array['PRODUCER_ADMIN', 'CREATIVE_DIRECTOR', 'QA_REVIEWER']::public.workspace_role[];
$$;

drop policy episodes_all_member on public.episodes;
create policy episodes_read on public.episodes for select to authenticated
  using (public.is_active_workspace_member(public.project_workspace_id(project_id)));
create policy episodes_insert on public.episodes for insert to authenticated
  with check (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_episode_management()));
create policy episodes_update on public.episodes for update to authenticated
  using (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_episode_management()))
  with check (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_episode_management()));
create policy episodes_delete on public.episodes for delete to authenticated
  using (public.has_workspace_role(public.project_workspace_id(project_id), array['PRODUCER_ADMIN']::public.workspace_role[]));

drop policy scenes_all_member on public.scenes;
create policy scenes_read on public.scenes for select to authenticated
  using (public.is_active_workspace_member(public.episode_workspace_id(episode_id)));
create policy scenes_insert on public.scenes for insert to authenticated
  with check (public.has_workspace_role(public.episode_workspace_id(episode_id), public.roles_scene_edit()));
create policy scenes_update on public.scenes for update to authenticated
  using (public.has_workspace_role(public.episode_workspace_id(episode_id), public.roles_scene_edit()))
  with check (public.has_workspace_role(public.episode_workspace_id(episode_id), public.roles_scene_edit()));
create policy scenes_delete on public.scenes for delete to authenticated
  using (public.has_workspace_role(public.episode_workspace_id(episode_id), public.roles_scene_edit())
    and status <> 'APPROVED');

drop policy shots_all_member on public.shots;
create policy shots_read on public.shots for select to authenticated
  using (public.is_active_workspace_member(public.scene_workspace_id(scene_id)));
create policy shots_insert on public.shots for insert to authenticated
  with check (public.has_workspace_role(public.scene_workspace_id(scene_id), public.roles_scene_edit()));
create policy shots_update on public.shots for update to authenticated
  using (public.has_workspace_role(public.scene_workspace_id(scene_id), public.roles_scene_edit()))
  with check (public.has_workspace_role(public.scene_workspace_id(scene_id), public.roles_scene_edit()));
create policy shots_delete on public.shots for delete to authenticated
  using (public.has_workspace_role(public.scene_workspace_id(scene_id), public.roles_scene_edit()));

drop policy characters_all_member on public.characters;
create policy characters_read on public.characters for select to authenticated
  using (public.is_active_workspace_member(public.project_workspace_id(project_id)));
create policy characters_insert on public.characters for insert to authenticated
  with check (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_asset_edit()));
create policy characters_update on public.characters for update to authenticated
  using (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_asset_edit()))
  with check (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_asset_edit()));
create policy characters_delete on public.characters for delete to authenticated
  using (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_approval()));

drop policy assets_all_member on public.assets;
create policy assets_read on public.assets for select to authenticated
  using (public.is_active_workspace_member(public.project_workspace_id(project_id)));
create policy assets_insert on public.assets for insert to authenticated
  with check (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_asset_edit()));
create policy assets_update on public.assets for update to authenticated
  using (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_asset_edit()))
  with check (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_asset_edit()));
create policy assets_delete on public.assets for delete to authenticated
  using (public.has_workspace_role(public.project_workspace_id(project_id), public.roles_asset_edit())
    and status <> 'APPROVED');

drop policy scene_asset_links_all_member on public.scene_asset_links;
create policy scene_asset_links_read on public.scene_asset_links for select to authenticated
  using (public.is_active_workspace_member(public.scene_workspace_id(scene_id))
    and public.scene_workspace_id(scene_id) = public.asset_workspace_id(asset_id));
create policy scene_asset_links_insert on public.scene_asset_links for insert to authenticated
  with check (public.has_workspace_role(public.scene_workspace_id(scene_id), public.roles_scene_edit())
    and public.scene_workspace_id(scene_id) = public.asset_workspace_id(asset_id));
create policy scene_asset_links_delete on public.scene_asset_links for delete to authenticated
  using (public.has_workspace_role(public.scene_workspace_id(scene_id), public.roles_scene_edit())
    and exists (select 1 from public.scenes s where s.id = scene_id and s.status <> 'APPROVED'));

drop policy generation_tasks_all_member on public.generation_tasks;
create policy generation_tasks_read on public.generation_tasks for select to authenticated
  using (public.is_active_workspace_member(workspace_id));
create policy generation_tasks_insert on public.generation_tasks for insert to authenticated
  with check (public.has_workspace_role(workspace_id, public.roles_generation())
    and created_by = (select auth.uid())
    and status = 'QUEUED' and result_uri is null
    and (scene_id is null or public.scene_workspace_id(scene_id) = workspace_id)
    and (asset_id is null or public.asset_workspace_id(asset_id) = workspace_id));

revoke update, delete on public.generation_tasks from authenticated;
revoke update on public.scene_asset_links from authenticated;

create function public.require_draft_episode() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status <> 'DRAFT' then
    raise exception 'Los episodios deben crearse en DRAFT.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger require_draft_episode before insert on public.episodes
  for each row execute function public.require_draft_episode();

create function public.guard_asset_decision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status in ('APPROVED', 'OBSOLETE')
     and (tg_op = 'INSERT' or new.status is distinct from old.status)
     and not public.has_workspace_role(public.project_workspace_id(new.project_id), public.roles_approval()) then
    raise exception 'Se requiere un aprobador para decidir sobre el activo.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_asset_decision before insert or update of status on public.assets
  for each row execute function public.guard_asset_decision();

drop policy studio_assets_update_member on storage.objects;
drop policy studio_assets_delete_admin on storage.objects;
create policy studio_assets_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'studio-assets'
    and (owner_id = (select auth.uid())::text
         or public.has_workspace_role(public.storage_object_workspace_id(name), public.roles_approval()))
    and public.is_active_workspace_member(public.storage_object_workspace_id(name))
  );

alter type public.review_decision add value if not exists 'QA_RECOMMENDED';
alter table public.scenes add column approved_task_id uuid references public.generation_tasks(id) on delete restrict;
alter table public.reviews
  add column resolved_by uuid references auth.users(id) on delete restrict,
  add column resolved_at timestamptz;

create function public.guard_scene_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'DRAFT' and new.approved_task_id is null then return new; end if;
  elsif new.status is not distinct from old.status
        and new.approved_task_id is not distinct from old.approved_task_id then
    return new;
  elsif current_user = 'postgres' and current_setting('app.via_review_rpc', true) = 'on' then
    return new;
  elsif new.approved_task_id is not distinct from old.approved_task_id then
    if current_user = 'service_role' and new.status not in ('APPROVED', 'CHANGES_REQUESTED') then
      return new;
    elsif old.status in ('DRAFT', 'READY_TO_GENERATE') and new.status in ('DRAFT', 'READY_TO_GENERATE') then
      return new;
    end if;
  end if;
  raise exception 'Transición o selección de toma de escena no autorizada.' using errcode = '42501';
end;
$$;
create trigger guard_scene_status before insert or update of status, approved_task_id on public.scenes
  for each row execute function public.guard_scene_status();

drop policy reviews_all_member on public.reviews;
create policy reviews_read on public.reviews for select to authenticated
  using (public.is_active_workspace_member(workspace_id));
create policy reviews_comment on public.reviews for insert to authenticated
  with check (
    decision = 'COMMENTED' and reviewer_id = (select auth.uid()) and created_by = (select auth.uid())
    and public.is_active_workspace_member(workspace_id)
    and severity = 'INFO' and resolved_by is null and resolved_at is null
    and case target_type::text
      when 'SCENE' then public.scene_workspace_id(target_id) = workspace_id
      when 'EPISODE' then public.episode_workspace_id(target_id) = workspace_id
      when 'ASSET' then public.asset_workspace_id(target_id) = workspace_id
      when 'EXPORT' then exists (select 1 from public.exports e where e.id = target_id and e.workspace_id = reviews.workspace_id)
      else false
    end
    and (generation_task_id is null or exists (
      select 1 from public.generation_tasks t
      where t.id = generation_task_id and t.scene_id = target_id
        and t.workspace_id = reviews.workspace_id and reviews.target_type = 'SCENE'
    ))
  );
create policy reviews_resolve on public.reviews for update to authenticated
  using (public.has_workspace_role(workspace_id, public.roles_review_decision()))
  with check (public.has_workspace_role(workspace_id, public.roles_review_decision()));
revoke update, delete on public.reviews from authenticated;
grant update (is_resolved) on public.reviews to authenticated;

create function public.guard_review_resolution() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - 'is_resolved') <> (to_jsonb(old) - 'is_resolved') then
    raise exception 'Solo puede cambiar is_resolved.' using errcode = '42501';
  end if;
  if new.is_resolved is distinct from old.is_resolved then
    new.resolved_by := case when new.is_resolved then auth.uid() end;
    new.resolved_at := case when new.is_resolved then now() end;
  end if;
  return new;
end;
$$;
create trigger guard_review_resolution before update on public.reviews
  for each row execute function public.guard_review_resolution();

create function public.submit_scene_review(
  p_scene_id uuid, p_task_id uuid, p_decision public.review_decision,
  p_severity public.review_severity, p_comments text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_id uuid;
  v_severity public.review_severity;
  v_flag text := current_setting('app.via_review_rpc', true);
begin
  perform 1 from public.scenes where id = p_scene_id for update;
  v_workspace := public.scene_workspace_id(p_scene_id);
  if not (coalesce(public.has_workspace_role(v_workspace, case
       when p_decision::text in ('APPROVED', 'CHANGES_REQUESTED') then public.roles_approval()
       else public.roles_review_decision() end), false)
     or (p_decision = 'COMMENTED' and coalesce(p_severity, 'INFO') = 'INFO'
         and public.is_active_workspace_member(v_workspace)))
     or p_decision is null
     or p_decision::text not in ('APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'QA_RECOMMENDED') then
    raise exception 'Decisión de revisión no autorizada.' using errcode = '42501';
  end if;
  if p_task_id is not null and not exists (
    select 1 from public.generation_tasks
    where id = p_task_id and scene_id = p_scene_id and workspace_id = v_workspace and status = 'COMPLETED'
  ) then
    raise exception 'La toma debe pertenecer a la escena y estar completada.' using errcode = '22023';
  end if;
  if p_decision = 'APPROVED' and exists (
    select 1 from public.reviews where workspace_id = v_workspace
    and target_type = 'SCENE' and target_id = p_scene_id and severity = 'CRITICAL' and not is_resolved
  ) then
    raise exception 'La escena tiene defectos críticos sin resolver.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_comments, '')) > 2000
     or (p_decision = 'CHANGES_REQUESTED' and char_length(trim(coalesce(p_comments, ''))) < 3) then
    raise exception 'Comentario de revisión inválido.' using errcode = '22023';
  end if;
  v_severity := case when p_decision = 'APPROVED' then 'INFO'::public.review_severity
    when p_decision = 'CHANGES_REQUESTED' and coalesce(p_severity, 'INFO') = 'INFO' then 'MINOR'::public.review_severity
    else coalesce(p_severity, 'INFO') end;
  insert into public.reviews (
    workspace_id, target_type, target_id, generation_task_id, reviewer_id,
    decision, severity, comments, is_resolved, created_by
  ) values (
    v_workspace, 'SCENE', p_scene_id, p_task_id, auth.uid(),
    p_decision, v_severity, nullif(trim(p_comments), ''), v_severity = 'INFO', auth.uid()
  ) returning id into v_id;
  if p_decision in ('APPROVED', 'CHANGES_REQUESTED') then
    perform set_config('app.via_review_rpc', 'on', true);
    perform set_config('app.scene_review_id', v_id::text, true);
    update public.scenes set status = p_decision::text::public.scene_status,
      approved_task_id = case when p_decision = 'APPROVED' then p_task_id end
    where id = p_scene_id;
    perform set_config('app.scene_review_id', '', true);
    perform set_config('app.via_review_rpc', coalesce(v_flag, ''), true);
  end if;
  return v_id;
end;
$$;
revoke all on function public.submit_scene_review(uuid, uuid, public.review_decision, public.review_severity, text) from public, anon;
grant execute on function public.submit_scene_review(uuid, uuid, public.review_decision, public.review_severity, text) to authenticated;

-- Enforce retention even when Storage is accessed by a trusted backend.
create function public.guard_studio_object() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.bucket_id = 'studio-assets' and (
    exists (select 1 from public.assets where status = 'APPROVED' and uri = old.name)
    or exists (select 1 from public.exports where status = 'APPROVED' and old.name in (master_uri, bundle_uri))
  ) then
    raise exception 'El objeto pertenece a un activo o exportación aprobada.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger guard_studio_object before update or delete on storage.objects
  for each row execute function public.guard_studio_object();

create function public.guard_export_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'APPROVED' then
      raise exception 'Una exportación aprobada es inmutable.' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'PENDING' or new.approved_by is not null or new.approved_at is not null then
      raise exception 'La exportación debe iniciar en PENDING.' using errcode = '42501';
    end if;
    return new;
  end if;
  if old.status = 'APPROVED'
     or (new.workspace_id, new.project_id, new.episode_id) is distinct from
        (old.workspace_id, old.project_id, old.episode_id) then
    raise exception 'La exportación es inmutable.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status and not (
    (old.status = 'PENDING' and new.status = 'PROCESSING')
    or (old.status = 'PROCESSING' and new.status = 'VALIDATING')
    or (old.status = 'VALIDATING' and new.status in ('APPROVED', 'FAILED'))
  ) then
    raise exception 'Transición de exportación inválida.' using errcode = '22023';
  end if;
  if new.status = 'APPROVED' then
    if not coalesce(public.has_workspace_role(new.workspace_id, public.roles_approval()), false) then
      raise exception 'Solo un aprobador puede aprobar la exportación.' using errcode = '42501';
    end if;
    new.approved_by := auth.uid();
    new.approved_at := now();
  elsif new.approved_by is not null or new.approved_at is not null then
    raise exception 'La exportación todavía no está aprobada.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_export_status before insert or update or delete on public.exports
  for each row execute function public.guard_export_status();

create function public.stage_episode_export(
  p_project_id uuid, p_episode_id uuid, p_version integer, p_preset text,
  p_format text, p_resolution text, p_destination text, p_master_uri text,
  p_bundle_uri text, p_duration integer, p_metadata jsonb
) returns uuid language plpgsql set search_path = '' as $$
declare
  v_workspace uuid := public.project_workspace_id(p_project_id);
  v_id uuid;
begin
  insert into public.exports (workspace_id, project_id, episode_id, version_number,
    preset, format, resolution, destination, master_uri, bundle_uri, duration_sec, metadata, created_by)
  values (v_workspace, p_project_id, p_episode_id, p_version, p_preset, p_format,
    p_resolution, p_destination, p_master_uri, p_bundle_uri, p_duration, p_metadata, auth.uid())
  returning id into v_id;
  update public.exports set status = 'PROCESSING' where id = v_id;
  update public.exports set status = 'VALIDATING' where id = v_id;
  return v_id;
end;
$$;
revoke all on function public.stage_episode_export(uuid, uuid, integer, text, text, text, text, text, text, integer, jsonb) from public, anon;
grant execute on function public.stage_episode_export(uuid, uuid, integer, text, text, text, text, text, text, integer, jsonb) to authenticated;

create function public.approve_export(p_export_id uuid, p_comments text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_export public.exports;
begin
  select * into v_export from public.exports where id = p_export_id for update;
  if not coalesce(public.has_workspace_role(v_export.workspace_id, public.roles_approval()), false) then
    raise exception 'Aprobación de exportación no autorizada.' using errcode = '42501';
  end if;
  if v_export.status <> 'APPROVED' then
    update public.exports set status = 'APPROVED' where id = p_export_id;
    update public.episodes set status = 'EXPORTED' where id = v_export.episode_id
      and status in ('APPROVED', 'EXPORTED');
    if not found then
      raise exception 'Solo puede exportarse un episodio aprobado.' using errcode = '22023';
    end if;
    insert into public.reviews (workspace_id, target_type, target_id, reviewer_id,
      decision, comments, is_resolved, created_by)
    values (v_export.workspace_id, 'EXPORT', p_export_id, auth.uid(),
      'APPROVED', p_comments, true, auth.uid());
  end if;
  return p_export_id;
end;
$$;
revoke all on function public.approve_export(uuid, text) from public, anon;
grant execute on function public.approve_export(uuid, text) to authenticated;

create function public.cancel_generation_task(p_task_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
begin
  select workspace_id into v_workspace from public.generation_tasks where id = p_task_id;
  if not coalesce(public.has_workspace_role(v_workspace, public.roles_generation()), false) then
    raise exception 'Cancelación de tarea no autorizada.' using errcode = '42501';
  end if;
  update public.generation_tasks set status = 'CANCELLED', completed_at = now()
    where id = p_task_id and status = 'QUEUED';
  if not found then
    raise exception 'Solo se pueden cancelar tareas en cola.' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.cancel_generation_task(uuid) from public, anon;
grant execute on function public.cancel_generation_task(uuid) to authenticated;

drop policy audit_logs_insert_member on public.audit_logs;
revoke insert, update, delete, truncate on public.audit_logs from public, anon, authenticated, service_role;
-- Preserve history after domain rows and Auth users are removed.
alter table public.audit_logs
  alter column workspace_id drop not null,
  drop constraint audit_logs_workspace_id_fkey,
  drop constraint audit_logs_user_id_fkey,
  drop constraint audit_logs_created_by_fkey;

create function public.guard_audit_logs() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'El registro de auditoría es inmutable.' using errcode = '42501';
end;
$$;
create trigger guard_audit_logs before update or delete or truncate on public.audit_logs
  for each statement execute function public.guard_audit_logs();

create function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_id uuid := coalesce((v_row->>'id')::uuid, (v_row->>'scene_id')::uuid);
  v_workspace uuid;
  v_changes jsonb;
  v_review uuid;
begin
  v_workspace := case tg_table_name
    when 'workspaces' then v_id
    when 'episodes' then public.project_workspace_id((v_row->>'project_id')::uuid)
    when 'characters' then public.project_workspace_id((v_row->>'project_id')::uuid)
    when 'assets' then public.project_workspace_id((v_row->>'project_id')::uuid)
    when 'scenes' then public.episode_workspace_id((v_row->>'episode_id')::uuid)
    when 'scripts' then public.episode_workspace_id((v_row->>'episode_id')::uuid)
    when 'shots' then public.scene_workspace_id((v_row->>'scene_id')::uuid)
    when 'scene_asset_links' then coalesce(public.scene_workspace_id(v_id), public.asset_workspace_id((v_row->>'asset_id')::uuid))
    else (v_row->>'workspace_id')::uuid
  end;
  if v_workspace is null and tg_op = 'DELETE' then
    select workspace_id into v_workspace from public.audit_logs
    where entity_type = tg_table_name and entity_id = v_id and workspace_id is not null
    order by created_at desc limit 1;
  end if;
  select jsonb_object_agg(key, jsonb_build_object('old', v_old->key, 'new', v_new->key))
    into v_changes
    from jsonb_object_keys(v_row) as keys(key)
    where key = any(array[
      'id', 'workspace_id', 'project_id', 'episode_id', 'scene_id', 'asset_id', 'character_id',
      'target_id', 'target_type', 'generation_task_id', 'approved_task_id', 'created_by',
      'status', 'role', 'decision', 'severity', 'is_resolved', 'resolved_by', 'resolved_at',
      'approved_by', 'approved_at', 'order_index', 'version_number', 'progress', 'number',
      'uri', 'master_uri', 'bundle_uri', 'result_uri', 'duration_sec', 'target_duration_sec',
      'format', 'type', 'provider', 'model', 'preset', 'user_id'
    ])
    and (v_old->key is distinct from v_new->key);
  if tg_op = 'UPDATE' and (v_old - 'updated_at') = (v_new - 'updated_at') then return null; end if;
  if tg_table_name = 'scenes' and tg_op = 'UPDATE' then
    v_review := nullif(current_setting('app.scene_review_id', true), '')::uuid;
  end if;
  insert into public.audit_logs (workspace_id, user_id, action, entity_type, entity_id, created_by, metadata)
  values (v_workspace, auth.uid(), tg_op, tg_table_name, v_id, auth.uid(),
    jsonb_build_object('changes', coalesce(v_changes, '{}'::jsonb),
      'actor', coalesce(auth.uid()::text, 'system'))
    || case when v_review is null then '{}'::jsonb else (
      select jsonb_build_object('review_id', id, 'comments', comments)
      from public.reviews where id = v_review
    ) end);
  return null;
end;
$$;

do $$
declare
  v_table text;
begin
  foreach v_table in array array['workspaces', 'workspace_members', 'projects', 'episodes',
    'scripts', 'scenes', 'shots', 'characters', 'assets', 'scene_asset_links',
    'generation_tasks', 'prompt_templates', 'reviews', 'exports']
  loop
    execute format('create trigger audit_row_change after insert or update or delete on public.%I
      for each row execute function public.audit_row_change()', v_table);
  end loop;
end;
$$;

create function public.log_event(p_workspace_id uuid, p_action text, p_entity_type text, p_entity_id uuid, p_metadata jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_action is distinct from 'EXPORT_DOWNLOADED' or p_entity_type is distinct from 'export'
    or not public.is_active_workspace_member(p_workspace_id) or not exists (
      select 1 from public.exports where id = p_entity_id and workspace_id = p_workspace_id and status = 'APPROVED'
    ) then
    raise exception 'Evento no autorizado.' using errcode = '42501';
  end if;
  insert into public.audit_logs (workspace_id, user_id, action, entity_type, entity_id, metadata, created_by)
  values (p_workspace_id, auth.uid(), p_action, p_entity_type, p_entity_id, coalesce(p_metadata, '{}'::jsonb), auth.uid());
end;
$$;
revoke all on function public.log_event(uuid, text, text, uuid, jsonb) from public, anon;
grant execute on function public.log_event(uuid, text, text, uuid, jsonb) to authenticated;

create function public.audit_auth_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_action text := new.payload->>'action';
begin
  if coalesce(v_action, '') !~ '(login|logout|sign_in|sign_out|fail)' then return null; end if;
  if pg_input_is_valid(new.payload->>'actor_id', 'uuid') then
    v_user := (new.payload->>'actor_id')::uuid;
  end if;
  insert into public.audit_logs (workspace_id, user_id, action, entity_type, entity_id, created_at, metadata)
  select m.workspace_id, v_user, v_action, 'auth', new.id, coalesce(new.created_at, now()), '{}'::jsonb
  from (select 1) seed left join public.workspace_members m
    on m.user_id = v_user and m.status = 'ACTIVE'
  on conflict do nothing;
  return null;
end;
$$;
create trigger audit_auth_entry after insert on auth.audit_log_entries
  for each row execute function public.audit_auth_entry();

revoke execute on function public.audit_row_change(), public.audit_auth_entry(),
  public.guard_studio_object() from public, anon, authenticated;


CREATE OR REPLACE FUNCTION public.check_episode_quality_gates(p_episode_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_total_scenes INTEGER := 0;
  v_approved_scenes INTEGER := 0;
  v_has_approved_script BOOLEAN := FALSE;
  v_unapproved_linked_assets INTEGER := 0;
  v_open_critical_defects INTEGER := 0;
BEGIN
  IF NOT coalesce(public.is_active_workspace_member(public.episode_workspace_id(p_episode_id)), false) THEN
    RAISE EXCEPTION 'Se requiere membresía activa.' USING ERRCODE = '42501';
  END IF;
  SELECT
    COUNT(*)::INTEGER,
    COUNT(*) FILTER (WHERE s.status = 'APPROVED')::INTEGER
  INTO v_total_scenes, v_approved_scenes
  FROM public.scenes s
  WHERE s.episode_id = p_episode_id;

  SELECT EXISTS (
    SELECT 1
    FROM public.scripts sc
    WHERE sc.episode_id = p_episode_id
      AND sc.status = 'APPROVED'
  )
  INTO v_has_approved_script;

  SELECT COUNT(DISTINCT sal.asset_id)::INTEGER
  INTO v_unapproved_linked_assets
  FROM public.scene_asset_links sal
  JOIN public.scenes s ON s.id = sal.scene_id
  JOIN public.assets a ON a.id = sal.asset_id
  WHERE s.episode_id = p_episode_id
    AND a.status <> 'APPROVED';

  SELECT COUNT(*)::INTEGER
  INTO v_open_critical_defects
  FROM public.reviews r
  WHERE r.severity = 'CRITICAL'
    AND r.is_resolved = FALSE
    AND (
      (r.target_type = 'EPISODE' AND r.target_id = p_episode_id)
      OR (
        r.target_type = 'SCENE'
        AND r.target_id IN (
          SELECT s.id FROM public.scenes s WHERE s.episode_id = p_episode_id
        )
      )
    );

  RETURN jsonb_build_object(
    'episode_id', p_episode_id,
    'has_approved_script', v_has_approved_script,
    'total_scenes', v_total_scenes,
    'approved_scenes', v_approved_scenes,
    'all_scenes_approved', (v_total_scenes > 0 AND v_total_scenes = v_approved_scenes),
    'unapproved_linked_assets', v_unapproved_linked_assets,
    'all_linked_assets_approved', (v_unapproved_linked_assets = 0),
    'open_critical_defects', v_open_critical_defects,
    'zero_critical_defects', (v_open_critical_defects = 0),
    'can_approve', (
      v_has_approved_script
      AND v_total_scenes > 0
      AND v_total_scenes = v_approved_scenes
      AND v_unapproved_linked_assets = 0
      AND v_open_critical_defects = 0
    )
  );
END;
$$;
revoke execute on function public.check_episode_quality_gates(uuid) from public, anon;


create function public.approve_review_target(p_target_type public.review_target_type, p_target_id uuid, p_comments text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_status text;
  v_episode uuid;
  v_id uuid;
begin
  case p_target_type
    when 'EPISODE' then
      select public.project_workspace_id(project_id), status::text into v_workspace, v_status
      from public.episodes where id = p_target_id for update;
    when 'SCRIPT' then
      select episode_id into v_episode from public.scripts where id = p_target_id;
      -- Serialize approval of versions within the same episode.
      perform 1 from public.episodes where id = v_episode for update;
      select public.episode_workspace_id(episode_id), status::text into v_workspace, v_status
      from public.scripts where id = p_target_id for update;
    when 'ASSET' then
      select public.project_workspace_id(project_id), status::text into v_workspace, v_status
      from public.assets where id = p_target_id for update;
    else raise exception 'Tipo de revisión no admitido.' using errcode = '22023';
  end case;
  if not coalesce(public.has_workspace_role(v_workspace, public.roles_approval()), false) then
    raise exception 'Aprobación no autorizada.' using errcode = '42501';
  end if;
  if v_status in ('APPROVED', 'EXPORTED') then
    select id into v_id from public.reviews
    where target_type = p_target_type and target_id = p_target_id and decision = 'APPROVED'
    order by created_at desc limit 1;
    return v_id;
  end if;
  if v_status = 'OBSOLETE' then
    raise exception 'La versión obsoleta no se puede aprobar.' using errcode = '22023';
  end if;
  case p_target_type
    when 'EPISODE' then
      if not (public.check_episode_quality_gates(p_target_id)->>'can_approve')::boolean then
        raise exception 'Puertas de calidad incompletas.' using errcode = '22023';
      end if;
      update public.episodes set status = 'APPROVED' where id = p_target_id;
    when 'SCRIPT' then
      update public.scripts set status = 'OBSOLETE'
        where episode_id = v_episode and status = 'APPROVED' and id <> p_target_id;
      update public.scripts set status = 'APPROVED' where id = p_target_id;
    when 'ASSET' then
      update public.assets set status = 'APPROVED' where id = p_target_id;
  end case;
  insert into public.reviews (workspace_id, target_type, target_id, reviewer_id,
    decision, comments, is_resolved, created_by)
  values (v_workspace, p_target_type, p_target_id, auth.uid(), 'APPROVED',
    p_comments, true, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.approve_review_target(public.review_target_type, uuid, text) from public, anon;
grant execute on function public.approve_review_target(public.review_target_type, uuid, text) to authenticated;

-- Auth only persists the events it emits to auth.audit_log_entries. The
-- server records rejected password attempts at the application's entry point.
create function public.log_password_sign_in_failure()
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs (action, entity_type, entity_id, metadata)
  values ('login_failed', 'auth', gen_random_uuid(), '{"provider":"password"}'::jsonb);
$$;
revoke all on function public.log_password_sign_in_failure() from public, anon, authenticated;
grant execute on function public.log_password_sign_in_failure() to service_role;


-- Keep export objects private in Storage throughout validation.
create policy studio_assets_read_published_exports on storage.objects
  as restrictive for select to authenticated
  using (
    bucket_id <> 'studio-assets'
    or not exists (
      select 1 from public.exports e
      where e.status <> 'APPROVED'
        and e.workspace_id = public.storage_object_workspace_id(name)
        and name in (e.master_uri, e.bundle_uri)
    )
  );

-- BYPASSRLS does not grant table access on projects with restricted defaults.
grant select, update on public.generation_tasks, public.scenes to service_role;
