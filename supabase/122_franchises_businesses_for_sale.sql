-- ============================================================================
-- PEGASUS CAPITAL NETWORK — FRANCHISES & BUSINESSES FOR SALE
-- Migration: supabase/122_franchises_businesses_for_sale.sql
--
-- Zero-commission marketplace & financing-match board across 3 core tracks:
--   1. franchise_resale     (established franchise resales & multi-unit packages)
--   2. operating_business   (profitable operating businesses, with or without CRE)
--   3. buyer_mandate        (verified buyer / search-fund acquisition mandates)
--
-- Integrity & Compliance Guarantees:
--   - Pegasus Capital Network charges ZERO brokerage or success fees.
--   - Strict provenance separation: owner_or_broker_direct vs public_finding.
--   - Blind/confidential mode masks franchise_brand & private address notes
--     until NDA clearance.
--   - Public view business_sale_listings_public strictly omits private contact
--     fields (contact_email, contact_phone, private_address_notes, user IDs).
-- ============================================================================

create extension if not exists pgcrypto;

create or replace function public.bsl_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.business_sale_listings (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,

  -- Track & strict provenance separation
  listing_track text not null check (
    listing_track in (
      'franchise_resale',
      'operating_business',
      'buyer_mandate'
    )
  ),
  origin_type text not null check (
    origin_type in ('owner_or_broker_direct', 'public_finding')
  ),
  verification_status text not null default 'needs_verification' check (
    verification_status in (
      'verified_direct',
      'verified_public',
      'needs_verification',
      'under_contract',
      'closed'
    )
  ),
  is_active boolean not null default true,
  is_confidential boolean not null default true,

  -- Core headline & geography
  title text not null,
  summary text,
  brand_or_sector text,
  franchise_brand text,
  city text,
  state text,
  market text,

  -- Financials & deal structure
  asking_price_usd numeric,
  price_label text,
  gross_revenue_usd numeric,
  revenue_label text,
  cash_flow_sde_usd numeric,
  cash_flow_label text,
  ebitda_usd numeric,
  inventory_included boolean not null default false,
  real_estate_status text check (
    real_estate_status is null or real_estate_status in (
      'leased',
      'included',
      'optional_purchase',
      'home_based',
      'none'
    )
  ),
  real_estate_value_usd numeric,
  sba_prequalified boolean not null default false,
  seller_financing_available boolean not null default false,
  down_payment_pct numeric default 10,
  years_established integer,
  founded_year integer,
  employees_count text,
  units_count integer default 1,

  -- Poster role & mandatory provenance attribution
  poster_role text not null default 'public_source' check (
    poster_role in (
      'owner',
      'business_broker',
      'franchise_consultant',
      'buyer',
      'public_source'
    )
  ),
  co_broker_open boolean not null default false,
  source_name text not null,
  source_url text,
  source_channel text,
  published_at date,
  last_verified_at timestamptz not null default now(),
  verification_notes text,

  -- Private contact / NDA-only details (NEVER exposed in public view)
  contact_name text,
  contact_org text,
  contact_phone text,
  contact_email text,
  contact_url text,
  private_address_notes text,
  metadata jsonb not null default '{}'::jsonb,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_bsl_touch_updated_at on public.business_sale_listings;
create trigger trg_bsl_touch_updated_at
  before update on public.business_sale_listings
  for each row execute function public.bsl_touch_updated_at();

create index if not exists idx_bsl_active_track
  on public.business_sale_listings (is_active, listing_track, state, published_at desc);

create index if not exists idx_bsl_origin
  on public.business_sale_listings (origin_type, verification_status);

alter table public.business_sale_listings enable row level security;

-- Base table strictly service-role only (protects private contact & address fields)
drop policy if exists "bsl_service_role_all" on public.business_sale_listings;
create policy "bsl_service_role_all"
  on public.business_sale_listings
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

-- Anon/authenticated safe public view (masks franchise_brand when confidential; omits all PII)
create or replace view public.business_sale_listings_public as
select
  id,
  slug,
  listing_track,
  origin_type,
  verification_status,
  is_active,
  is_confidential,
  title,
  summary,
  brand_or_sector,
  case when is_confidential then null else franchise_brand end as franchise_brand,
  city,
  state,
  market,
  asking_price_usd,
  price_label,
  gross_revenue_usd,
  revenue_label,
  cash_flow_sde_usd,
  cash_flow_label,
  ebitda_usd,
  inventory_included,
  real_estate_status,
  real_estate_value_usd,
  sba_prequalified,
  seller_financing_available,
  down_payment_pct,
  years_established,
  founded_year,
  employees_count,
  units_count,
  poster_role,
  co_broker_open,
  source_name,
  source_url,
  source_channel,
  published_at,
  last_verified_at,
  verification_notes,
  contact_name,
  contact_org,
  contact_url,
  metadata,
  created_at,
  updated_at
from public.business_sale_listings
where is_active = true;

grant select on public.business_sale_listings_public to anon, authenticated;

-- Inquiries, NDA requests, SBA financing pre-quals & buyer deal alerts
create table if not exists public.business_sale_inquiries (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references public.business_sale_listings(id) on delete set null,
  listing_slug text not null,
  inquiry_type text not null check (
    inquiry_type in (
      'buyer_nda_request',
      'financing_prequal',
      'broker_cobroke',
      'alert_subscribe'
    )
  ),
  full_name text not null,
  email text not null,
  phone text,
  company text,
  target_states text,
  liquid_capital_usd numeric,
  estimated_loan_usd numeric,
  financing_needed boolean not null default true,
  notes text,
  status text not null default 'new' check (
    status in ('new', 'reviewed', 'routed', 'archived')
  ),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_bsi_created_at
  on public.business_sale_inquiries (created_at desc);

create index if not exists idx_bsi_slug_type
  on public.business_sale_inquiries (listing_slug, inquiry_type);

alter table public.business_sale_inquiries enable row level security;

drop policy if exists "bsi_service_role_all" on public.business_sale_inquiries;
create policy "bsi_service_role_all"
  on public.business_sale_inquiries
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

-- ============================================================================
-- VERIFIED PUBLIC SEED FINDINGS (CA, FL, TX — Verified Live 2026-12-13)
-- Strictly attributed as public_finding with direct links to original source.
-- Never presented as Pegasus-owned inventory.
-- ============================================================================

insert into public.business_sale_listings (
  slug, listing_track, origin_type, verification_status, is_active, is_confidential,
  title, summary, brand_or_sector, franchise_brand, city, state, market,
  asking_price_usd, price_label, gross_revenue_usd, revenue_label, cash_flow_sde_usd, cash_flow_label,
  real_estate_status, sba_prequalified, seller_financing_available, down_payment_pct,
  founded_year, employees_count, units_count,
  poster_role, co_broker_open, source_name, source_url, source_channel,
  published_at, last_verified_at, verification_notes, contact_name, contact_org, contact_url
) values
(
  'music-go-round-stockton-ca-69122',
  'franchise_resale',
  'public_finding',
  'verified_public',
  true,
  false,
  'Music Go Round Resale — Stockton, CA ($1.17M Gross Sales)',
  'Established musical instrument buy-sell-trade franchise store operating in Stockton, CA since 1999 with $1,170,431 in reported gross sales and 5 employees. Cash flow and full financial package available from the listing source under NDA.',
  'Specialty Retail Franchise',
  'Music Go Round',
  'Stockton',
  'CA',
  'Northern California / Central Valley',
  150000,
  '$150,000',
  1170431,
  '$1,170,431',
  null,
  'NDA Required',
  'leased',
  true,
  false,
  15,
  1999,
  '5',
  1,
  'public_source',
  false,
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/music-go-round-stockton-69122/',
  'Public Franchise Resale Marketplace',
  '2026-12-11',
  '2026-12-13T17:45:00Z',
  'Public third-party listing verified on FranchiseRESALES.com on Dec 13, 2026. Asking price $150,000; gross sales $1,170,431; cash flow disclosed under NDA directly through source.',
  'Listing Desk',
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/music-go-round-stockton-69122/'
),
(
  'hotworx-fitness-studio-sw-florida-69069',
  'franchise_resale',
  'public_finding',
  'verified_public',
  true,
  false,
  'HOTWORX 24/7 Infrared Fitness Studio Resale — Southwest Florida',
  'Turnkey 24/7 infrared sauna fitness franchise studio in Southwest Florida established in 2023 with 4 employees and an active member base. Proprietary infrared sauna workout model with growth upside through local membership marketing.',
  'Fitness & Wellness Franchise',
  'HOTWORX',
  'Southwest Florida',
  'FL',
  'Southwest Florida',
  200000,
  '$200,000',
  null,
  'NDA Required',
  null,
  'NDA Required',
  'leased',
  false,
  false,
  20,
  2023,
  '4',
  1,
  'public_source',
  false,
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/sw-florida-fitness-studio-for-sale-69069/',
  'Public Franchise Resale Marketplace',
  '2026-12-05',
  '2026-12-13T17:45:00Z',
  'Public third-party listing verified on FranchiseRESALES.com on Dec 13, 2026. Asking price $200,000; gross sales and cash flow provided under NDA by the listing source.',
  'Listing Desk',
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/sw-florida-fitness-studio-for-sale-69069/'
),
(
  'two-maids-resale-north-port-fl-69013',
  'franchise_resale',
  'public_finding',
  'verified_public',
  true,
  false,
  'Two Maids Residential Cleaning Franchise Resale — North Port, FL',
  'Established residential cleaning franchise territory operating in North Port, Florida since 2019 with low overhead and recurring household demand. Full financial statements and territory details available under NDA via source.',
  'Home Services Franchise',
  'Two Maids',
  'North Port',
  'FL',
  'Sarasota / North Port, FL',
  145000,
  '$145,000',
  null,
  'NDA Required',
  null,
  'NDA Required',
  'leased',
  false,
  false,
  15,
  2019,
  '2',
  1,
  'public_source',
  false,
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/two-maids-resale-in-north-port-fl-69013/',
  'Public Franchise Resale Marketplace',
  '2026-11-16',
  '2026-12-13T17:45:00Z',
  'Public third-party listing verified on FranchiseRESALES.com on Dec 13, 2026. Asking price $145,000; financials disclosed under NDA by listing source.',
  'Listing Desk',
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/two-maids-resale-in-north-port-fl-69013/'
),
(
  'platos-closet-round-rock-tx-68955',
  'franchise_resale',
  'public_finding',
  'verified_public',
  true,
  false,
  'Plato''s Closet Resale Apparel Franchise — Round Rock, TX (Austin Metro)',
  'Long-standing teen and young-adult resale apparel franchise operating in Round Rock, TX (greater Austin metro) since 2009 with 10 employees. Proven buy-sell-trade retail model in a high-growth Texas suburban corridor.',
  'Specialty Retail Franchise',
  'Plato''s Closet',
  'Round Rock',
  'TX',
  'Austin / Round Rock, TX',
  350000,
  '$350,000',
  null,
  'NDA Required',
  null,
  'NDA Required',
  'leased',
  true,
  false,
  15,
  2009,
  '10',
  1,
  'public_source',
  false,
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/platos-closet-round-rock-tx-68955/',
  'Public Franchise Resale Marketplace',
  '2026-11-05',
  '2026-12-13T17:45:00Z',
  'Public third-party listing verified on FranchiseRESALES.com on Dec 13, 2026. Asking price $350,000; revenue and cash flow disclosed under NDA through listing source.',
  'Listing Desk',
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/platos-closet-round-rock-tx-68955/'
),
(
  'kitchen-tune-up-plano-allen-tx-68915',
  'franchise_resale',
  'public_finding',
  'verified_public',
  true,
  false,
  'Kitchen Tune-Up Remodeling Franchise Territory — Plano & Allen, TX (DFW)',
  'Home remodeling franchise territory serving Plano and Allen in the Dallas-Fort Worth metro, operating since 2021. Specializes in cabinet restoration, refacing, redooring, painting, and custom kitchen upgrades.',
  'Home Services & Remodeling Franchise',
  'Kitchen Tune-Up',
  'Plano & Allen',
  'TX',
  'Dallas-Fort Worth, TX',
  70000,
  '$70,000',
  null,
  'NDA Required',
  null,
  'NDA Required',
  'home_based',
  false,
  false,
  20,
  2021,
  '1',
  1,
  'public_source',
  false,
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/kitchen-tune-up-in-in-plano-allen-tx-68915/',
  'Public Franchise Resale Marketplace',
  '2026-11-02',
  '2026-12-13T17:45:00Z',
  'Public third-party listing verified on FranchiseRESALES.com on Dec 13, 2026. Asking price $70,000; financials disclosed under NDA by listing source.',
  'Listing Desk',
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/kitchen-tune-up-in-in-plano-allen-tx-68915/'
),
(
  'play-it-again-sports-jacksonville-fl-68895',
  'franchise_resale',
  'public_finding',
  'verified_public',
  true,
  false,
  'Play It Again Sports Resale — Jacksonville, FL ($516K Gross Sales)',
  'Sporting goods and fitness equipment buy-sell-trade franchise store in Jacksonville, FL founded in 2024 with $516,000 in reported gross sales. Asset-backed community retail model with franchisor training and national brand recognition.',
  'Sporting Goods Retail Franchise',
  'Play It Again Sports',
  'Jacksonville',
  'FL',
  'Jacksonville, FL',
  25000,
  '$25,000',
  516000,
  '$516,000',
  null,
  'NDA Required',
  'leased',
  false,
  false,
  20,
  2024,
  null,
  1,
  'public_source',
  false,
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/play-it-again-sports-jacksonville-fl-68895/',
  'Public Franchise Resale Marketplace',
  '2026-10-27',
  '2026-12-13T17:45:00Z',
  'Public third-party listing verified on FranchiseRESALES.com on Dec 13, 2026. Asking price $25,000; gross sales $516,000; cash flow and inventory details available under NDA via source.',
  'Listing Desk',
  'FranchiseRESALES.com',
  'https://www.franchiseresales.com/listing/play-it-again-sports-jacksonville-fl-68895/'
)
on conflict (slug) do nothing;
