# Pegasus SQL Migrations Index & Rules

All production database changes live in `supabase/` as idempotent SQL files.

## Rules for new migrations
1. **Strictly increasing unique numeric prefix:** the next migration after `118_deal_room_vault_invites_nda.sql` must be `119_<short_slug>.sql`, `120_...`, etc. Never reuse a prefix.
2. **Idempotent by default:** use `create table if not exists`, `add column if not exists`, `drop policy if exists`, `create or replace function`, and guarded constraint `do $$ ... exception when duplicate_object then null; end $$`.
3. **Self-contained helpers:** do not assume legacy helper triggers (such as `touch_updated_at()`) already exist in every environment — declare `create or replace function` inside the migration when needed.
4. **Least privilege:** never `grant ... to anon` on private tables or privileged RPCs; every `SECURITY DEFINER` function must set `set search_path = public` and verify `auth.uid()` / role explicitly.
5. **Automated check:** `npm run qa:hygiene` enforces zero new duplicate numeric prefixes (> `115`).

## Known legacy exceptions (already applied in production — do not rename)
* `039_admin_edit_profiles.sql` & `039_onboarding_intent.sql`
* `115_live_deals.sql` & `115_mortgageconnect_product.sql`
* `supabase/migrations/` contains 3 early named files (`ai_restructure_surfaces.sql`, `founding_members_welcome.sql`, `pn_jobs.sql`). New migrations go in `supabase/<NNN>_<name>.sql`.
