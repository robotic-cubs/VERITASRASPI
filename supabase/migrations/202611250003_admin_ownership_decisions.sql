-- Enforce the one-active-owner rule in the database as well as in the API.
create unique index if not exists vehicle_ownership_one_active_verified_plate
  on public.vehicle_ownership (upper(regexp_replace(plate_number, '[^A-Za-z0-9]', '', 'g')))
  where verification_status = 'Verified' and ended_at is null;

-- Rejected claims may outlive the provisional registry row that they created.
alter table public.vehicle_ownership
  drop constraint if exists vehicle_ownership_vehicle_id_fkey;
alter table public.vehicle_ownership
  add constraint vehicle_ownership_vehicle_id_fkey
  foreign key (vehicle_id) references public.vehicles(id) on delete set null;

create or replace function public.admin_decide_vehicle_ownership(
  p_link_id text,
  p_decision text,
  p_actor_id uuid,
  p_actor_email text,
  p_effective_from timestamptz default null,
  p_remarks text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  claim public.vehicle_ownership%rowtype;
  registry public.vehicles%rowtype;
  v_plate text;
  v_effective_from timestamptz;
  v_decided_at timestamptz := now();
  v_remarks text := left(coalesce(p_remarks, ''), 300);
  v_vehicle_id text;
  v_next_number integer;
  v_audit_action text;
  v_audit_remarks text;
begin
  if p_decision not in ('verify', 'reject', 'end') then
    raise exception using errcode = '22023', message = 'Unknown ownership decision.';
  end if;

  select * into claim from public.vehicle_ownership where id = p_link_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Claim not found.';
  end if;
  v_plate := upper(regexp_replace(claim.plate_number, '[^A-Za-z0-9]', '', 'g'));

  if p_decision = 'verify' then
    if claim.verification_status <> 'Pending' then
      raise exception using errcode = 'P0001', message = 'Claim is no longer pending.';
    end if;
    if exists (
      select 1 from public.vehicle_ownership other
      where other.id <> claim.id
        and upper(regexp_replace(other.plate_number, '[^A-Za-z0-9]', '', 'g')) = v_plate
        and other.verification_status = 'Verified' and other.ended_at is null
    ) then
      raise exception using errcode = 'P0001', message = 'This plate already has a verified owner. End that ownership first.';
    end if;

    v_effective_from := coalesce(p_effective_from, claim.effective_from, v_decided_at);
    update public.vehicle_ownership
      set verification_status = 'Verified', effective_from = v_effective_from,
          decided_by = p_actor_id, decided_at = v_decided_at, remarks = v_remarks
      where id = claim.id
      returning * into claim;

    update public.vehicle_ownership
      set verification_status = 'Rejected', decided_by = p_actor_id,
          decided_at = v_decided_at, remarks = 'Another owner was verified for this plate.'
      where id <> claim.id
        and upper(regexp_replace(plate_number, '[^A-Za-z0-9]', '', 'g')) = v_plate
        and verification_status = 'Pending' and ended_at is null;

    select * into registry from public.vehicles
      where upper(regexp_replace(plate_number, '[^A-Za-z0-9]', '', 'g')) = v_plate
      order by created_at asc limit 1 for update;
    if not found then
      perform pg_advisory_xact_lock(724232991004);
      select coalesce(max((regexp_match(id, '([0-9]+)$'))[1]::integer), 0) + 1
        into v_next_number from public.vehicles where id ~ '[0-9]+$';
      v_vehicle_id := 'LB-' || lpad(v_next_number::text, 3, '0');
      insert into public.vehicles (id, plate_number, robot_name, vehicle_type, status, make, model, year, color)
        values (v_vehicle_id, claim.plate_number, trim(concat_ws(' ', claim.make, claim.model)),
                coalesce(claim.vehicle_type, 'Car'), 'Active', claim.make, claim.model, claim.year, claim.color);
    else
      v_vehicle_id := registry.id;
      if registry.status = 'Pending Verification' then
        update public.vehicles set status = 'Active' where id = registry.id;
      end if;
    end if;
    update public.vehicle_ownership set vehicle_id = v_vehicle_id where id = claim.id;
    v_audit_action := 'Portal: Ownership verified';
    v_audit_remarks := v_plate || ' owner-since ' || v_effective_from::text || case when v_remarks = '' then '' else ' | ' || v_remarks end;

  elsif p_decision = 'reject' then
    if claim.verification_status <> 'Pending' then
      raise exception using errcode = 'P0001', message = 'Claim is no longer pending.';
    end if;
    if btrim(v_remarks) = '' then
      raise exception using errcode = '22023', message = 'A reason is required to reject a claim.';
    end if;
    update public.vehicle_ownership
      set verification_status = 'Rejected', decided_by = p_actor_id,
          decided_at = v_decided_at, remarks = v_remarks, ended_at = v_decided_at
      where id = claim.id returning * into claim;

    select * into registry from public.vehicles
      where upper(regexp_replace(plate_number, '[^A-Za-z0-9]', '', 'g')) = v_plate
        and status = 'Pending Verification'
      order by created_at asc limit 1 for update;
    if found and not exists (
      select 1 from public.vehicle_ownership other
      where upper(regexp_replace(other.plate_number, '[^A-Za-z0-9]', '', 'g')) = v_plate
        and other.verification_status <> 'Rejected' and other.ended_at is null
    ) then
      delete from public.vehicles where id = registry.id;
    end if;
    v_audit_action := 'Portal: Ownership rejected';
    v_audit_remarks := v_plate || ' | ' || v_remarks;

  else
    if claim.verification_status <> 'Verified' or claim.ended_at is not null then
      raise exception using errcode = 'P0001', message = 'Only an active verified owner can be ended.';
    end if;
    update public.vehicle_ownership
      set ended_at = v_decided_at, decided_by = p_actor_id, decided_at = v_decided_at,
          remarks = coalesce(nullif(v_remarks, ''), 'Ownership ended by administrator.')
      where id = claim.id returning * into claim;
    v_audit_action := 'Portal: Ownership ended';
    v_audit_remarks := v_plate || case when v_remarks = '' then '' else ' | ' || v_remarks end;
  end if;

  insert into public.audit_log (action, record_id, reviewer, remarks, actor_id, details)
    values (v_audit_action, claim.id, p_actor_email, v_audit_remarks, p_actor_id,
            jsonb_build_object('decision', p_decision, 'plate_number', claim.plate_number));
  return to_jsonb(claim);
end;
$$;

revoke all on function public.admin_decide_vehicle_ownership(text, text, uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.admin_decide_vehicle_ownership(text, text, uuid, text, timestamptz, text) to service_role;
