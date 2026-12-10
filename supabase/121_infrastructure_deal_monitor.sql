-- ============================================================================
-- PEGASUS INFRASTRUCTURE — DEAL MONITOR
-- Migration: supabase/121_infrastructure_deal_monitor.sql
--
-- Transforms /infrastructure into an institutional daily deal-monitoring tool
-- across 4 core tracks:
--   1. equipment_for_sale      (new, new_uninstalled, refurbished, surplus, used)
--   2. equipment_wanted        (verified buyer specs, qty, budget, timeline)
--   3. powered_land            (acres, price, zoning, MW, utility, gas/fiber/water)
--   4. projects_opportunities  (operating, development, lease, cancelled, RFP/JV)
--
-- Integrity guarantees:
--   - Strict separation between owner_verified listings and public_finding items.
--   - Every record carries source_name, published_at, last_verified_at,
--     verification_status, and explicit attribution (never presenting third-party
--     inventory as Pegasus-owned).
--   - Private contact_email is protected via RLS and omitted from public APIs.
--   - Dedicated trigger function (does not depend on public.touch_updated_at).
-- ============================================================================

create extension if not exists pgcrypto;

create or replace function public.infra_dm_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.infra_deal_monitor (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,

  -- Track & strict provenance separation
  deal_track text not null check (
    deal_track in (
      'equipment_for_sale',
      'equipment_wanted',
      'powered_land',
      'projects_opportunities'
    )
  ),
  origin_type text not null check (
    origin_type in ('owner_verified', 'public_finding')
  ),
  verification_status text not null default 'needs_verification' check (
    verification_status in (
      'owner_verified',
      'verified_public',
      'needs_verification',
      'stale',
      'closed'
    )
  ),
  is_active boolean not null default true,

  -- Core headline & geography
  title text not null,
  summary text,
  location text,
  market text,

  -- Equipment for Sale / Equipment Wanted fields
  equipment_condition text check (
    equipment_condition is null or equipment_condition in (
      'new',
      'new_uninstalled',
      'refurbished',
      'surplus',
      'used'
    )
  ),
  model_specs text,
  quantity text,
  price_label text,
  warehouse_location text,
  delivery_timeline text,

  -- Powered Land fields
  acreage numeric,
  zoning text,
  power_capacity_label text,
  mw_capacity numeric,
  power_status text check (
    power_status is null or power_status in (
      'energized',
      'reserved',
      'contracted',
      'study_complete',
      'headroom_unconfirmed',
      'requested'
    )
  ),
  utility_provider text,
  gas_availability text,
  fiber_availability text,
  water_availability text,

  -- Projects & Opportunities fields
  project_stage text check (
    project_stage is null or project_stage in (
      'operating',
      'development',
      'lease',
      'cancelled',
      'distressed',
      'call_for_sites',
      'capital_jv'
    )
  ),
  capital_or_supplier_need text,
  deadline_at text,

  -- Mandatory provenance, verification & contact attribution
  source_name text not null,
  source_url text,
  source_channel text,
  published_at date,
  last_verified_at timestamptz not null default now(),
  verification_notes text,

  contact_name text,
  contact_org text,
  contact_phone text,
  contact_email text, -- Kept private; never returned by public endpoints
  contact_url text,

  -- Supporting company profile (strictly secondary to the deal itself)
  supporting_company_slug text,

  metadata jsonb not null default '{}'::jsonb,
  created_by_user_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_infra_dm_active_track
  on public.infra_deal_monitor (is_active, deal_track, origin_type, last_verified_at desc);

create index if not exists idx_infra_dm_verification
  on public.infra_deal_monitor (verification_status, published_at desc);

drop trigger if exists trg_infra_dm_touch_updated_at on public.infra_deal_monitor;
create trigger trg_infra_dm_touch_updated_at
  before update on public.infra_deal_monitor
  for each row execute function public.infra_dm_touch_updated_at();

create table if not exists public.infra_deal_inquiries (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid references public.infra_deal_monitor(id) on delete set null,
  deal_slug text,
  deal_title text not null,
  origin_type text,
  inquiry_type text not null default 'inquire' check (
    inquiry_type in ('inquire', 'request_verification', 'submit_match')
  ),
  requester_name text not null,
  requester_email text not null,
  requester_company text,
  requester_phone text,
  message text,
  status text not null default 'new' check (status in ('new', 'reviewed', 'routed', 'closed')),
  created_at timestamptz not null default now()
);

create index if not exists idx_infra_dm_inq_created
  on public.infra_deal_inquiries (created_at desc);

-- Strict Row Level Security: public reads go through server API or safe view;
-- base tables never leak private contact_email or inquiry PII to anon/authenticated.
alter table public.infra_deal_monitor enable row level security;
alter table public.infra_deal_inquiries enable row level security;

drop policy if exists "infra_dm_no_direct_anon" on public.infra_deal_monitor;
create policy "infra_dm_no_direct_anon"
  on public.infra_deal_monitor
  for select
  to anon, authenticated
  using (false);

drop policy if exists "infra_dm_inq_no_direct_anon" on public.infra_deal_inquiries;
create policy "infra_dm_inq_no_direct_anon"
  on public.infra_deal_inquiries
  for select
  to anon, authenticated
  using (false);

-- Safe public view (explicitly excludes contact_email & created_by_user_id)
create or replace view public.infra_deal_monitor_public
with (security_invoker = false) as
select
  id,
  slug,
  deal_track,
  origin_type,
  verification_status,
  title,
  summary,
  location,
  market,
  equipment_condition,
  model_specs,
  quantity,
  price_label,
  warehouse_location,
  delivery_timeline,
  acreage,
  zoning,
  power_capacity_label,
  mw_capacity,
  power_status,
  utility_provider,
  gas_availability,
  fiber_availability,
  water_availability,
  project_stage,
  capital_or_supplier_need,
  deadline_at,
  source_name,
  source_url,
  source_channel,
  published_at,
  last_verified_at,
  verification_notes,
  contact_name,
  contact_org,
  contact_phone,
  contact_url,
  supporting_company_slug,
  created_at,
  updated_at
from public.infra_deal_monitor
where is_active = true
  and verification_status in ('owner_verified', 'verified_public', 'needs_verification');

grant select on public.infra_deal_monitor_public to anon, authenticated;

-- ============================================================================
-- VERIFIED REAL PUBLIC FINDINGS SEED (Dec 9–10, 2026)
-- Strictly tagged origin_type = 'public_finding' — third-party public sources,
-- NEVER represented as Pegasus-owned inventory.
-- ============================================================================

insert into public.infra_deal_monitor (
  slug, deal_track, origin_type, verification_status, is_active,
  title, summary, location, market,
  equipment_condition, model_specs, quantity, price_label, warehouse_location, delivery_timeline,
  acreage, zoning, power_capacity_label, mw_capacity, power_status,
  utility_provider, gas_availability, fiber_availability, water_availability,
  project_stage, capital_or_supplier_need, deadline_at,
  source_name, source_url, source_channel, published_at, last_verified_at,
  verification_notes, contact_name, contact_org, contact_phone, contact_url
) values
(
  'volterra-call-for-sites-300mw-mid-2027',
  'projects_opportunities', 'public_finding', 'verified_public', true,
  'Public Call for Sites: 300 MW Zoned, Entitled & Energized by June 30, 2027 (US/Canada)',
  'Volterra Advisors is running a live public site search for a publicly traded company with leadership mandate to secure one 300 MW site energized no later than June 30, 2027. Tenant brings its own modular data center units, will lease or purchase the land, and can close quickly.',
  'United States or Canada', 'North America (US / Canada)',
  null, null, null, 'Lease or Purchase — tenant pays $0 to answer', null, 'Energized by June 30, 2027',
  null, 'Zoned for data centers; site plan / key permits approved', '300 MW energized at one site', 300, 'energized',
  'Utility capacity confirmed & energized by mid-2027', null, null, null,
  'call_for_sites', 'Ground lease or acquisition (300 MW modular data center deployment)', '2026-12-11 17:00 ET',
  'Volterra Advisors', 'https://www.volterraadvisors.com/call-for-sites/300-mw-energized-2027/', 'Consultant Call for Sites',
  '2026-12-01', '2026-12-09T19:00:00-08:00',
  'URGENT DEADLINE: Submissions close Friday, Dec 11, 2026 at 5:00 PM ET. Public consultant mandate for an unnamed client; landowner pays Volterra''s fee upon closing. Volterra does not directly share fees with intermediaries — arrange compensation separately with the authorized site owner.',
  'Site Search Desk', 'Volterra Advisors', null, 'https://www.volterraadvisors.com/call-for-sites/300-mw-energized-2027/'
),
(
  'volterra-call-for-sites-75mw-reserved-2027',
  'projects_opportunities', 'public_finding', 'verified_public', true,
  'Public Call for Sites: 75+ MW Reserved Utility Capacity for 2027 (US Ground Lease)',
  'Volterra Advisors is soliciting US sites with 75 MW or more of utility capacity already reserved on signed utility paper (service/capacity agreement) and available in 2027. Publicly traded tenant brings its own modular data center units on a ground lease and can close quickly.',
  'United States', 'Nationwide (US)',
  null, null, null, 'Ground lease — answering is free', null, 'Power available in 2027',
  null, 'Permitted / compatible for modular data center deployment', '75+ MW utility capacity reserved', 75, 'reserved',
  'Signed utility service or capacity agreement required', null, null, null,
  'call_for_sites', 'Ground lease for modular data center deployment (land + reserved power)', '2026-12-18 17:00 ET',
  'Volterra Advisors', 'https://www.volterraadvisors.com/call-for-sites/75-mw-reserved-power/', 'Consultant Call for Sites',
  '2026-12-01', '2026-12-09T19:00:00-08:00',
  'Submissions close Friday, Dec 18, 2026 at 5:00 PM ET. Public consultant search for an unnamed client; Volterra does not directly co-broke — intermediary compensation must be arranged separately with the authorized landowner.',
  'Site Search Desk', 'Volterra Advisors', null, 'https://www.volterraadvisors.com/call-for-sites/75-mw-reserved-power/'
),
(
  'grand-tower-energy-center-il-347mw-grid',
  'powered_land', 'public_finding', 'needs_verification', true,
  'Grand Tower Energy Center — ±265 Acres, 347 MW Grid Headroom + Up to 640 MW Gas Potential',
  'Grid-plus-gas hyperscale power campus on the Mississippi River in Southern Illinois (MISO / Ameren Illinois). Broker states ±264.97 contiguous acres (+160 expansion acres), 347 MW grid headroom at existing Ameren 138 kV bus, 46 acres conveyed for two new 345/138/69 kV substations, and up to 640 MW on-site gas generation potential.',
  'Grand Tower, Jackson County, IL', 'MISO / Ameren Illinois',
  null, null, null, 'Price on request · Offers by LOI (Data room under NDA)', null, 'Two new Ameren substations targeting 2027–2028 in-service',
  264.97, 'Industrial / power campus — verify data-center entitlement under NDA', '347 MW grid headroom (138 kV) + up to 640 MW gas potential', 347, 'headroom_unconfirmed',
  'Ameren Illinois (MISO)', 'Up to 640 MW on-site gas generation potential (air permits required)', 'Verify dark fiber routes under NDA', 'Mississippi River frontage',
  null, null, null,
  'eXp Commercial (Passive Investments)', 'https://passive.investments/data-center-listing-grand-tower-il-347-mw/', 'Commercial Broker',
  '2026-11-04', '2026-12-09T19:00:00-08:00',
  'NEEDS VERIFICATION: 347 MW is broker-stated grid headroom, NOT confirmed reserved utility capacity. On-site gas generation requires air permits, and the two new Ameren substations target 2027–2028. Verify signed utility reservation before matching to 2027 reserved-power mandates.',
  'Carson Jones', 'eXp Commercial', null, 'https://passive.investments/data-center-listing-grand-tower-il-347-mw/'
),
(
  'cbre-project-rocket-houston-tx-50mw',
  'powered_land', 'public_finding', 'needs_verification', true,
  'Project Rocket (Houston, TX) — 32 Acres Cleared & Platted, 50 MW (Q2 2028) / 250 MW Study Path',
  'Immediate Texas data center land lease opportunity listed by CBRE (US-SMPL-210914): 32 acres cleared and platted for designated 50 MW use in Houston, TX, with a studied expansion path up to 250 MW.',
  'Houston, TX', 'ERCOT / Houston',
  null, null, null, 'For lease — terms on request via CBRE', null, 'Q2 2028 energization (updated from older mid-2027 copy)',
  32, 'Cleared & platted for designated 50 MW data-center use', '50 MW designated (Q2 2028) · studied path to 250 MW', 50, 'study_complete',
  'ERCOT / Houston area utility (verify utility letter via CBRE)', 'Confirm gas tie-in via CBRE', 'Confirm metro fiber lateral via CBRE', 'Confirm municipal water capacity via CBRE',
  null, null, null,
  'CBRE Data Center Solutions', 'https://www.cbre.com/properties/properties-for-lease/datacenter/details/US-SMPL-210914/immediate-texas-data-center-opportunity-32-acres-cleared-and-platted-for-designated-50mw-use-houston-tx-00000', 'Commercial Broker',
  '2026-12-01', '2026-12-09T19:00:00-08:00',
  'TIMELINE NOTE: Older marketing copy showed mid-2027 energization; updated schedule is Q2 2028. Automated fetch on cbre.com encounters bot protection — confirm current lease availability, utility reservation letter, and substation delivery directly with CBRE.',
  'CBRE Data Center Team', 'CBRE', null, 'https://www.cbre.com/properties/properties-for-lease/datacenter/details/US-SMPL-210914/immediate-texas-data-center-opportunity-32-acres-cleared-and-platted-for-designated-50mw-use-houston-tx-00000'
),
(
  'svdisposition-auction-905-evapco-dynapower-ny',
  'equipment_for_sale', 'public_finding', 'needs_verification', true,
  'Live Auction #905: (6) Evapco Adiabatic Cooling Towers & (49) New Uninstalled 2023 Dynapower Inverters',
  'Online surplus liquidation auction of a major alternative energy company via Silicon Valley Disposition (Investment Recovery Association channel). Featured lots include 6 Evapco adiabatic cooling towers, 49 new never-installed 2023 Dynapower CPS-15 Gen4 interactive inverters, Birdwell/Mokon chillers, and 2 Eaton 9PX 8kVA UPS units.',
  'Guilderland, NY', 'Northeast US (NY)',
  'new_uninstalled', '(6) Evapco Adiabatic Cooling Towers (crane req.); (49) 2023 Dynapower CPS-15 Gen4 Interactive Inverters (NEW, never installed); (2) Eaton 9PX 8kVA UPS; Birdwell BHRU350-436-D & Mokon AC22.5FU chillers', '6 cooling towers + 49 inverters + cooling/UPS lots', 'Online auction · 18% buyer''s premium (lot prices unconfirmed)', '2 Van Buren Blvd, Building 8, Guilderland, NY', 'Lots close Dec 10, 2026 @ 10:00 AM PT · Removal Dec 14–18, 2026',
  null, null, null, null, null,
  null, null, null, null,
  null, null, '2026-12-10 10:00 PT',
  'Silicon Valley Disposition (IRA Channel)', 'https://svdisposition.com/auction-detail/905', 'IRA / Industrial Auction',
  '2026-12-08', '2026-12-09T19:00:00-08:00',
  'CLOSES DEC 10 @ 10:00 AM PT. Individual lot reserves/clearing prices are unconfirmed prior to close. Crane rigging required for cooling towers; tight checkout window Dec 14–18. Also a high-value direct IRA channel for early access to future lots.',
  'Auction Operations', 'Silicon Valley Disposition', null, 'https://svdisposition.com/auction-detail/905'
),
(
  'utility-surplus-exchange-use-004-elpowertech-5mva-69kv',
  'equipment_for_sale', 'public_finding', 'verified_public', true,
  '(3) New Elpowertech 5 MVA Substation Transformers — 69kV Class (ID: USE-004)',
  'Three new 5 MVA Elpowertech substation transformers listed as available in the USA through Utility Surplus Exchange, ready to bypass OEM factory lead times.',
  'USA (Yard disclosed on quote)', 'North America',
  'new', 'Elpowertech 5 MVA Substation Transformer · Class 69kV · 69,000V Delta HV / 480Y/277V LV · KNAN cooling · DETC taps · Top-mounted bushings', '3 units', 'Quote on request (1 business day)', 'USA warehouse yard', 'Available now — immediate quote & ship',
  null, null, '5 MVA × 3 (15 MVA total)', 15, null,
  null, null, null, null,
  null, null, null,
  'Utility Surplus Exchange', 'https://utilitysurplusexchange.com/buyers-list/15-mva-substation-transformer-6/', 'Utility Surplus Exchange',
  '2026-05-06', '2026-12-09T19:00:00-08:00',
  'Live public listing verified Dec 9, 2026 on Utility Surplus Exchange (SKU USE-004). Confirm test reports, warranty transfer, exact yard location, and pricing directly with seller.',
  'Utility Surplus Exchange Desk', 'Utility Surplus Exchange', '(801) 960-3302', 'https://utilitysurplusexchange.com/buyers-list/15-mva-substation-transformer-6/'
),
(
  'utility-surplus-exchange-use-001-pacific-crest-4mva-35kv',
  'equipment_for_sale', 'public_finding', 'verified_public', true,
  'New Pacific Crest 4 MVA Substation Transformer — 35kV Class (ID: USE-001)',
  'New 4 MVA Pacific Crest substation transformer (38,000 Delta HV / 13,200Y/7,621 LV, ONAN, DETC) listed available in the USA on Utility Surplus Exchange.',
  'USA', 'North America',
  'new', 'Pacific Crest 4 MVA Substation Transformer · Class 35kV · 38,000V Delta HV / 13,200Y/7,621V LV · ONAN cooling · DETC taps · Top-mounted bushings', '1 unit', 'Quote on request', 'USA warehouse yard', 'Available now',
  null, null, '4 MVA (35kV class)', 4, null,
  null, null, null, null,
  null, null, null,
  'Utility Surplus Exchange', 'https://utilitysurplusexchange.com/buyers-list/15-mva-substation-transformer-5/', 'Utility Surplus Exchange',
  '2026-05-06', '2026-12-09T19:00:00-08:00',
  'Live public listing verified Dec 9, 2026 (SKU USE-001). Confirm factory test reports, FOB location, and pricing with Utility Surplus Exchange before committing.',
  'Utility Surplus Exchange Desk', 'Utility Surplus Exchange', '(801) 960-3302', 'https://utilitysurplusexchange.com/buyers-list/15-mva-substation-transformer-5/'
),
(
  'utility-surplus-exchange-use-003-ge-10-5mva-138kv',
  'equipment_for_sale', 'public_finding', 'verified_public', true,
  'Used GE 7.5/9.375/10.5 MVA Substation Transformer — 138kV Delta (ID: USE-003)',
  'Used General Electric 7.5/9.375/10.5 MVA 138kV step-down substation transformer (4160Y/2400 LV, OA/FA cooling, DETC) listed available in the USA on Utility Surplus Exchange.',
  'USA', 'North America',
  'used', 'GE Substation Transformer · 7.5/9.375/10.5 MVA · 138,000V Delta HV / 4,160Y/2,400V LV · OA/FA cooling · DETC taps · Top-mounted bushings', '1 unit', 'Quote on request', 'USA warehouse yard', 'Available now',
  null, null, '7.5 / 9.375 / 10.5 MVA (138kV)', 10.5, null,
  null, null, null, null,
  null, null, null,
  'Utility Surplus Exchange', 'https://utilitysurplusexchange.com/buyers-list/7-5-9-375-10-5-mva-substation-transformer/', 'Utility Surplus Exchange',
  '2026-07-12', '2026-12-09T19:00:00-08:00',
  'Live public listing verified Dec 9, 2026 (SKU USE-003). Used unit — require DGA oil analysis, Doble power-factor test reports, and PCB status before purchase.',
  'Utility Surplus Exchange Desk', 'Utility Surplus Exchange', '(801) 960-3302', 'https://utilitysurplusexchange.com/buyers-list/7-5-9-375-10-5-mva-substation-transformer/'
),
(
  'utility-surplus-exchange-use-006-siemens-gmi-27kv-breakers',
  'equipment_for_sale', 'public_finding', 'verified_public', true,
  '(2) Siemens GMI 27.6kV Medium-Voltage Vacuum Circuit Breakers — In Stock Utah (ID: USE-006)',
  'Two inspected Siemens GMI medium-voltage vacuum circuit breakers (27.6 kV, 1,200 A continuous, 20,000 A interrupting, 60 Hz, mfg 1999) staged in stock in Utah.',
  'Utah, USA', 'Mountain West (UT)',
  'used', 'Siemens GMI Medium-Voltage Vacuum Circuit Breakers (1999) · 27.6 kV max · 1,200 A cont. · 20,000 A interrupting · 60 Hz', '2 units', 'Quote on request', 'Utah, USA (In Stock · Inspected)', 'In stock — ready to inspect & ship',
  null, null, '27.6 kV · 1,200 A', null, null,
  null, null, null, null,
  null, null, null,
  'Utility Surplus Exchange', 'https://utilitysurplusexchange.com/buyers-list/15-mva-substation-transformer-3/', 'Utility Surplus Exchange',
  '2026-05-06', '2026-12-09T19:00:00-08:00',
  'Live public listing verified Dec 9, 2026 (SKU USE-006). Buyer should confirm NETA/PEARL test reports and cell compatibility prior to purchase.',
  'Utility Surplus Exchange Desk', 'Utility Surplus Exchange', '(801) 960-3302', 'https://utilitysurplusexchange.com/buyers-list/15-mva-substation-transformer-3/'
),
(
  'secondbloom-central-thermal-plant-multistack-marley-ab',
  'equipment_for_sale', 'public_finding', 'verified_public', true,
  'Central Thermal Plant: Multistack MSH165 Heat-Recovery Chiller + Marley Cooling Tower (Package 5)',
  'Complete skidded central thermal cooling/heating package available via SecondBloom Auctions in Gunn, Alberta: Multistack MSH165 heat-recovery chiller with 5× MS145 modules, Marley cooling tower, 6 Armstrong 630 MBH 599EVO boilers, 16 pumps, tanks, and Engineered Air make-up air unit.',
  'Gunn, AB T0E 1A0, Canada', 'Western Canada (AB)',
  'used', 'Multistack MSH165 heat-recovery chiller (5× MS145 modules), Marley cooling tower, 6× Armstrong 630 MBH 599EVO boilers, 16 pumps, tanks & Engineered Air MUA (skidded)', '1 complete thermal plant package', 'Start bid $502,200 · Buy Now $669,600 (+18% BP = $790,128 USD)', 'Gunn, AB T0E 1A0 (Pickup only)', 'Auction ends Dec 14, 2026 @ 10:48 PM UTC · Pickup only',
  null, null, null, null, null,
  null, null, null, null,
  null, null, '2026-12-14 22:48 UTC',
  'SecondBloom Auctions', 'https://www.secondbloomauctions.com/product/central-thermal-plant-multistack-heat-recovery-chiller-plant-marley-cooling-tower-6-armstrong-gunn-ab', 'SecondBloom Auctions',
  '2026-12-01', '2026-12-09T19:00:00-08:00',
  'Live public auction verified Dec 9, 2026 with disclosed starting bid ($502,200) and Buy Now ($669,600 + 18% buyer''s premium). Reserve not yet met. Rigging, removal, and US/Canada cross-border freight must be priced in.',
  'SecondBloom Auctions', 'SecondBloom Auctions', null, 'https://www.secondbloomauctions.com/product/central-thermal-plant-multistack-heat-recovery-chiller-plant-marley-cooling-tower-6-armstrong-gunn-ab'
),
(
  'hgp-advanced-ionics-facility-closure-wi',
  'projects_opportunities', 'public_finding', 'verified_public', true,
  'Facility Closure Liquidation (ABC): Advanced Ionics Steam Electrolyzer Plant — New Berlin, WI',
  'Heritage Global Partners Assignment for the Benefit of Creditors (ABC) complete closure auction of a steam electrolyzer developer. Includes EPS-12 high-current 208V 3-phase DC power supplies, TDK-Lambda programmable DC supplies, MTI KJ-5000 chillers, hydrogen/nitrogen generation systems, and industrial test bays.',
  '16405 W Lincoln Ave, New Berlin, WI 53151', 'Midwest US (WI)',
  null, 'EPS-12 208V 3-ph DC power supplies, TDK-Lambda programmable DC power supplies, MTI KJ-5000 chillers, PEM H2 & SouthTek N2 generators, test stations', null, 'ABC Liquidation Auction (lot prices TBD at catalog open)', 'New Berlin, WI 53151', 'Auction Jan 11–12, 2027 (7:00 AM – 11:00 AM CST)',
  null, null, null, null, null,
  null, null, null, null,
  'cancelled', 'Distressed / ABC closure asset liquidation (power supplies, chillers, gas systems)', '2027-01-12 11:00 CT',
  'Heritage Global Partners', 'https://www.hgpauction.com/auctions/308610/advanced-ionics/', 'Heritage Global Partners',
  '2026-12-08', '2026-12-09T19:00:00-08:00',
  'Live HGP ABC closure sale verified Dec 9, 2026. Useful for industrial power testing/chiller procurement and direct liquidator outreach ahead of catalog opening.',
  'HGP Asset Advisory', 'Heritage Global Partners', null, 'https://www.hgpauction.com/auctions/308610/advanced-ionics/'
)
on conflict (slug) do update set
  deal_track = excluded.deal_track,
  origin_type = excluded.origin_type,
  verification_status = excluded.verification_status,
  is_active = excluded.is_active,
  title = excluded.title,
  summary = excluded.summary,
  location = excluded.location,
  market = excluded.market,
  equipment_condition = excluded.equipment_condition,
  model_specs = excluded.model_specs,
  quantity = excluded.quantity,
  price_label = excluded.price_label,
  warehouse_location = excluded.warehouse_location,
  delivery_timeline = excluded.delivery_timeline,
  acreage = excluded.acreage,
  zoning = excluded.zoning,
  power_capacity_label = excluded.power_capacity_label,
  mw_capacity = excluded.mw_capacity,
  power_status = excluded.power_status,
  utility_provider = excluded.utility_provider,
  gas_availability = excluded.gas_availability,
  fiber_availability = excluded.fiber_availability,
  water_availability = excluded.water_availability,
  project_stage = excluded.project_stage,
  capital_or_supplier_need = excluded.capital_or_supplier_need,
  deadline_at = excluded.deadline_at,
  source_name = excluded.source_name,
  source_url = excluded.source_url,
  source_channel = excluded.source_channel,
  published_at = excluded.published_at,
  last_verified_at = excluded.last_verified_at,
  verification_notes = excluded.verification_notes,
  contact_name = excluded.contact_name,
  contact_org = excluded.contact_org,
  contact_phone = excluded.contact_phone,
  contact_url = excluded.contact_url,
  updated_at = now();
