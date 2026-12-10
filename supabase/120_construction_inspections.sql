-- ============================================================================
-- PEGASUS Migration 120 — Construction Inspections & Draw Management
--
-- Tables:
--   1. public.construction_inspectors — independent draw & progress inspectors
--   2. public.inspection_requests     — lender / developer inspection inquiries
--
-- Security:
--   - Strict RLS enabled on both tables; direct anon access revoked.
--   - Public directory search goes ONLY through search_construction_inspectors()
--     which NEVER exposes private contact_email (only optional public phone).
--   - Founding Inspector numbering (#1–#50) assigned automatically.
-- ============================================================================

create or replace function public.inspections_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create table if not exists public.construction_inspectors (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid references auth.users(id) on delete set null,
  slug                  text unique not null,
  full_name             text not null,
  company_name          text,
  headline              text,
  base_zip              text not null,
  city                  text not null,
  state                 text not null,
  service_area          text,
  service_states        text[] not null default '{}',
  radius_miles          int not null default 35 check (radius_miles >= 5 and radius_miles <= 500),
  base_lat              double precision,
  base_lng              double precision,
  fee_per_draw_usd      int check (fee_per_draw_usd is null or (fee_per_draw_usd >= 25 and fee_per_draw_usd <= 25000)),
  fee_notes             text,
  turnaround_hours      int not null default 24 check (turnaround_hours in (24, 48, 72, 120)),
  available_7_days      boolean not null default false,
  specialties           text[] not null default '{}',
  years_experience      int check (years_experience is null or (years_experience >= 0 and years_experience <= 70)),
  inspections_completed int check (inspections_completed is null or inspections_completed >= 0),
  credentials           text,
  eo_insured            boolean not null default false,
  independent_pledge    boolean not null default true,
  sample_report_url     text,
  website_url           text,
  contact_email         text not null,
  contact_phone         text,
  show_phone_publicly   boolean not null default false,
  founding_no           int unique check (founding_no is null or (founding_no >= 1 and founding_no <= 50)),
  verified_experience   boolean not null default false,
  status                text not null default 'active' check (status in ('active', 'pending', 'paused', 'removed')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index if not exists construction_inspectors_status_state_idx
  on public.construction_inspectors (status, state);
create index if not exists construction_inspectors_base_zip_idx
  on public.construction_inspectors (base_zip);
create index if not exists construction_inspectors_service_states_gin
  on public.construction_inspectors using gin (service_states);
create index if not exists construction_inspectors_specialties_gin
  on public.construction_inspectors using gin (specialties);

drop trigger if exists trg_construction_inspectors_touch on public.construction_inspectors;
create trigger trg_construction_inspectors_touch
  before update on public.construction_inspectors
  for each row execute function public.inspections_touch_updated_at();

alter table public.construction_inspectors enable row level security;
revoke all on public.construction_inspectors from anon, authenticated;

drop policy if exists "inspectors_owner_read" on public.construction_inspectors;
create policy "inspectors_owner_read"
  on public.construction_inspectors for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "inspectors_owner_update" on public.construction_inspectors;
create policy "inspectors_owner_update"
  on public.construction_inspectors for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, update on public.construction_inspectors to authenticated;

create table if not exists public.inspection_requests (
  id                uuid primary key default gen_random_uuid(),
  inspector_id      uuid references public.construction_inspectors(id) on delete set null,
  requester_user_id uuid references auth.users(id) on delete set null,
  requester_name    text not null,
  requester_email   text not null,
  requester_phone   text,
  requester_company text,
  requester_role    text not null default 'lender' check (requester_role in ('lender', 'developer', 'broker', 'investor', 'borrower', 'other')),
  property_zip      text not null,
  property_city     text,
  property_state    text,
  property_address  text,
  inspection_type   text not null,
  draw_number       text,
  target_date       date,
  deal_room_id      uuid,
  notes             text,
  status            text not null default 'new' check (status in ('new', 'sent', 'accepted', 'completed', 'cancelled')),
  created_at        timestamptz not null default now()
);

create index if not exists inspection_requests_inspector_idx
  on public.inspection_requests (inspector_id, created_at desc);
create index if not exists inspection_requests_zip_idx
  on public.inspection_requests (property_zip, created_at desc);

alter table public.inspection_requests enable row level security;
revoke all on public.inspection_requests from anon, authenticated;

drop policy if exists "inspection_requests_requester_read" on public.inspection_requests;
create policy "inspection_requests_requester_read"
  on public.inspection_requests for select
  to authenticated
  using (
    requester_user_id = auth.uid()
    or exists (
      select 1 from public.construction_inspectors ci
       where ci.id = inspection_requests.inspector_id and ci.user_id = auth.uid()
    )
  );

grant select on public.inspection_requests to authenticated;

-- ── Safe public founding-spots counter ──────────────────────────────────────
create or replace function public.founding_inspector_spots_left()
returns int
language sql
stable
security definer
set search_path = public
as $$
  select greatest(0, 50 - count(*)::int)
    from public.construction_inspectors
   where founding_no is not null and status <> 'removed';
$$;

revoke all on function public.founding_inspector_spots_left() from public;
grant execute on function public.founding_inspector_spots_left() to anon, authenticated;

-- ── Safe public directory search (NEVER returns contact_email) ──────────────
create or replace function public.search_construction_inspectors(
  p_zip            text default null,
  p_lat            double precision default null,
  p_lng            double precision default null,
  p_radius_miles   int default 50,
  p_state          text default null,
  p_specialty      text default null,
  p_max_turnaround int default null,
  p_limit          int default 50
)
returns table (
  id                    uuid,
  slug                  text,
  full_name             text,
  company_name          text,
  headline              text,
  base_zip              text,
  city                  text,
  state                 text,
  service_area          text,
  service_states        text[],
  radius_miles          int,
  fee_per_draw_usd      int,
  fee_notes             text,
  turnaround_hours      int,
  available_7_days      boolean,
  specialties           text[],
  years_experience      int,
  inspections_completed int,
  credentials           text,
  eo_insured            boolean,
  independent_pledge    boolean,
  sample_report_url     text,
  website_url           text,
  public_phone          text,
  founding_no           int,
  verified_experience   boolean,
  distance_miles        numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with scored as (
    select
      ci.id,
      ci.slug,
      ci.full_name,
      ci.company_name,
      ci.headline,
      ci.base_zip,
      ci.city,
      ci.state,
      ci.service_area,
      ci.service_states,
      ci.radius_miles,
      ci.fee_per_draw_usd,
      ci.fee_notes,
      ci.turnaround_hours,
      ci.available_7_days,
      ci.specialties,
      ci.years_experience,
      ci.inspections_completed,
      ci.credentials,
      ci.eo_insured,
      ci.independent_pledge,
      ci.sample_report_url,
      ci.website_url,
      case when ci.show_phone_publicly then ci.contact_phone else null end as public_phone,
      ci.founding_no,
      ci.verified_experience,
      case
        when p_lat is not null and p_lng is not null and ci.base_lat is not null and ci.base_lng is not null then
          round((
            3958.8 * acos(
              least(1.0, greatest(-1.0,
                cos(radians(p_lat)) * cos(radians(ci.base_lat)) *
                cos(radians(ci.base_lng) - radians(p_lng)) +
                sin(radians(p_lat)) * sin(radians(ci.base_lat))
              ))
            )
          )::numeric, 1)
        when p_zip is not null and ci.base_zip = p_zip then 0.0::numeric
        else null::numeric
      end as distance_miles
    from public.construction_inspectors ci
    where ci.status = 'active'
      and (
        p_specialty is null or p_specialty = ''
        or p_specialty = any(ci.specialties)
      )
      and (
        p_max_turnaround is null or ci.turnaround_hours <= p_max_turnaround
      )
      and (
        p_state is null or p_state = ''
        or upper(ci.state) = upper(p_state)
        or upper(p_state) = any(ci.service_states)
      )
  )
  select
    s.id, s.slug, s.full_name, s.company_name, s.headline,
    s.base_zip, s.city, s.state, s.service_area, s.service_states,
    s.radius_miles, s.fee_per_draw_usd, s.fee_notes, s.turnaround_hours,
    s.available_7_days, s.specialties, s.years_experience, s.inspections_completed,
    s.credentials, s.eo_insured, s.independent_pledge, s.sample_report_url,
    s.website_url, s.public_phone, s.founding_no, s.verified_experience,
    s.distance_miles
  from scored s
  where (
    p_lat is null or p_lng is null
    or (
      s.distance_miles is not null
      and s.distance_miles <= greatest(coalesce(p_radius_miles, 50), s.radius_miles)
    )
    or (p_zip is not null and s.base_zip = p_zip)
  )
  order by
    s.distance_miles asc nulls last,
    s.founding_no asc nulls last,
    s.verified_experience desc,
    s.fee_per_draw_usd asc nulls last
  limit greatest(1, least(coalesce(p_limit, 50), 100));
$$;

revoke all on function public.search_construction_inspectors(text, double precision, double precision, int, text, text, int, int) from public;
grant execute on function public.search_construction_inspectors(text, double precision, double precision, int, text, text, int, int) to anon, authenticated;

-- ── Atomic founding number helper (service_role only) ───────────────────────
create or replace function public.next_founding_inspector_no()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next int;
begin
  perform pg_advisory_xact_lock(920120);
  select coalesce(max(founding_no), 0) + 1 into v_next
    from public.construction_inspectors;
  if v_next > 50 then
    return null;
  end if;
  return v_next;
end;
$$;

revoke all on function public.next_founding_inspector_no() from public, anon, authenticated;
