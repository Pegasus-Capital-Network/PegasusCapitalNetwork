-- ============================================================================
-- PEGASUS Migration 123 — Education category + directory alias fixes
--
-- Adds an "Education & Training" category under the Transaction & Services
-- section so professional-education companies (licensing prep, courses,
-- academies) stop falling into "Other" on company pages and in the directory.
--
-- Also registers aliases for a few free-text category labels that were in use
-- but unmapped, so they resolve to their canonical category instead of "Other"
-- in public_business_directory:
--   "Mortgage Brokers"                     -> mortgage-brokers
--   "Private Lender"                       -> private-lenders
--   "Real Estate Investors & Associations" -> investment-firms
--   "Education"                            -> education (new)
--
-- Reference data only. Depends on 084 (taxonomy) and 109 (sections). IDEMPOTENT.
-- ============================================================================

insert into public.pn_categories (slug,label,section_slug,sort) values
  ('education', 'Education & Training', 'services', 7)
on conflict (slug) do update set label=excluded.label, section_slug=excluded.section_slug, sort=excluded.sort;

insert into public.pn_category_aliases (alias,cat_slug) values
  ('education','education'),
  ('education & training','education'),
  ('mortgage brokers','mortgage-brokers'),
  ('private lender','private-lenders'),
  ('real estate investors & associations','investment-firms')
on conflict (alias) do update set cat_slug=excluded.cat_slug;

notify pgrst, 'reload schema';
select 'education category ready' as status;
