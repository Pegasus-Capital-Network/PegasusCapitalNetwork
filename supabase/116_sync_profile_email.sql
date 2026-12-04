-- ============================================================================
-- 116 — keep profiles.email in step with the sign-in email
-- ============================================================================
-- Members can now change their sign-in email from Edit Profile (Supabase Auth
-- confirms the new address by link). profiles.email was only written once, at
-- signup, yet the weekly digest, member notifications and the Stripe webhook
-- all read it. This trigger copies the address across the moment Auth applies
-- a confirmed change, so nothing keeps mailing the old one.
-- IDEMPOTENT.
-- ============================================================================

create or replace function public.sync_profile_email()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email and new.email is not null then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end; $$;
revoke all on function public.sync_profile_email() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function public.sync_profile_email();

-- Check: should return 0.
select count(*) as mismatched
  from auth.users u join public.profiles p on p.id = u.id
 where p.email is distinct from u.email;
