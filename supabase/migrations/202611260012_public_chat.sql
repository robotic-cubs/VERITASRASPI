-- Public chat stores only a short-lived, server-owned context and rate-limit
-- counters. It does not retain a durable conversation log.
create table public.public_chat_sessions (
  session_hash text primary key check (session_hash ~ '^[a-f0-9]{64}$'),
  history jsonb not null default '[]' check (jsonb_typeof(history) = 'array'),
  request_window_started_at timestamptz not null default now(),
  request_window_count integer not null default 0 check (request_window_count >= 0),
  updated_at timestamptz not null default now()
);

create table public.public_chat_daily_usage (
  usage_date date primary key,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now()
);

alter table public.public_chat_sessions enable row level security;
alter table public.public_chat_daily_usage enable row level security;
revoke all on public.public_chat_sessions, public.public_chat_daily_usage from public, anon, authenticated;
grant all on public.public_chat_sessions, public.public_chat_daily_usage to service_role;

create or replace function public.public_chat_reserve(
  p_session_hash text,
  p_increment_window boolean default true,
  p_count_daily boolean default false,
  p_daily_limit integer default 300
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_session public.public_chat_sessions%rowtype;
  v_daily_count integer;
begin
  if p_session_hash !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid chat session.';
  end if;
  if p_daily_limit < 1 or p_daily_limit > 10000 then
    raise exception using errcode = '22023', message = 'Invalid chat budget.';
  end if;

  delete from public.public_chat_sessions where updated_at < now() - interval '6 hours';
  insert into public.public_chat_sessions(session_hash) values (p_session_hash) on conflict do nothing;
  select * into v_session from public.public_chat_sessions where session_hash = p_session_hash for update;

  if p_increment_window then
    if v_session.request_window_started_at <= now() - interval '10 minutes' then
      v_session.request_window_started_at := now();
      v_session.request_window_count := 0;
    end if;
    if v_session.request_window_count >= 20 then
      update public.public_chat_sessions set history = v_session.history,
        request_window_started_at = v_session.request_window_started_at,
        updated_at = now() where session_hash = p_session_hash;
      return jsonb_build_object('status', 'chat_limit', 'history', v_session.history);
    end if;
    v_session.request_window_count := v_session.request_window_count + 1;
  end if;

  if p_count_daily then
    insert into public.public_chat_daily_usage(usage_date, request_count)
      values ((now() at time zone 'UTC')::date, 1)
      on conflict (usage_date) do update
        set request_count = public.public_chat_daily_usage.request_count + 1, updated_at = now()
        where public.public_chat_daily_usage.request_count < p_daily_limit
      returning request_count into v_daily_count;
    if not found then
      update public.public_chat_sessions set history = v_session.history,
        request_window_started_at = v_session.request_window_started_at,
        request_window_count = v_session.request_window_count, updated_at = now()
        where session_hash = p_session_hash;
      return jsonb_build_object('status', 'daily_limit', 'history', v_session.history);
    end if;
  end if;

  update public.public_chat_sessions set history = v_session.history,
    request_window_started_at = v_session.request_window_started_at,
    request_window_count = v_session.request_window_count, updated_at = now()
    where session_hash = p_session_hash;
  return jsonb_build_object('status', 'ok', 'history', v_session.history);
end;
$$;

create or replace function public.public_chat_append(p_session_hash text, p_messages jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_history jsonb;
begin
  if p_session_hash !~ '^[a-f0-9]{64}$' or jsonb_typeof(p_messages) <> 'array'
    or jsonb_array_length(p_messages) not between 1 and 2 then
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

create or replace function public.public_chat_reset(p_session_hash text)
returns void language sql security definer set search_path = ''
as $$
  update public.public_chat_sessions set history = '[]'::jsonb, updated_at = now()
    where session_hash = p_session_hash and p_session_hash ~ '^[a-f0-9]{64}$';
$$;

revoke all on function public.public_chat_reserve(text, boolean, boolean, integer) from public, anon, authenticated;
revoke all on function public.public_chat_append(text, jsonb) from public, anon, authenticated;
revoke all on function public.public_chat_reset(text) from public, anon, authenticated;
grant execute on function public.public_chat_reserve(text, boolean, boolean, integer) to service_role;
grant execute on function public.public_chat_append(text, jsonb) to service_role;
grant execute on function public.public_chat_reset(text) to service_role;
