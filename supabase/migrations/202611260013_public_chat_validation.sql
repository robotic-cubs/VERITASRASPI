-- Make chat-history validation safe even when callers pass a non-array value.
create or replace function public.public_chat_append(p_session_hash text, p_messages jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_history jsonb;
begin
  if p_session_hash !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid chat update.';
  end if;
  if jsonb_typeof(p_messages) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid chat update.';
  end if;
  if jsonb_array_length(p_messages) not between 1 and 2 then
    raise exception using errcode = '22023', message = 'Invalid chat update.';
  end if;

  update public.public_chat_sessions s set
    history = (
      select coalesce(jsonb_agg(item order by ordinal), '[]'::jsonb)
      from (
        select entry as item, ordinal
        from jsonb_array_elements(s.history || p_messages) with ordinality as all_entries(entry, ordinal)
        order by ordinal desc limit 12
      ) recent
    ),
    updated_at = now()
    where s.session_hash = p_session_hash
    returning history into v_history;
  if not found then
    raise exception using errcode = 'P0002', message = 'Chat session expired. Please reload the page.';
  end if;
  return jsonb_build_object('history', v_history);
end;
$$;

revoke all on function public.public_chat_append(text, jsonb) from public, anon, authenticated;
grant execute on function public.public_chat_append(text, jsonb) to service_role;
