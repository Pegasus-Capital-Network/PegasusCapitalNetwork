-- ============================================================================
-- PEGASUS Migration 115 — MortgageConnect on Pegasus Products (Dec 2026)
-- A standalone product listing. Facts come from the product's own site and
-- live demo (mortgageconnect.app). The owner is not named anywhere public.
-- Requests go to the Pegasus products inbox (contact_email is null).
-- Not announced on social: public_consent is false until the owner turns it on.
-- IDEMPOTENT (on conflict do nothing).
-- ============================================================================

insert into public.pn_products (slug, company_name, name, tagline, description, category, audience, stage, stage_label, offer, pricing_text,
  primary_label, signup_url, website_url, image_urls, features, intents, intent_notes, fine_print,
  status, featured, sort, public_consent)
values
('mortgageconnect', 'MortgageConnect', 'MortgageConnect',
 'Borrower intake for lending teams: a financing request becomes a structured deal summary, ready for review.',
 'MortgageConnect replaces the first phone call and the email chain. The borrower picks a financing path, answers one question at a time on a phone, sees the deal math with its calculation basis, and gets a document checklist for that deal. With consent, the lending team receives one consistent summary: deal facts, ratios and what is still missing. The team reviews complete requests instead of chasing details. Lending decisions stay with licensed people.',
 'Lending software', 'Private real estate lenders and mortgage broker teams',
 'pilot', 'Pilots open', 'Live demo · pilots open',
 'Subscription for a lending team, with setup under the team''s own name. Pilot terms and pricing are agreed with each team.',
 'Open the live demo', 'https://mortgageconnect.app/demo', 'https://mortgageconnect.app',
 array['/assets/products/mortgageconnect-intake.jpg','/assets/products/mortgageconnect-summary.jpg'],
 '[{"t":"Four investment paths","x":"Fix & Flip, Bridge, Ground-Up Construction and Rental / DSCR, each with its own questions."},
   {"t":"Deal math in the open","x":"Loan to cost, loan to value, after-repair value and DSCR, shown with the numbers behind them."},
   {"t":"One question at a time","x":"Built for a phone. The borrower can change an answer and stale answers are cleared."},
   {"t":"Checklist for the deal","x":"The documents this deal needs, uploaded privately behind a two-step sign-in."},
   {"t":"Consent before sending","x":"The summary goes to your CRM only after the borrower agrees. Delivery is tracked and can be retried."},
   {"t":"Built for sensitive data","x":"Field encryption, an audit trail, 60-day retention and account deletion."}]'::jsonb,
 array['pilots','customers','acquisition'],
 '{"pilots":"Private lenders and broker teams that want to run borrower intake on their own deals for a set period. The pilot measures how complete requests arrive, review time and delivery to your CRM.",
   "customers":"A subscription for your team, set up under your name with your licence lines and your CRM. Open the live demo to see the borrower side first.",
   "acquisition":"Open to a conversation with a strategic buyer of the product. Details are shared privately."}'::jsonb,
 'MortgageConnect is software, not a lender. It gives no loan approval, pre-approval, rate quote or lender match. The live demo uses sample data with simulated sign-in, storage and delivery. The product is in pilot stage and pre-revenue.',
 'active', true, 4, false)
on conflict (slug) do nothing;

select slug, status, sort, public_consent from public.pn_products order by sort;
