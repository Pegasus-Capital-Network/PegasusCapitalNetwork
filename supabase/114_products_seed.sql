-- ============================================================================
-- PEGASUS Migration 114 — First products (Dec 2026)
-- OurMTG, Measured Decision AI, EMIADA. Facts come from each company's own
-- site (ourmtg.com, measureddecision.ai, emiada.ai) and, for the Measured
-- Decision raise, from its consented funding application. Owners/founders are
-- not named anywhere public. Announcements are spaced: OurMTG today,
-- EMIADA Dec 5, Measured Decision AI Dec 8 (one product per day at most).
-- IDEMPOTENT (on conflict do nothing / update).
-- ============================================================================

-- Company pages for the two products that had none.
insert into public.presences (presence_type, owner_user_id, created_by_user_id, name, slug, tagline, short_description, category, industry, location, website_url,
                              visibility, status, public_preview_enabled, show_owner_publicly, metadata)
select 'company', '751a15a1-01e9-4f21-a9c8-57f83f12bb82', '751a15a1-01e9-4f21-a9c8-57f83f12bb82', v.name, v.slug, v.tagline, v.descr, v.cat, v.ind, v.loc, v.site,
       'public_preview', 'active', true, false, jsonb_build_object('source','products_2026_12')
  from (values
    ('OurMTG','ourmtg','AI file preparation for mortgage brokers','OurMTG is a borrower, document and pre-underwriting workspace for mortgage brokers, loan officers and processors.','Proptech / Fintech / AI','Mortgage software','Los Angeles, CA','https://ourmtg.com'),
    ('EMIADA','emiada','Practice difficult conversations with AI','EMIADA lets people practice difficult conversations with an AI role-player and review which responses moved the conversation forward.','Artificial Intelligence','Communication practice',null,'https://emiada.ai')
  ) as v(name, slug, tagline, descr, cat, ind, loc, site)
 where not exists (select 1 from public.presences p where p.slug = v.slug);

insert into public.pn_products (slug, presence_id, company_name, name, tagline, description, category, audience, stage, stage_label, offer, pricing_text,
  primary_label, signup_url, website_url, learn_url, videos, image_urls, features, intents, intent_notes, fine_print, contact_email,
  status, featured, sort, public_consent, announce_after)
values
-- ── OurMTG ──────────────────────────────────────────────────────────────────
('ourmtg', (select id from public.presences where slug='ourmtg'), 'OurMTG', 'OurMTG',
 'AI file preparation for mortgage brokers, before the file reaches your LOS.',
 'OurMTG is a borrower, document and pre-underwriting workspace for mortgage teams. The borrower completes the application in a guided conversation and uploads documents in the same place. AI reads the documents, finds what is missing and prepares specific follow-up requests. The team reviews income, liabilities and open questions in one pre-underwriting view, then hands an organized file to the LOS. The licensed professional stays in control of every decision.',
 'Mortgage software', 'Mortgage brokers, mortgage companies, loan officers, processors and broker owners',
 'pilot', 'Founding access', '6 months free',
 'Founding access is free for the first 6 months. After the trial, each team and OurMTG agree on the next step together.',
 'Start 6 months free', 'https://ourmtg.com/start', 'https://ourmtg.com/professionals', 'https://ourmtg.com/presentation/',
 '[{"url":"https://ourmtg.com/presentation/media/ourmtg-overview.mp4","poster":"/assets/products/ourmtg-video.jpg","label":"OurMTG overview · 1 min 49 sec"},
   {"url":"https://ourmtg.com/explanation/media/ourmtg-explanation.mp4","poster":"/assets/products/ourmtg-explained.jpg","label":"OurMTG explained · 1 min 34 sec"}]'::jsonb,
 array['/assets/products/ourmtg-workspace.jpg','/assets/products/ourmtg-workflow.jpg'],
 '[{"t":"Conversational 1003","x":"The borrower works through the application step by step, not a long form and not a generic chatbot."},
   {"t":"Secure document collection","x":"Documents are requested and uploaded inside the same borrower workspace, scoped to the file."},
   {"t":"AI document review","x":"Reads documents, spots incomplete sets and missing pages, and lists the exact follow-up work."},
   {"t":"Pre-underwriting workspace","x":"Income, liabilities, documents and file gaps reconciled in one internal review."},
   {"t":"Borrower follow-up","x":"File-specific requests prepared from the same file state, with a record of what was sent."},
   {"t":"Clean LOS handoff","x":"An organized worksheet and file package for your existing LOS, such as ARIVE. Handoff stays manual and staff-controlled."}]'::jsonb,
 array['customers','pilots','partners'],
 '{"customers":"Founding access: the full workspace free for the first 6 months. Register on ourmtg.com and the team sets up your organization, or book a call first.",
   "pilots":"Brokerages that want to run the workflow on real files with the OurMTG team, around the lenders and programs they already use.",
   "partners":"Companies that serve mortgage brokers: processing firms, trainers, LOS consultants and brokerage networks."}'::jsonb,
 'OurMTG is not a lender, an automated underwriting system or a credit decision engine, and it does not replace your LOS. Material credit decisions remain with licensed professionals.',
 'westccmortgage@gmail.com', 'active', true, 1, true, now() + interval '90 minutes'),

-- ── Measured Decision AI ────────────────────────────────────────────────────
('measured-decision-ai', (select id from public.presences where slug='measured-decision-ai'), 'Measured Decision AI', 'Measured Decision AI',
 'Decision intelligence for the physical world: AI measures what changed on a site, and a person approves the decision.',
 'Measured Decision AI observes what is happening in a real environment, measures what changed, connects the evidence and helps people decide what happens next. AI agents organize documents, images, timelines and field captures by place and time, and show what is missing or conflicting. A reviewer approves every decision. There is a working web Studio and a native Apple Vision Pro app that lets a reviewer step inside 360° captures of a project.',
 'AI · Decision intelligence', 'Construction, insurance and facilities teams',
 'pilot', 'Pre-revenue · pilots open', 'Pilots open',
 'Pilot terms are agreed with each design partner.',
 null, null, 'https://measureddecision.ai', null,
 '[{"url":"https://measureddecision.ai/assets/video/from-answer-to-evidence-hero.mp4?v=20260907-1","poster":"/assets/products/measured-decision-video.jpg","label":"From Answer to Evidence · 2 min 8 sec"}]'::jsonb,
 array['/assets/products/measured-decision-hero.jpg'],
 '[{"t":"Evidence by place and time","x":"Documents, photos, timelines and field activity organized around where and when they happened."},
   {"t":"Multi-agent review","x":"AI agents compare what changed, link the evidence and flag what is missing or conflicting."},
   {"t":"A person decides","x":"Every finding goes to a human reviewer, with a path back to the source."},
   {"t":"Web Studio","x":"The working review environment, in the browser."},
   {"t":"Apple Vision Pro app","x":"Step inside 360° captures of a project and confirm what you see."},
   {"t":"Built for site work","x":"Construction progress, insurance claims and facility conditions."}]'::jsonb,
 array['pilots','investment'],
 '{"pilots":"First pilots and design partners in construction, insurance and facilities: a real site, a defined question, and a reviewer who approves the findings.",
   "investment":"Raising a $750K pre-seed for an 18-month plan: build the team, run pilots, test. Members can also find the company in Seeking Capital."}'::jsonb,
 'Measured Decision AI is pre-revenue.',
 'hello@measureddecision.com', 'active', true, 2, true, '2026-12-08 10:00:00-08'),

-- ── EMIADA ─────────────────────────────────────────────────────────────────
('emiada', (select id from public.presences where slug='emiada'), 'EMIADA', 'EMIADA',
 'Practice difficult conversations with an AI role-player, then see which answers moved it forward.',
 'Speak or type with an AI role-player, see how the other person reacts, then review which of your responses moved the conversation forward. Practice tracks include Sales & Real Estate, where you are the agent or salesperson, and Coaching, where the AI plays your client. A short plan picks three scenarios in a sensible order. Screens, conversation and feedback work in English, Russian, Spanish, French and Chinese.',
 'AI · Communication practice', 'Real estate agents, salespeople, coaches and the teams that train them',
 'beta', 'Open to try', 'Free to try, no account',
 'Free to try. Practice works without an account; signing in keeps your practice history.',
 'Try a conversation', 'https://emiada.ai/', 'https://emiada.ai/', null,
 '[]'::jsonb,
 array['/assets/products/emiada-practice.jpg','/assets/products/emiada-start.jpg'],
 '[{"t":"Practice","x":"Speak or type with an AI role-player in a realistic conversation."},
   {"t":"Understand","x":"See how the other person reacts to what you say."},
   {"t":"Replay","x":"Review which responses moved the conversation forward."},
   {"t":"Sales & Real Estate","x":"You are the agent or salesperson; the AI is the client."},
   {"t":"Coaching","x":"You are the coach; the AI plays your client."},
   {"t":"Five languages","x":"English, Russian, Spanish, French and Chinese."}]'::jsonb,
 array['customers','partners','investment'],
 '{"customers":"Open a practice conversation now. No account needed.",
   "partners":"Brokerages, sales teams and coaching programs that want regular practice for their people.",
   "investment":"The company is raising a pre-seed round and is open to meeting investors."}'::jsonb,
 'AI reactions are simulated. Practice conversations are stored so you can review them, and each one can be deleted.',
 null, 'active', true, 3, true, '2026-12-05 10:00:00-08')
on conflict (slug) do nothing;

select slug, status, announce_after from public.pn_products order by sort;
