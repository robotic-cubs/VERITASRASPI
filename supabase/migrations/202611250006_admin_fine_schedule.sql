create or replace function public.admin_set_fine(
  p_violation_type text,
  p_amount numeric,
  p_actor_id uuid,
  p_actor_email text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text := left(btrim(coalesce(p_violation_type, '')), 80);
  v_amount numeric(12,2) := p_amount;
  v_row public.fine_schedule%rowtype;
begin
  if v_type = '' then
    raise exception using errcode = '22023', message = 'Violation type is required.';
  end if;
  if v_amount is null or v_amount < 0 or v_amount > 1000000 then
    raise exception using errcode = '22023', message = 'Enter a valid amount.';
  end if;

  insert into public.fine_schedule (violation_type, amount, updated_at)
    values (v_type, v_amount, now())
    on conflict (violation_type) do update set amount = excluded.amount, updated_at = excluded.updated_at
    returning * into v_row;

  insert into public.audit_log (action, record_id, reviewer, remarks, actor_id, details)
    values ('Portal: Fine set', v_type, coalesce(p_actor_email, ''), 'PHP ' || to_char(v_amount, 'FM999999990.00'),
            p_actor_id, jsonb_build_object('violation_type', v_type, 'amount', v_amount));
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.admin_set_fine(text, numeric, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_set_fine(text, numeric, uuid, text) to service_role;
