create or replace function public.driver_add_vehicle(p_user_id uuid, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_plate text;
  v_type text;
  v_make text;
  v_model text;
  v_year integer;
  v_color text;
  v_or text;
  v_cr text;
  v_expiry date;
  v_vehicle public.vehicles%rowtype;
  v_link public.vehicle_ownership%rowtype;
begin
  select * into v_profile from public.profiles where id=p_user_id and status='Active' for share;
  if not found then raise exception using errcode='42501', message='Active driver account required.'; end if;
  v_plate := upper(regexp_replace(coalesce(p_fields->>'plate_number',''), '[^A-Za-z0-9]', '', 'g'));
  if length(v_plate)<4 or length(v_plate)>10 then raise exception using errcode='22023', message='Enter a valid plate number (4–10 letters or numbers).'; end if;
  v_plate := regexp_replace(v_plate, '^([A-Z]+)([0-9]+)$', '\1 \2');
  v_type := left(nullif(trim(p_fields->>'vehicle_type'),''),30);
  if v_type is null then v_type := 'Car'; end if;
  v_make := left(trim(coalesce(p_fields->>'make','')),40);
  v_model := left(trim(coalesce(p_fields->>'model','')),40);
  v_or := upper(left(trim(coalesce(p_fields->>'or_number','')),30));
  v_cr := upper(left(trim(coalesce(p_fields->>'cr_number','')),30));
  if v_make='' or v_model='' or v_or='' or v_cr='' then raise exception using errcode='22023', message='Make, model, OR number and CR number are required.'; end if;
  if nullif(trim(coalesce(p_fields->>'year','')),'') is not null then
    if trim(p_fields->>'year') !~ '^[0-9]{4}$' or (p_fields->>'year')::integer<1950 or (p_fields->>'year')::integer>extract(year from now())::integer+1 then
      raise exception using errcode='22023', message='Enter a valid model year.';
    end if;
    v_year := (p_fields->>'year')::integer;
  end if;
  v_color := left(trim(coalesce(p_fields->>'color','')),30);
  if nullif(trim(coalesce(p_fields->>'registration_expiry','')),'') is not null then v_expiry := (p_fields->>'registration_expiry')::date; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_plate));
  if exists(select 1 from public.vehicle_ownership o where upper(regexp_replace(o.plate_number,'[^A-Za-z0-9]','','g'))=v_plate
      and o.user_id=p_user_id and o.ended_at is null and o.verification_status<>'Rejected') then
    raise exception using errcode='23505', message='You already registered that plate.';
  end if;
  if exists(select 1 from public.vehicle_ownership o where upper(regexp_replace(o.plate_number,'[^A-Za-z0-9]','','g'))=v_plate
      and o.verification_status='Verified' and o.ended_at is null) then
    raise exception using errcode='23505', message='That plate is already registered to another verified account. If it is your vehicle, contact the administrator.';
  end if;

  select * into v_vehicle from public.vehicles where upper(regexp_replace(plate_number,'[^A-Za-z0-9]','','g'))=v_plate order by created_at limit 1 for update;
  if not found then
    insert into public.vehicles(id,plate_number,robot_name,vehicle_type,status,make,model,year,color)
    values ('LB-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),v_plate,trim(v_make||' '||v_model),v_type,'Pending Verification',v_make,v_model,v_year,v_color)
    returning * into v_vehicle;
  end if;
  insert into public.vehicle_ownership(id,user_id,vehicle_id,plate_number,vehicle_type,make,model,year,color,or_number,cr_number,registration_expiry,verification_status,effective_from)
  values ('OWN-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),p_user_id,v_vehicle.id,v_plate,v_type,v_make,v_model,v_year,v_color,v_or,v_cr,v_expiry,'Pending',now())
  returning * into v_link;
  return jsonb_build_object('link_id',v_link.id,'plate_number',v_link.plate_number,'vehicle_type',v_link.vehicle_type,'make',v_link.make,
    'model',v_link.model,'year',v_link.year,'color',v_link.color,'registration_expiry',v_link.registration_expiry,
    'verification_status',v_link.verification_status,'registry_status',v_vehicle.status,'added',v_link.created_at);
end;
$$;

create or replace function public.driver_update_vehicle(p_user_id uuid, p_link_id text, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.vehicle_ownership%rowtype;
  v_color text;
  v_expiry date;
begin
  select * into v_link from public.vehicle_ownership where id=p_link_id and user_id=p_user_id and ended_at is null for update;
  if not found then raise exception using errcode='P0002', message='Vehicle not found.'; end if;
  v_color := case when p_fields ? 'color' then left(trim(coalesce(p_fields->>'color','')),30) else v_link.color end;
  v_expiry := v_link.registration_expiry;
  if p_fields ? 'registration_expiry' then
    v_expiry := nullif(trim(coalesce(p_fields->>'registration_expiry','')),'')::date;
  end if;
  update public.vehicle_ownership set color=v_color,registration_expiry=v_expiry where id=v_link.id;
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function public.driver_remove_vehicle(p_user_id uuid, p_link_id text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.vehicle_ownership%rowtype;
begin
  select * into v_link from public.vehicle_ownership where id=p_link_id and user_id=p_user_id and ended_at is null for update;
  if not found then raise exception using errcode='P0002', message='Vehicle not found.'; end if;
  if exists (
    select 1 from public.violations v
    where v.review_status='Confirmed'
      and upper(regexp_replace(v.plate_number,'[^A-Za-z0-9]','','g'))=upper(regexp_replace(v_link.plate_number,'[^A-Za-z0-9]','','g'))
      and coalesce(v.occurred_at,v.created_at)>=coalesce(v_link.effective_from,v_link.created_at)
      and (v_link.ended_at is null or coalesce(v.occurred_at,v.created_at)<v_link.ended_at)
      and (
        not exists(select 1 from public.disputes d where d.violation_id=v.id and d.status='Waived')
        and (exists(select 1 from public.disputes d where d.violation_id=v.id and d.status in ('Open','Upheld'))
          or not exists(select 1 from public.payments p where p.user_id=p_user_id and p.status='Paid' and v.id=any(p.violation_ids)))
      )
  ) then raise exception using errcode='P0001', message='This vehicle has unpaid or disputed penalties. Settle or resolve them before removing it.'; end if;
  update public.vehicle_ownership set ended_at=now() where id=v_link.id;
  if v_link.verification_status='Pending' and not exists (
    select 1 from public.vehicle_ownership o where o.id<>v_link.id and o.ended_at is null and o.verification_status<>'Rejected'
      and upper(regexp_replace(o.plate_number,'[^A-Za-z0-9]','','g'))=upper(regexp_replace(v_link.plate_number,'[^A-Za-z0-9]','','g'))
  ) then
    update public.vehicles set status='Inactive' where id=v_link.vehicle_id and status='Pending Verification';
  end if;
  return jsonb_build_object('ok',true);
end;
$$;

revoke all on function public.driver_add_vehicle(uuid,jsonb) from public,anon,authenticated;
revoke all on function public.driver_update_vehicle(uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.driver_remove_vehicle(uuid,text) from public,anon,authenticated;
grant execute on function public.driver_add_vehicle(uuid,jsonb) to service_role;
grant execute on function public.driver_update_vehicle(uuid,text,jsonb) to service_role;
grant execute on function public.driver_remove_vehicle(uuid,text) to service_role;
