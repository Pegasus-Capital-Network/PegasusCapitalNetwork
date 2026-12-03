-- ============================================================================
-- PEGASUS Migration 113 — Products on Pegasus
--
-- A company lists a product and says what it needs from the network:
--   customers   (trial / signup / demo)       pilots      (design partners)
--   investment  (intro request, members)      partners    (resellers, integrations)
--   acquisition (private conversation only)
-- Pegasus never takes payment or a commission: signup and billing happen on
-- the company's own site. Leads from the "Book a call / Become a pilot / ..."
-- forms are stored here and emailed to the company (function product-lead).
--
-- Announcements: an active product with public_consent is posted once to the
-- Network Feed by the official Pegasus account and then to LinkedIn/Facebook
-- (function announce-social) — at most one product per 20 hours, never before
-- announce_after. The owner/founder is never named in announcements.
-- IDEMPOTENT.
-- ============================================================================

create table if not exists public.pn_products (
  id               uuid primary key default gen_random_uuid(),
  slug             text unique not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  presence_id      uuid references public.presences(id) on delete set null,
  company_name     text not null,
  name             text not null,
  tagline          text not null,
  description      text,
  category         text,
  audience         text,
  stage            text not null default 'live' check (stage in ('concept','pilot','beta','live')),
  stage_label      text,
  offer            text,                 -- short badge, e.g. "6 months free"
  pricing_text     text,
  primary_label    text,                 -- e.g. "Start 6 months free"
  signup_url       text,
  website_url      text,
  learn_url        text,
  videos           jsonb not null default '[]'::jsonb,   -- [{url,poster,label}]
  image_urls       text[] not null default '{}',
  features         jsonb not null default '[]'::jsonb,   -- [{t,x}]
  intents          text[] not null default '{customers}',
  intent_notes     jsonb not null default '{}'::jsonb,   -- {pilots:"...", investment:"..."}
  fine_print       text,
  contact_email    text,                 -- private: leads are delivered here
  contact_name     text,                 -- private
  status           text not null default 'pending' check (status in ('pending','active','hidden','rejected')),
  featured         boolean not null default false,
  sort             int not null default 100,
  public_consent   boolean not null default false,
  announce_after   timestamptz,
  announced_at     timestamptz,
  announce_signal_id uuid,
  social_status    text,
  social_error     text,
  submitted_by     uuid,
  submitter_email  text,
  admin_note       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint pn_products_intents_ok check (intents <@ array['customers','pilots','investment','partners','acquisition']::text[] and cardinality(intents) between 1 and 5)
);
create index if not exists pn_products_status_idx on public.pn_products(status, featured desc, sort);

create table if not exists public.pn_product_leads (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.pn_products(id) on delete cascade,
  intent      text not null check (intent in ('customers','call','pilots','investment','partners','acquisition')),
  full_name   text not null,
  email       text not null,
  phone       text,
  company     text,
  title       text,
  message     text,
  source_url  text,
  user_id     uuid,
  status      text not null default 'new',
  notified_at timestamptz,
  notify_error text,
  created_at  timestamptz not null default now()
);
create index if not exists pn_product_leads_product_idx on public.pn_product_leads(product_id, created_at desc);

create table if not exists public.pn_product_events (
  id          bigserial primary key,
  product_id  uuid not null references public.pn_products(id) on delete cascade,
  event       text not null,
  created_at  timestamptz not null default now()
);
create index if not exists pn_product_events_idx on public.pn_product_events(product_id, event, created_at desc);

alter table public.pn_products enable row level security;
alter table public.pn_product_leads enable row level security;
alter table public.pn_product_events enable row level security;

drop policy if exists pn_products_admin on public.pn_products;
create policy pn_products_admin on public.pn_products for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists pn_product_leads_admin on public.pn_product_leads;
create policy pn_product_leads_admin on public.pn_product_leads for select using (public.is_admin_user());
drop policy if exists pn_product_events_admin on public.pn_product_events;
create policy pn_product_events_admin on public.pn_product_events for select using (public.is_admin_user());

-- Public view: everything except private contact fields and workflow columns.
create or replace view public.public_products as
select p.id, p.slug, p.company_name, p.name, p.tagline, p.description, p.category, p.audience,
       p.stage, p.stage_label, p.offer, p.pricing_text, p.primary_label, p.signup_url, p.website_url, p.learn_url,
       p.videos, p.image_urls, p.features, p.intents, p.intent_notes, p.fine_print,
       p.featured, p.sort, p.created_at, p.announce_signal_id,
       pr.slug as company_slug
  from public.pn_products p
  left join public.presences pr on pr.id = p.presence_id and pr.status = 'active'
 where p.status = 'active';
grant select on public.public_products to anon, authenticated;

-- Lightweight counters (views / outbound clicks) so a company can see what
-- Pegasus sends it. Anyone may record; nobody but admins may read raw rows.
create or replace function public.product_track(p_slug text, p_event text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_event not in ('view','click_signup','click_site','click_learn','video_play') then return; end if;
  select id into v_id from public.pn_products where slug = p_slug and status = 'active';
  if v_id is null then return; end if;
  insert into public.pn_product_events(product_id, event) values (v_id, p_event);
end; $$;
revoke all on function public.product_track(text,text) from public;
grant execute on function public.product_track(text,text) to anon, authenticated;

-- Public counts per product (for "Pegasus visitors this month" later).
create or replace view public.public_product_stats as
select p.slug,
       count(*) filter (where e.event = 'view' and e.created_at > now() - interval '30 days') as views_30d,
       count(*) filter (where e.event like 'click_%' and e.created_at > now() - interval '30 days') as clicks_30d
  from public.pn_products p left join public.pn_product_events e on e.product_id = p.id
 where p.status = 'active'
 group by p.slug;
grant select on public.public_product_stats to anon, authenticated;

-- Announce at most one due product (called by the announce-social function
-- with the service role). Returns the product id it announced, or null.
create or replace function public.pn_product_announce_due()
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_official uuid := 'ed5ef0c9-d6d6-4a6d-86cb-8c093225956c';
  r public.pn_products%rowtype;
  v_title text; v_body text; v_need text; v_id uuid; v_img text;
begin
  if exists (select 1 from public.pn_products where announced_at > now() - interval '20 hours') then return null; end if;
  select * into r from public.pn_products
   where status = 'active' and public_consent and announce_signal_id is null
     and coalesce(announce_after, now()) <= now()
   order by coalesce(announce_after, created_at) asc limit 1
   for update skip locked;
  if r.id is null then return null; end if;

  v_need := array_to_string(array(
    select case i when 'customers' then 'customers'
                  when 'pilots' then 'pilot partners'
                  when 'investment' then 'investors'
                  when 'partners' then 'resellers and partners'
                  when 'acquisition' then 'a strategic buyer' end
      from unnest(r.intents) i), ', ');
  v_title := left(r.name || ' on Pegasus Products: ' || r.tagline, 200);
  v_body := coalesce(nullif(btrim(r.description),''), r.tagline)
         || case when nullif(btrim(r.audience),'') is not null then E'\n\nBuilt for: ' || r.audience else '' end
         || case when nullif(btrim(r.offer),'') is not null then E'\n\nOffer: ' || r.offer else '' end
         || E'\n\nLooking for: ' || v_need || '.'
         || E'\n\nSee the product, the video and how to try it: https://pegasuscapitalnetwork.com/products/' || r.slug
         || case when 'investment' = any(r.intents)
                 then E'\n\nPublished at the company''s request. Pegasus makes introductions only; it is not a broker-dealer or placement agent, and this is not an offer of securities.'
                 else E'\n\nPublished at the company''s request.' end;
  v_img := case when cardinality(r.image_urls) > 0 then r.image_urls[1] end;
  if v_img is not null and v_img like '/%' then v_img := 'https://pegasuscapitalnetwork.com' || v_img; end if;

  insert into public.member_signals (user_id, signal_type, title, content, link_url, image_url, presence_id)
  values (v_official, 'update', v_title, v_body, 'https://pegasuscapitalnetwork.com/products/' || r.slug, v_img, r.presence_id)
  returning id into v_id;

  update public.pn_products set announced_at = now(), announce_signal_id = v_id, social_status = null, updated_at = now()
   where id = r.id;
  return r.id;
end; $$;
revoke all on function public.pn_product_announce_due() from public, anon, authenticated;

create or replace function public.pn_products_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end; $$;
drop trigger if exists pn_products_touch_trg on public.pn_products;
create trigger pn_products_touch_trg before update on public.pn_products for each row execute function public.pn_products_touch();

notify pgrst, 'reload schema';
select 'products ready' as status;
