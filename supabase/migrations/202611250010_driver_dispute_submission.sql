create or replace function public.driver_create_dispute(
  p_violation_id text,
  p_user_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  violation public.violations%rowtype;
  current_dispute_status text;
  dispute_id text;
  reason text := left(btrim(coalesce(p_reason, '')), 1000);
  occurred_at timestamptz;
begin
  if p_user_id is null then
    raise exception using errcode = '22023', message = 'Sign in before submitting a dispute.';
  end if;
  if length(reason) < 10 then
    raise exception using errcode = '22023', message = 'Please explain why you are disputing this (at least 10 characters).';
  end if;

  select * into violation
    from public.violations
    where id = p_violation_id and review_status = 'Confirmed'
    for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Violation not found.';
  end if;
  occurred_at := coalesce(violation.occurred_at, violation.created_at);

  if not exists (
    select 1 from public.vehicle_ownership ownership
    where ownership.user_id = p_user_id
      and ownership.verification_status = 'Verified'
      and upper(regexp_replace(ownership.plate_number, '[^A-Za-z0-9]', '', 'g')) =
          upper(regexp_replace(violation.plate_number, '[^A-Za-z0-9]', '', 'g'))
      and ownership.effective_from <= occurred_at
      and (ownership.ended_at is null or ownership.ended_at > occurred_at)
  ) then
    raise exception using errcode = 'P0002', message = 'Violation not found.';
  end if;

  select status into current_dispute_status
    from public.disputes
    where violation_id = violation.id
    order by created_at desc
    limit 1
    for update;
  if current_dispute_status = 'Open' then
    raise exception using errcode = 'P0001', message = 'This violation already has an open dispute.';
  elsif current_dispute_status = 'Waived' then
    raise exception using errcode = 'P0001', message = 'This penalty has already been waived.';
  elsif current_dispute_status = 'Upheld' then
    raise exception using errcode = 'P0001', message = 'This violation was already reviewed and upheld.';
  end if;

  if exists (
    select 1 from public.payments payment
    where violation.id = any(payment.violation_ids) and payment.status = 'Paid'
  ) then
    raise exception using errcode = 'P0001', message = 'This penalty is already paid. Contact the administrator about a refund.';
  end if;
  if exists (
    select 1 from public.payments payment
    where violation.id = any(payment.violation_ids)
      and (payment.status = 'Under Review' or (payment.status = 'Pending' and payment.created_at >= now() - interval '30 minutes'))
  ) then
    raise exception using errcode = 'P0001', message = 'A payment is in progress. Cancel it before filing a dispute.';
  end if;

  dispute_id := 'DSP-' || upper(substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12));
  insert into public.disputes (id, violation_id, user_id, reason, status)
    values (dispute_id, violation.id, p_user_id, reason, 'Open');
  return jsonb_build_object('dispute_id', dispute_id);
end;
$$;

revoke all on function public.driver_create_dispute(text, uuid, text) from public, anon, authenticated;
grant execute on function public.driver_create_dispute(text, uuid, text) to service_role;
