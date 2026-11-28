alter table public.profiles
  add column if not exists pending_email text,
  add column if not exists pending_mobile text;
