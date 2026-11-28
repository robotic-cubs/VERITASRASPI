-- Persist the admin dashboard's "clear latest feed" cutoff in Supabase.
-- Detection history remains intact; only rows at or before each camera cutoff
-- are hidden from the live feed view.
create table if not exists public.feed_state (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

alter table public.feed_state enable row level security;
revoke all on public.feed_state from public, anon, authenticated;
grant select, insert, update, delete on public.feed_state to service_role;

create or replace function public.admin_clear_feed(
  p_camera_id text,
  p_reviewer text,
  p_actor_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_detection record;
  v_cleared jsonb := '{}'::jsonb;
  v_scope text := coalesce(nullif(p_camera_id, ''), 'all cameras');
begin
  for v_detection in
    select d.camera_id, coalesce(max(d.detected_at), max(d.created_at), now()) as cutoff
    from public.detections d
    where d.camera_id is not null
      and (p_camera_id is null or p_camera_id = '' or p_camera_id = 'all' or d.camera_id = p_camera_id)
    group by d.camera_id
  loop
    insert into public.feed_state(key, value, updated_at, updated_by)
    values ('cleared:' || v_detection.camera_id, v_detection.cutoff::text, now(), p_reviewer)
    on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at,
      updated_by = excluded.updated_by;
    v_cleared := v_cleared || jsonb_build_object(v_detection.camera_id, v_detection.cutoff);
  end loop;

  insert into public.audit_log(action, record_id, reviewer, remarks, actor_id, details)
  values ('Cleared live feed', v_scope, p_reviewer,
    'Display cutoff only. Detection, violation, vehicle and camera history was kept.', p_actor_id,
    jsonb_build_object('source', 'admin-dashboard', 'cleared', v_cleared));
  return v_cleared;
end;
$$;
revoke all on function public.admin_clear_feed(text, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_clear_feed(text, text, uuid) to service_role;

create or replace function public.admin_unregister_vehicle(
  p_vehicle_id text,
  p_reviewer text,
  p_actor_id uuid
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_found boolean;
begin
  select exists(select 1 from public.vehicles where id = p_vehicle_id) into v_found;
  if not v_found then return false; end if;

  -- Keep ownership decision history and plate records while removing this
  -- vehicle from the active registry.
  update public.vehicle_ownership set vehicle_id = null where vehicle_id = p_vehicle_id;
  delete from public.vehicles where id = p_vehicle_id;
  insert into public.audit_log(action, record_id, reviewer, remarks, actor_id, details)
  values ('Unregistered', p_vehicle_id, p_reviewer, '', p_actor_id,
    jsonb_build_object('source', 'admin-dashboard'));
  return true;
end;
$$;
revoke all on function public.admin_unregister_vehicle(text, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_unregister_vehicle(text, text, uuid) to service_role;
