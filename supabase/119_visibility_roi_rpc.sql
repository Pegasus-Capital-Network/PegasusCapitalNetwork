-- ============================================================================
-- PEGASUS Migration 119 — Member Visibility & ROI Analytics RPC
-- IDEMPOTENT. Safe to run multiple times.
--
-- Exposes a single, privacy-safe read-only RPC `get_my_visibility_roi(p_days)`
-- for the signed-in member's Dashboard (`dashboard.html`):
--   - Personal profile views (/u/<slug>) from `site_events` (30d, last 7d, prior 7d)
--   - Owned business / presence page views from `presence_views_daily`
--   - Per-page breakdown (personal profile + owned company/project/event pages)
--   - Top external referrer domains (`site_events.ref_host`)
--   - Inbound connections (30d), active deal rooms, and financing scenarios
--
-- SECURITY MODEL:
--   - Strictly scoped to `auth.uid()` (never exposes another member's analytics).
--   - `site_events` and `presence_views_daily` remain locked from direct table reads.
--   - Zero `anon` grants.
-- ============================================================================

create or replace function public.get_my_visibility_roi(p_days int default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid             uuid := auth.uid();
  v_days          int  := greatest(7, least(coalesce(p_days, 30), 90));
  v_slug          text;
  v_full_name     text;
  v_prof_30       int  := 0;
  v_prof_7        int  := 0;
  v_prof_prev7    int  := 0;
  v_pres_30       int  := 0;
  v_pres_7        int  := 0;
  v_pres_prev7    int  := 0;
  v_conn_in       int  := 0;
  v_rooms_active  int  := 0;
  v_scenarios     int  := 0;
  v_pages         jsonb := '[]'::jsonb;
  v_referrers     jsonb := '[]'::jsonb;
  v_owned_slugs   text[] := array[]::text[];
begin
  if uid is null then
    raise exception 'not_authenticated';
  end if;

  select profile_slug, full_name
    into v_slug, v_full_name
    from public.profiles
   where id = uid;

  -- 1. Personal profile views from site_events (/u/<slug>)
  if v_slug is not null and btrim(v_slug) <> '' then
    select
      count(*) filter (where at >= now() - make_interval(days => v_days))::int,
      count(*) filter (where at >= now() - interval '7 days')::int,
      count(*) filter (where at >= now() - interval '14 days' and at < now() - interval '7 days')::int
      into v_prof_30, v_prof_7, v_prof_prev7
      from public.site_events
     where event = 'page_view'
       and (path = ('/u/' || v_slug) or slug = v_slug)
       and at >= now() - make_interval(days => greatest(v_days, 14));
  end if;

  -- 2. Owned presences (company / business / event / fund / project pages)
  select coalesce(array_agg(p.slug), array[]::text[])
    into v_owned_slugs
    from public.presences p
   where p.owner_user_id = uid
     and p.status = 'active'
     and p.slug is not null;

  select
    coalesce(sum(v.views) filter (where v.day > current_date - v_days), 0)::int,
    coalesce(sum(v.views) filter (where v.day > current_date - 7), 0)::int,
    coalesce(sum(v.views) filter (where v.day <= current_date - 7 and v.day > current_date - 14), 0)::int
    into v_pres_30, v_pres_7, v_pres_prev7
    from public.presence_views_daily v
    join public.presences p on p.id = v.presence_id
   where p.owner_user_id = uid
     and p.status = 'active'
     and v.day > current_date - greatest(v_days, 14);

  -- Per-page breakdown (top 6 owned presences by views)
  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
    into v_pages
    from (
      select
        p.name,
        p.slug,
        p.presence_type,
        coalesce(sum(v.views) filter (where v.day > current_date - v_days), 0)::int as views_period,
        coalesce(sum(v.views) filter (where v.day > current_date - 7), 0)::int as views_7d
      from public.presences p
      left join public.presence_views_daily v
        on v.presence_id = p.id and v.day > current_date - v_days
      where p.owner_user_id = uid
        and p.status = 'active'
      group by p.id, p.name, p.slug, p.presence_type
      order by views_period desc, p.created_at desc
      limit 6
    ) t;

  -- 3. Top external traffic referrers across profile + owned business pages
  if (v_slug is not null and btrim(v_slug) <> '') or coalesce(array_length(v_owned_slugs, 1), 0) > 0 then
    select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
      into v_referrers
      from (
        select ref_host as host, count(*)::int as visits
          from public.site_events
         where event = 'page_view'
           and at >= now() - make_interval(days => v_days)
           and ref_host is not null
           and ref_host <> ''
           and ref_host not ilike '%pegasuscapitalnetwork.com'
           and (
             (v_slug is not null and (path = ('/u/' || v_slug) or slug = v_slug))
             or (coalesce(array_length(v_owned_slugs, 1), 0) > 0 and slug = any(v_owned_slugs))
           )
         group by ref_host
         order by visits desc
         limit 5
      ) r;
  end if;

  -- 4. Inbound network activity (connections, deal rooms, financing scenarios)
  select count(*)::int
    into v_conn_in
    from public.member_connections
   where recipient_user_id = uid
     and created_at >= now() - make_interval(days => v_days);

  select count(*)::int
    into v_rooms_active
    from public.deal_rooms d
   where d.status = 'active'
     and (
       d.owner_id = uid
       or exists (
         select 1 from public.deal_room_participants drp
         where drp.deal_room_id = d.id
           and drp.user_id = uid
           and drp.status in ('active','invited')
       )
     );

  select count(*)::int
    into v_scenarios
    from public.financing_requests
   where user_id = uid
     and created_at >= now() - make_interval(days => v_days);

  return jsonb_build_object(
    'days',               v_days,
    'profile_slug',       v_slug,
    'profile_name',       v_full_name,
    'profile_views',      v_prof_30,
    'presence_views',     v_pres_30,
    'total_views',        v_prof_30 + v_pres_30,
    'views_7d',           v_prof_7 + v_pres_7,
    'views_prev_7d',      v_prof_prev7 + v_pres_prev7,
    'owned_pages_count',  coalesce(array_length(v_owned_slugs, 1), 0),
    'pages',              v_pages,
    'referrers',          v_referrers,
    'inbound_connections',v_conn_in,
    'active_deal_rooms',  v_rooms_active,
    'scenarios_submitted',v_scenarios,
    'generated_at',       now()
  );
end $$;

revoke all on function public.get_my_visibility_roi(int) from public, anon;
grant execute on function public.get_my_visibility_roi(int) to authenticated, service_role;
