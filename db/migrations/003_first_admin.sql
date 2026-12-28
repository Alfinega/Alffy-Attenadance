-- The first administrator. The app's own login can't create accounts, so these two functions do it for that one case only,
-- and refuse for good once any administrator exists. The app also asks for a set-up code that only the site's owner can read.
create function attendance.needs_first_admin() returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select not exists (select 1 from public."user" where role = 'admin')
$$;
create function attendance.make_first_admin(p_name text, p_email text, p_hash text) returns text
language plpgsql security definer set search_path = pg_catalog, public as $$
declare new_id text := gen_random_uuid()::text;
begin
  perform pg_advisory_xact_lock(7202614);
  if not attendance.needs_first_admin() then raise exception 'There is already an administrator' using errcode = '42501'; end if;
  if length(trim(p_name)) < 2 or p_email !~ '^[^@\s]+@[^@\s]+$' or length(p_hash) < 60 then raise exception 'Incomplete account' using errcode = '22023'; end if;
  insert into public."user" (id, name, email, "emailVerified", role) values (new_id, trim(p_name), lower(trim(p_email)), false, 'admin');
  insert into public.account (id, "accountId", "providerId", "userId", password, "updatedAt") values (gen_random_uuid()::text, new_id, 'credential', new_id, p_hash, now());
  insert into public.staff (user_id, must_change_password) values (new_id, false);
  insert into public.audit_log (actor_id, actor_email, action, detail) values (new_id, lower(trim(p_email)), 'attendance.first-admin', 'First administrator created with the set-up code');
  return new_id;
end $$;
revoke all on function attendance.needs_first_admin(), attendance.make_first_admin(text, text, text) from public;
