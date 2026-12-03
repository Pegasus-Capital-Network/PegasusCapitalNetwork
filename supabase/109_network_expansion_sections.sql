-- ============================================================================
-- PEGASUS Migration 109 — Network expansion: five new directory sections
--
-- Widens the business directory beyond finance + real estate so more
-- professions have a reason to come to Pegasus:
--   construction  Construction & Development
--   energy        Energy & Power
--   international International Business & Market Entry
--   business      Family Business, Succession & M&A
--   franchise     Franchise & Multi-Unit
--
-- Developers & Builders moves from Real Estate into Construction & Development
-- (old URLs are 301-redirected in netlify.toml). Sections/categories with no
-- companies stay invisible: the facet views only count real company pages.
--
-- Reference data only. Depends on 084 (taxonomy). IDEMPOTENT.
-- ============================================================================

insert into public.pn_sections (slug,label,sort) values
  ('capital',      'Capital & Lenders',                      1),
  ('advisors',     'Advisors & Brokers',                     2),
  ('realestate',   'Real Estate',                            3),
  ('construction', 'Construction & Development',             4),
  ('energy',       'Energy & Power',                         5),
  ('business',     'Family Business, Succession & M&A',      6),
  ('franchise',    'Franchise & Multi-Unit',                 7),
  ('international','International Business & Market Entry',  8),
  ('services',     'Transaction & Services',                 9),
  ('other',        'Other',                                 99)
on conflict (slug) do update set label=excluded.label, sort=excluded.sort;

insert into public.pn_categories (slug,label,section_slug,sort) values
  -- Construction & Development
  ('developers-builders',   'Developers & Builders',                   'construction', 1),
  ('general-contractors',   'General Contractors',                     'construction', 2),
  ('specialty-contractors', 'Specialty & Trade Contractors',           'construction', 3),
  ('architecture-design',   'Architecture & Design',                   'construction', 4),
  ('engineering-firms',     'Engineering Firms',                       'construction', 5),
  ('construction-services', 'Construction Services, Equipment & Tech', 'construction', 6),
  -- Energy & Power
  ('energy-developers',     'Renewable & Storage Developers',          'energy', 1),
  ('power-producers',       'Utilities & Power Producers',             'energy', 2),
  ('epc-electrical',        'EPC & Electrical Contractors',            'energy', 3),
  ('power-equipment',       'Power Equipment & Suppliers',             'energy', 4),
  ('data-centers',          'Data Centers & Digital Infrastructure',   'energy', 5),
  ('energy-capital',        'Energy & Infrastructure Capital',         'energy', 6),
  -- Family Business, Succession & M&A
  ('business-brokers',      'Business Brokers & M&A Advisors',         'business', 1),
  ('business-acquirers',    'Search Funds & Business Acquirers',       'business', 2),
  ('family-business',       'Family Business & Succession Advisors',   'business', 3),
  ('valuation-exit',        'Valuation & Exit Planning',               'business', 4),
  -- Franchise & Multi-Unit
  ('franchise-brands',      'Franchise Brands',                        'franchise', 1),
  ('multi-unit-operators',  'Multi-Unit Operators',                    'franchise', 2),
  ('franchise-advisors',    'Franchise Development & Consultants',     'franchise', 3),
  ('franchise-finance',     'Franchise Finance',                       'franchise', 4),
  -- International Business & Market Entry
  ('chambers-trade',        'Chambers of Commerce & Trade Associations','international', 1),
  ('market-entry',          'Market Entry & Investment Promotion',     'international', 2),
  ('foreign-investment',    'Foreign Investment & EB-5',               'international', 3),
  ('cross-border-legal',    'International Legal, Tax & Immigration',  'international', 4)
on conflict (slug) do update set label=excluded.label, section_slug=excluded.section_slug, sort=excluded.sort;

insert into public.pn_category_aliases (alias,cat_slug) values
  ('general contractors','general-contractors'), ('general contractor','general-contractors'),
  ('construction company','general-contractors'), ('contractor','general-contractors'),
  ('specialty & trade contractors','specialty-contractors'), ('specialty contractor','specialty-contractors'),
  ('electrical contractor','specialty-contractors'), ('mechanical contractor','specialty-contractors'),
  ('architecture & design','architecture-design'), ('architecture','architecture-design'), ('architect','architecture-design'),
  ('engineering firms','engineering-firms'), ('engineering','engineering-firms'), ('engineering firm','engineering-firms'),
  ('construction services, equipment & tech','construction-services'), ('construction management','construction-services'),
  ('construction technology','construction-services'), ('equipment rental','construction-services'),
  ('renewable & storage developers','energy-developers'), ('renewable energy developer','energy-developers'),
  ('solar developer','energy-developers'), ('energy storage developer','energy-developers'),
  ('utilities & power producers','power-producers'), ('utility','power-producers'), ('power producer','power-producers'),
  ('epc & electrical contractors','epc-electrical'), ('epc contractor','epc-electrical'),
  ('power equipment & suppliers','power-equipment'), ('power equipment','power-equipment'),
  ('data centers & digital infrastructure','data-centers'), ('data center','data-centers'), ('data centers','data-centers'),
  ('energy & infrastructure capital','energy-capital'), ('infrastructure investor','energy-capital'),
  ('business brokers & m&a advisors','business-brokers'), ('business broker','business-brokers'), ('m&a advisor','business-brokers'),
  ('search funds & business acquirers','business-acquirers'), ('search fund','business-acquirers'),
  ('family business & succession advisors','family-business'), ('family business advisor','family-business'),
  ('valuation & exit planning','valuation-exit'), ('business valuation','valuation-exit'), ('exit planning','valuation-exit'),
  ('franchise brands','franchise-brands'), ('franchisor','franchise-brands'), ('franchise brand','franchise-brands'),
  ('multi-unit operators','multi-unit-operators'), ('franchisee','multi-unit-operators'), ('multi-unit operator','multi-unit-operators'),
  ('franchise development & consultants','franchise-advisors'), ('franchise consultant','franchise-advisors'),
  ('franchise finance','franchise-finance'),
  ('chambers of commerce & trade associations','chambers-trade'), ('chamber of commerce','chambers-trade'),
  ('trade association','chambers-trade'),
  ('market entry & investment promotion','market-entry'), ('market entry','market-entry'), ('investment promotion','market-entry'),
  ('foreign investment & eb-5','foreign-investment'), ('eb-5','foreign-investment'), ('eb-5 regional center','foreign-investment'),
  ('international legal, tax & immigration','cross-border-legal'), ('immigration law','cross-border-legal'),
  ('international law firm','cross-border-legal')
on conflict (alias) do update set cat_slug=excluded.cat_slug;

notify pgrst, 'reload schema';
select 'network expansion sections ready' as status;
