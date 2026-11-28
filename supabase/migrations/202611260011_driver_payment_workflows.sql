-- Driver payment actions: the server derives the amount from confirmed violations
-- and fine_schedule. A driver reference only moves a payment to Under Review.
create or replace function public.driver_create_payment(
  p_user_id uuid,
  p_violation_ids text[],
  p_method text,
  p_payer_name text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids text[];
  v_id text;
  v_violation public.violations%rowtype;
  v_amount numeric(12,2) := 0;
  v_fine numeric(12,2);
  v_dispute text;
  v_owner boolean;
  v_payment public.payments%rowtype;
begin
  if p_user_id is null then
    raise exception using errcode = '22023', message = 'Sign in before starting a payment.';
  end if;
  if p_method <> 'online_banking' then
    raise exception using errcode = '22023', message = 'Choose online banking.';
  end if;
  select array_agg(distinct id order by id) into v_ids
    from unnest(coalesce(p_violation_ids, array[]::text[])) as supplied(id)
    where nullif(btrim(id), '') is not null;
  if coalesce(cardinality(v_ids), 0) < 1 or cardinality(v_ids) > 20 then
    raise exception using errcode = '22023', message = 'Choose between 1 and 20 violations to pay.';
  end if;

  -- Serialize payment creation so concurrent requests cannot hold the same fine twice.
  perform pg_advisory_xact_lock(724232991005);
  foreach v_id in array v_ids loop
    select * into v_violation from public.violations
      where id = v_id and review_status = 'Confirmed' for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'Violation not found.';
    end if;
    select exists (
      select 1 from public.vehicle_ownership o
      where o.user_id = p_user_id and o.verification_status = 'Verified'
        and upper(regexp_replace(o.plate_number, '[^A-Za-z0-9]', '', 'g')) =
            upper(regexp_replace(v_violation.plate_number, '[^A-Za-z0-9]', '', 'g'))
        and o.effective_from <= coalesce(v_violation.occurred_at, v_violation.created_at)
        and (o.ended_at is null or o.ended_at > coalesce(v_violation.occurred_at, v_violation.created_at))
    ) into v_owner;
    if not coalesce(v_owner, false) then
      raise exception using errcode = 'P0002', message = 'Violation not found.';
    end if;
    select d.status into v_dispute from public.disputes d
      where d.violation_id = v_id order by d.created_at desc limit 1;
    if v_dispute in ('Open', 'Waived') then
      raise exception using errcode = 'P0001', message = 'This violation cannot be paid while its dispute is active or resolved.';
    end if;
    if exists (select 1 from public.payments p where v_id = any(p.violation_ids) and p.status = 'Paid') then
      raise exception using errcode = 'P0001', message = 'This violation is already paid.';
    end if;
    if exists (select 1 from public.payments p where v_id = any(p.violation_ids)
      and (p.status = 'Under Review' or (p.status = 'Pending' and p.created_at >= now() - interval '30 minutes'))) then
      raise exception using errcode = 'P0001', message = 'A payment is already in progress for this violation.';
    end if;
    select f.amount into v_fine from public.fine_schedule f
      where lower(btrim(f.violation_type)) = lower(btrim(v_violation.violation_type));
    if v_fine is null then
      raise exception using errcode = 'P0001', message = 'This violation has no assessed amount yet. Please contact the administrator.';
    end if;
    v_amount := v_amount + v_fine;
  end loop;

  insert into public.payments(id, user_id, violation_ids, amount, currency, method, provider, txn_ref, payer_name, status)
  values (
    'PAY-' || upper(substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12)),
    p_user_id, v_ids, v_amount, 'PHP', 'online_banking', 'manual',
    'TXN-' || upper(substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 10)),
    left(btrim(coalesce(p_payer_name, '')), 80), 'Pending'
  ) returning * into v_payment;
  return to_jsonb(v_payment);
end;
$$;

create or replace function public.driver_submit_payment_reference(
  p_user_id uuid,
  p_payment_id text,
  p_user_ref text,
  p_payer_name text default ''
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_payment public.payments%rowtype;
  v_ref text := btrim(coalesce(p_user_ref, ''));
begin
  if length(v_ref) < 6 or length(v_ref) > 40 or v_ref !~ '^[A-Za-z0-9 -]+$' then
    raise exception using errcode = '22023', message = 'Enter the reference number shown in your bank receipt (6 to 40 letters or numbers).';
  end if;
  select * into v_payment from public.payments
    where id = p_payment_id and user_id = p_user_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Payment not found.'; end if;
  if v_payment.provider <> 'manual' then
    raise exception using errcode = 'P0001', message = 'This payment does not accept a manual reference.';
  end if;
  if v_payment.status not in ('Pending', 'Under Review') then
    raise exception using errcode = 'P0001', message = 'This payment can no longer be changed.';
  end if;
  update public.payments set user_ref = v_ref,
    payer_name = coalesce(nullif(left(btrim(coalesce(p_payer_name, '')), 80), ''), payer_name),
    status = 'Under Review'
    where id = v_payment.id returning * into v_payment;
  return to_jsonb(v_payment);
end;
$$;

create or replace function public.driver_cancel_payment(p_user_id uuid, p_payment_id text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_payment public.payments%rowtype;
begin
  select * into v_payment from public.payments
    where id = p_payment_id and user_id = p_user_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Payment not found.'; end if;
  if v_payment.status <> 'Pending' then
    raise exception using errcode = 'P0001', message = 'Only a payment without a submitted bank reference can be cancelled.';
  end if;
  update public.payments set status = 'Cancelled' where id = v_payment.id returning * into v_payment;
  return to_jsonb(v_payment);
end;
$$;

revoke all on function public.driver_create_payment(uuid, text[], text, text) from public, anon, authenticated;
revoke all on function public.driver_submit_payment_reference(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.driver_cancel_payment(uuid, text) from public, anon, authenticated;
grant execute on function public.driver_create_payment(uuid, text[], text, text) to service_role;
grant execute on function public.driver_submit_payment_reference(uuid, text, text, text) to service_role;
grant execute on function public.driver_cancel_payment(uuid, text) to service_role;
