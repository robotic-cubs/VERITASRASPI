alter table public.audit_log
  add column legacy_id text;

create unique index audit_log_legacy_id_key
  on public.audit_log (legacy_id)
  where legacy_id is not null;
