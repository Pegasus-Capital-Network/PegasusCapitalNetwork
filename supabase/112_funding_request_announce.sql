-- ============================================================================
-- PEGASUS Migration 112 — Announce funding requests (with founder consent)
--
-- When a founder applies on /apply-for-funding and ticks "announce our raise
-- publicly", the application is:
--   1. shown to members in Seeking Capital (member_visible = true),
--   2. posted to the Network Feed by the official Pegasus account
--      (so it also reaches members through the weekly digest),
--   3. queued for LinkedIn + Facebook (Pegasus brand in Metricool) by the
--      scheduled function announce-social (social_status null → scheduled).
-- Without consent nothing is published; the application stays admin-only.
--
-- Guards: one announcement per company name per 30 days, at most 15 per day,
-- text fields trimmed to safe lengths. Contact details and the deck link are
-- never published. IDEMPOTENT.
-- ============================================================================

alter table public.funding_requests add column if not exists public_consent boolean not null default false;
alter table public.funding_requests add column if not exists announced_at timestamptz;
alter table public.funding_requests add column if not exists announce_signal_id uuid;
alter table public.funding_requests add column if not exists social_status text;
alter table public.funding_requests add column if not exists social_error text;

create or replace function public.fr_announce()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_official uuid := 'ed5ef0c9-d6d6-4a6d-86cb-8c093225956c';  -- Pegasus Capital Network official account
  v_company text := left(btrim(coalesce(new.company_name,'')), 120);
  v_one text := left(btrim(coalesce(new.one_liner,'')), 220);
  v_title text; v_body text; v_meta text; v_link text; v_id uuid;
begin
  if not coalesce(new.public_consent,false) then return new; end if;
  if length(v_company) < 2 or length(v_one) < 4 then return new; end if;
  -- same company announced in the last 30 days → no repeat
  if exists (select 1 from public.funding_requests f
              where f.announced_at > now() - interval '30 days'
                and lower(btrim(f.company_name)) = lower(v_company)) then
    new.member_visible := true; return new;
  end if;
  -- daily cap
  if (select count(*) from public.funding_requests f where f.announced_at > now() - interval '1 day') >= 15 then
    new.member_visible := true; return new;
  end if;

  v_title := v_company || ' is raising'
             || case when nullif(btrim(new.stage),'') is not null then ' a ' || left(btrim(new.stage),30) || ' round' else '' end
             || ' on Pegasus AI';
  v_meta := concat_ws(' · ',
             nullif(left(btrim(coalesce(new.stage,'')),30),''),
             case when nullif(btrim(new.raising_amount),'') is not null then 'Raising ' || left(btrim(new.raising_amount),40) end,
             nullif(left(btrim(coalesce(new.sector,'')),90),''),
             nullif(left(btrim(coalesce(new.location,'')),60),''));
  v_body := v_one
            || case when v_meta <> '' then E'\n\n' || v_meta else '' end
            || case when nullif(btrim(new.traction),'') is not null then E'\n\nTraction: ' || left(btrim(new.traction),500) else '' end
            || E'\n\nInvestors on Pegasus can find the company in Seeking Capital and ask for an introduction.'
            || E'\n\nPublished at the company''s request. Pegasus makes introductions only; it is not a broker-dealer or placement agent, and this is not an offer of securities.';
  v_link := case when new.website ~* '^https?://[^\s]+$' then left(new.website,300) else 'https://pegasuscapitalnetwork.com/seeking-capital' end;

  insert into public.member_signals (user_id, signal_type, title, content, link_url)
  values (v_official, 'update', left(v_title,200), v_body, v_link)
  returning id into v_id;

  new.member_visible := true;
  new.announced_at := now();
  new.announce_signal_id := v_id;
  new.social_status := null;
  return new;
end; $$;

drop trigger if exists fr_announce_trg on public.funding_requests;
create trigger fr_announce_trg before insert on public.funding_requests
for each row execute function public.fr_announce();

notify pgrst, 'reload schema';
select 'funding announce ready' as status;
