create or replace function public.admin_resolve_dispute(
  p_dispute_id text,
  p_outcome text,
  p_actor_id uuid,
  p_actor_email text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dispute public.disputes%rowtype;
  v_status text;
  v_note text := left(coalesce(p_note, ''), 500);
  v_now timestamptz := now();
begin
  if p_outcome not in ('uphold', 'waive') then
    raise exception using errcode = '22023', message = 'Choose uphold or waive.';
  end if;
  if btrim(v_note) = '' then
    raise exception using errcode = '22023', message = 'Write a note explaining the decision.';
  end if;

  select * into dispute from public.disputes where id = p_dispute_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Dispute not found.';
  end if;
  if dispute.status <> 'Open' then
    raise exception using errcode = 'P0001', message = 'This dispute has already been resolved.';
  end if;

  v_status := case when p_outcome = 'waive' then 'Waived' else 'Upheld' end;
  update public.disputes set status = v_status, resolved_by = p_actor_id,
    resolved_at = v_now, resolution_note = v_note
    where id = dispute.id returning * into dispute;

  insert into public.audit_log (action, record_id, reviewer, remarks, actor_id, details)
    values ('Portal: Dispute ' || lower(v_status), dispute.id, coalesce(p_actor_email, ''),
            dispute.violation_id || ' | ' || v_note, p_actor_id,
            jsonb_build_object('outcome', p_outcome, 'violation_id', dispute.violation_id));
  return to_jsonb(dispute);
end;
$$;

revoke all on function public.admin_resolve_dispute(text, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_resolve_dispute(text, text, uuid, text, text) to service_role;
