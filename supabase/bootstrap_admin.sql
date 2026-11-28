-- One-time VERITAS admin bootstrap.
-- Run in the Supabase SQL Editor only after creating the Auth user in this project.
-- Mirrors Portal.gs role values; does not create a user or set/change a password.
do $$
declare
  target_user_id uuid;
  changed_rows integer;
begin
  select id
    into target_user_id
    from auth.users
   where lower(email) = lower('roboticcubs@gmail.com');

  if target_user_id is null then
    raise exception 'The requested administrator must first be created under Supabase Authentication > Users.';
  end if;

  update public.profiles
     set role = 'super_admin',
         status = 'Active',
         admin_permissions = array['manage_admins']::text[]
   where id = target_user_id;

  get diagnostics changed_rows = row_count;
  if changed_rows <> 1 then
    raise exception 'No matching VERITAS profile was found for the Auth user. Check the auth profile trigger before retrying.';
  end if;
end
$$;

-- Verify without returning any credential data:
select id, email, role, status, admin_permissions
  from public.profiles
 where lower(email) = lower('roboticcubs@gmail.com');
