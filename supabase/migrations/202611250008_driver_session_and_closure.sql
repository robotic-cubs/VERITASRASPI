alter table public.profiles
  add column if not exists auth_sessions_valid_after timestamptz;

create or replace function public.driver_close_account(p_user_id uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_closed_email text;
begin
  select * into v_profile from public.profiles where id=p_user_id and status='Active' for update;
  if not found then raise exception using errcode='42501', message='Active account required.'; end if;

  if exists (
    select 1 from public.violations v
    join public.vehicle_ownership o on o.user_id=p_user_id and o.verification_status='Verified'
      and upper(regexp_replace(o.plate_number,'[^A-Za-z0-9]','','g'))=upper(regexp_replace(v.plate_number,'[^A-Za-z0-9]','','g'))
      and coalesce(v.occurred_at,v.created_at)>=coalesce(o.effective_from,o.created_at)
      and (o.ended_at is null or coalesce(v.occurred_at,v.created_at)<=o.ended_at)
    where v.review_status='Confirmed'
      and not exists(select 1 from public.disputes d where d.violation_id=v.id and d.status='Waived')
      and (exists(select 1 from public.disputes d where d.violation_id=v.id and d.status='Open')
        or not exists(select 1 from public.payments p where p.user_id=p_user_id and p.status='Paid' and v.id=any(p.violation_ids)))
  ) then
    raise exception using errcode='P0001', message='You still have open penalty records. Settle or resolve them before closing your account.';
  end if;

  update public.vehicle_ownership set ended_at=now() where user_id=p_user_id and ended_at is null;
  v_closed_email := 'closed+'||lower(replace(p_user_id::text,'-',''))||'@closed.invalid';
  update public.profiles set status='Closed', email=v_closed_email, mobile='closed-'||replace(p_user_id::text,'-',''),
    license_number=null, birth_date=null, address=null, city=null, province=null, postal_code=null,
    auth_sessions_valid_after=to_timestamp(floor(extract(epoch from now())))
    where id=p_user_id;
  insert into public.audit_log(action,record_id,reviewer,remarks,actor_id,details)
    values('Account closed',p_user_id::text,p_user_id::text,'License and address erased; payment records retained.',p_user_id,
      jsonb_build_object('source','driver-account-close'));
  return v_closed_email;
end;
$$;

revoke all on function public.driver_close_account(uuid) from public,anon,authenticated;
grant execute on function public.driver_close_account(uuid) to service_role;
