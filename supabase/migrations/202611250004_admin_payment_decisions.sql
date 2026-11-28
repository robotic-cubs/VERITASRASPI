-- Serialize payment decisions so two admin actions cannot pay the same violation.
create or replace function public.admin_decide_payment(
  p_payment_id text,
  p_decision text,
  p_actor_id uuid,
  p_actor_label text,
  p_remarks text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.payments%rowtype;
  v_remarks text := left(coalesce(p_remarks, ''), 300);
  v_now timestamptz := now();
  v_receipt text;
  v_audit_action text;
  v_audit_remarks text;
begin
  if p_decision not in ('verify', 'reject') then
    raise exception using errcode = '22023', message = 'Unknown payment decision.';
  end if;

  select * into payment from public.payments where id = p_payment_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Payment not found.';
  end if;

  if p_decision = 'verify' then
    if payment.status = 'Paid' then
      raise exception using errcode = 'P0001', message = 'Payment is already verified.';
    end if;
    if btrim(v_remarks) = '' then
      raise exception using errcode = '22023', message = 'Write how you verified this payment.';
    end if;
    if payment.provider <> 'manual' then
      raise exception using errcode = 'P0001', message = 'Only manual online-bank transfers can be verified here.';
    end if;
    if coalesce(payment.user_ref, '') = '' then
      raise exception using errcode = 'P0001', message = 'The driver has not submitted a reference number yet.';
    end if;

    perform pg_advisory_xact_lock(724232991005);
    if exists (
      select 1 from public.payments other
      where other.id <> payment.id and other.status = 'Paid'
        and other.violation_ids && payment.violation_ids
    ) then
      raise exception using errcode = 'P0001', message = 'One of these violations is already paid by another payment.';
    end if;

    v_receipt := 'RCT-' || to_char(v_now at time zone 'UTC', 'YYYYMMDD') || '-' || upper(substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 10));
    update public.payments set status = 'Paid', paid_at = v_now, verified_via = 'admin',
      verified_by = p_actor_id, receipt_no = v_receipt, remarks = v_remarks
      where id = payment.id returning * into payment;
    v_audit_action := 'Portal: Payment verified (admin)';
    v_audit_remarks := 'txn ' || coalesce(payment.txn_ref, '') || ' amount ' || payment.amount::text || ' | ' || v_remarks;

  elsif p_decision = 'reject' then
    if payment.status = 'Paid' then
      raise exception using errcode = 'P0001', message = 'Already verified.';
    end if;
    if btrim(v_remarks) = '' then
      raise exception using errcode = '22023', message = 'A reason is required.';
    end if;
    update public.payments set status = 'Failed', verified_by = p_actor_id, remarks = v_remarks
      where id = payment.id returning * into payment;
    v_audit_action := 'Portal: Payment rejected';
    v_audit_remarks := v_remarks;

  end if;

  insert into public.audit_log (action, record_id, reviewer, remarks, actor_id, details)
    values (v_audit_action, payment.id, coalesce(p_actor_label, ''), v_audit_remarks, p_actor_id,
            jsonb_build_object('decision', p_decision, 'amount', payment.amount, 'violation_ids', payment.violation_ids));
  return to_jsonb(payment);
end;
$$;

revoke all on function public.admin_decide_payment(text, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_decide_payment(text, text, uuid, text, text) to service_role;

