create extension if not exists pgcrypto with schema extensions;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  legacy_user_id text unique,
  email text, mobile text,
  role text not null default 'user' check (role in ('user','admin','super_admin')),
  status text not null default 'Active',
  admin_permissions text[] not null default '{}',
  first_name text, middle_name text, last_name text,
  birth_date date, address text, city text, province text, postal_code text,
  license_number text, license_expiry date, license_type text,
  email_verified boolean not null default false,
  mobile_verified boolean not null default false,
  created_at timestamptz not null default now(),
  legacy_must_change_password boolean not null default false
);

create table public.vehicles (
  id text primary key,
  plate_number text not null,
  robot_name text, vehicle_type text, status text not null default 'Active',
  make text, model text, year integer, color text, last_location text,
  last_detection timestamptz, created_at timestamptz not null default now()
);

create table public.vehicle_ownership (
  id text primary key, user_id uuid not null references public.profiles(id),
  vehicle_id text references public.vehicles(id), plate_number text not null,
  vehicle_type text, make text, model text, year integer, color text,
  or_number text, cr_number text, registration_expiry date,
  verification_status text not null default 'Pending',
  effective_from timestamptz, ended_at timestamptz,
  decided_by uuid references public.profiles(id), decided_at timestamptz,
  remarks text, created_at timestamptz not null default now()
);

create table public.cameras (
  id text primary key, location text, stream_url text, last_seen timestamptz,
  created_at timestamptz not null default now()
);

create table public.detections (
  id text primary key, detected_at timestamptz, first_seen timestamptz,
  camera_id text references public.cameras(id), leanbot_label text,
  leanbot_confidence double precision, plate_number text,
  plate_confidence double precision, plate_text_source text, track_id text,
  leanbot_box jsonb, plate_box jsonb, hits integer, track_key text,
  plate_status text, plate_guess text, status text, note text,
  created_at timestamptz not null default now()
);

create table public.violations (
  id text primary key, plate_number text not null, violation_type text not null,
  occurred_at timestamptz, source_date text, source_time text, location text,
  camera_id text references public.cameras(id), ai_confidence double precision,
  evidence_url text, review_status text not null default 'Pending',
  reviewer text, remarks text, created_at timestamptz not null default now()
);

create table public.payments (
  id text primary key, user_id uuid not null references public.profiles(id),
  violation_ids text[] not null default '{}', amount numeric(12,2) not null check (amount >= 0),
  currency text not null default 'PHP', method text, provider text, provider_session text,
  checkout_url text, txn_ref text, user_ref text, payer_name text,
  status text not null default 'Pending', created_at timestamptz not null default now(),
  paid_at timestamptz, verified_by uuid references public.profiles(id),
  verified_via text, remarks text, receipt_no text
);

create table public.disputes (
  id text primary key, violation_id text not null references public.violations(id),
  user_id uuid not null references public.profiles(id), reason text not null,
  status text not null default 'Open', created_at timestamptz not null default now(),
  resolved_by uuid references public.profiles(id), resolved_at timestamptz, resolution_note text
);

create table public.fine_schedule (
  violation_type text primary key, amount numeric(12,2) not null check (amount >= 0),
  updated_at timestamptz not null default now()
);

create table public.audit_log (
  id bigint generated always as identity primary key, occurred_at timestamptz not null default now(),
  action text not null, record_id text, reviewer text, remarks text,
  actor_id uuid references public.profiles(id), details jsonb not null default '{}'
);

create table public.ai_events (
  id text primary key, engine text, event_type text,
  camera_id text references public.cameras(id), occurred_at timestamptz,
  status text, confidence double precision, zone_id text, track_id text,
  payload jsonb not null default '{}', evidence_refs jsonb not null default '[]',
  received_at timestamptz not null default now()
);

create table public.ai_engines (
  engine_key text primary key, engine text, instance_id text, status text,
  version text, model text, fps double precision, camera_ids text[] not null default '{}',
  last_frame_at timestamptz, error text, details jsonb not null default '{}',
  last_seen timestamptz, last_seen_epoch double precision
);

create table public.assistant_conversations (
  id text primary key, title text, owner_id uuid not null references public.profiles(id),
  message_count integer not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table public.assistant_messages (
  id text primary key, conversation_id text not null references public.assistant_conversations(id) on delete cascade,
  sequence integer not null, role text not null check (role in ('system','user','assistant','tool')),
  kind text, content text not null, created_at timestamptz not null default now(),
  unique (conversation_id, sequence)
);

create table public.signal_events (
  id text primary key, intersection_name text not null default 'VERITAS Intersection 1',
  signal text, phase text, pedestrian_status text, remaining_seconds numeric(8,2),
  controller_status text, hardware_status text,
  payload jsonb not null default '{}', occurred_at timestamptz not null default now()
);

create index ownership_user_idx on public.vehicle_ownership(user_id);
create index ownership_plate_idx on public.vehicle_ownership(plate_number, verification_status);
create index detections_camera_time_idx on public.detections(camera_id, detected_at desc);
create index violations_plate_time_idx on public.violations(plate_number, occurred_at desc);
create index violations_review_time_idx on public.violations(review_status, occurred_at desc);
create index payments_user_time_idx on public.payments(user_id, created_at desc);
create index disputes_user_status_idx on public.disputes(user_id, status);
create index ai_events_camera_time_idx on public.ai_events(camera_id, occurred_at desc);
create index conversations_owner_time_idx on public.assistant_conversations(owner_id, updated_at desc);
create index signal_events_time_idx on public.signal_events(occurred_at desc);

create or replace function public.is_veritas_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.status = 'Active'
      and p.role in ('admin','super_admin')
  );
$$;
revoke all on function public.is_veritas_admin() from public, anon;
grant execute on function public.is_veritas_admin() to authenticated, service_role;

create or replace function public.create_veritas_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (
    new.id, new.email,
    nullif(new.raw_user_meta_data ->> 'first_name',''),
    nullif(new.raw_user_meta_data ->> 'last_name','')
  ) on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created_veritas after insert on auth.users
for each row execute function public.create_veritas_profile();

alter table public.profiles enable row level security;
alter table public.vehicles enable row level security;
alter table public.vehicle_ownership enable row level security;
alter table public.cameras enable row level security;
alter table public.detections enable row level security;
alter table public.violations enable row level security;
alter table public.payments enable row level security;
alter table public.disputes enable row level security;
alter table public.fine_schedule enable row level security;
alter table public.audit_log enable row level security;
alter table public.ai_events enable row level security;
alter table public.ai_engines enable row level security;
alter table public.assistant_conversations enable row level security;
alter table public.assistant_messages enable row level security;
alter table public.signal_events enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant select, update (first_name,middle_name,last_name,birth_date,address,city,province,postal_code,license_number,license_expiry,license_type)
  on public.profiles to authenticated;
grant select on public.vehicles,public.vehicle_ownership,public.violations,public.payments,
  public.disputes,public.fine_schedule,public.assistant_conversations,public.assistant_messages,
  public.cameras,public.detections,public.audit_log,public.ai_events,public.ai_engines,public.signal_events
  to authenticated;
grant select,insert,update,delete on all tables in schema public to service_role;
grant usage,select on all sequences in schema public to service_role;

create policy profiles_read_self_admin on public.profiles for select to authenticated
using (id=(select auth.uid()) or (select public.is_veritas_admin()));
create policy profiles_update_self_admin on public.profiles for update to authenticated
using (id=(select auth.uid()) or (select public.is_veritas_admin()))
with check (id=(select auth.uid()) or (select public.is_veritas_admin()));

create policy vehicles_read_admin_owner on public.vehicles for select to authenticated
using ((select public.is_veritas_admin()) or exists (
  select 1 from public.vehicle_ownership o where o.vehicle_id=vehicles.id
    and o.user_id=(select auth.uid()) and o.verification_status='Verified'
    and o.effective_from<=now() and (o.ended_at is null or o.ended_at>now())
));
create policy ownership_read_self_admin on public.vehicle_ownership for select to authenticated
using (user_id=(select auth.uid()) or (select public.is_veritas_admin()));
create policy violations_read_admin_owner on public.violations for select to authenticated
using ((select public.is_veritas_admin()) or (
  review_status='Confirmed' and exists (
    select 1 from public.vehicle_ownership o where o.user_id=(select auth.uid())
      and o.verification_status='Verified'
      and upper(regexp_replace(o.plate_number,'[^A-Za-z0-9]','','g'))=
          upper(regexp_replace(violations.plate_number,'[^A-Za-z0-9]','','g'))
      and o.effective_from<=coalesce(violations.occurred_at,violations.created_at)
      and (o.ended_at is null or o.ended_at>coalesce(violations.occurred_at,violations.created_at))
  )
));
create policy payments_read_self_admin on public.payments for select to authenticated
using (user_id=(select auth.uid()) or (select public.is_veritas_admin()));
create policy disputes_read_self_admin on public.disputes for select to authenticated
using (user_id=(select auth.uid()) or (select public.is_veritas_admin()));
create policy fines_read_authenticated on public.fine_schedule for select to authenticated using (true);
create policy audit_read_admin on public.audit_log for select to authenticated
using ((select public.is_veritas_admin()));
create policy cameras_read_admin on public.cameras for select to authenticated
using ((select public.is_veritas_admin()));
create policy detections_read_admin on public.detections for select to authenticated
using ((select public.is_veritas_admin()));
create policy ai_events_read_admin on public.ai_events for select to authenticated
using ((select public.is_veritas_admin()));
create policy ai_engines_read_admin on public.ai_engines for select to authenticated
using ((select public.is_veritas_admin()));
create policy signals_read_admin on public.signal_events for select to authenticated
using ((select public.is_veritas_admin()));
create policy conversations_read_owner_admin on public.assistant_conversations for select to authenticated
using (owner_id=(select auth.uid()) or (select public.is_veritas_admin()));
create policy messages_read_owner_admin on public.assistant_messages for select to authenticated
using (exists (
  select 1 from public.assistant_conversations c
  where c.id=assistant_messages.conversation_id
    and (c.owner_id=(select auth.uid()) or (select public.is_veritas_admin()))
));

