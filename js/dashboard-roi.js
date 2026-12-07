/* ============================================================================
   PEGASUS — Member Visibility & ROI Analytics Widget (window.PegDashboardROI)
   Mounted inside dashboard.html (#ws-roi). Uses get_my_visibility_roi() RPC
   (migration 119) with an automatic graceful fallback to existing live tables
   (presences + get_presence_views + member_connections + deal_rooms).
   ============================================================================ */
(function(){
  'use strict';

  function esc(s){
    return String(s == null ? '' : s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  }

  function formatDelta(cur7, prev7){
    const c = Number(cur7) || 0;
    const p = Number(prev7) || 0;
    if(c === 0 && p === 0) return { label: 'Building baseline', tone: 'var(--text3)' };
    if(p === 0 && c > 0) return { label: '+' + c + ' in last 7d', tone: 'var(--green)' };
    const pct = Math.round(((c - p) / p) * 100);
    if(pct > 0) return { label: '\u2191 +' + pct + '% vs prior 7d', tone: 'var(--green)' };
    if(pct < 0) return { label: '\u2193 ' + pct + '% vs prior 7d', tone: 'var(--amber)' };
    return { label: 'Steady vs prior 7d', tone: 'var(--text3)' };
  }

  function pageHref(pg){
    const segMap = { company:'business', capital_program:'business', fund:'fund', project:'project', showcase:'showcase', event:'event', property:'property' };
    const seg = segMap[pg.presence_type] || 'business';
    return '/' + seg + '/' + encodeURIComponent(pg.slug || '');
  }

  async function fetchFallback(sb, st){
    const uid = st && st.user && st.user.id;
    const prof = (st && st.profile) || {};
    const slug = prof.profile_slug || null;
    if(!uid) return null;

    const [{ data: owned }, { count: connIn }] = await Promise.all([
      sb.from('presences')
        .select('id,name,slug,presence_type')
        .eq('owner_user_id', uid)
        .eq('status', 'active')
        .limit(6),
      sb.from('member_connections')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_user_id', uid),
    ]);

    const pages = [];
    let presViews = 0;
    for(const item of (owned || [])){
      let v = 0;
      if(item.slug){
        try{
          const vr = await sb.rpc('get_presence_views', { p_slug: item.slug, p_days: 30 });
          if(!vr.error && typeof vr.data === 'number') v = vr.data;
        }catch(_){}
      }
      presViews += v;
      pages.push({ name: item.name, slug: item.slug, presence_type: item.presence_type, views_period: v, views_7d: 0 });
    }

    return {
      days: 30,
      profile_slug: slug,
      profile_name: prof.full_name || null,
      profile_views: 0,
      presence_views: presViews,
      total_views: presViews,
      views_7d: 0,
      views_prev_7d: 0,
      owned_pages_count: pages.length,
      pages,
      referrers: [],
      inbound_connections: connIn || 0,
      active_deal_rooms: ((st && st.dealRooms) || []).length,
      scenarios_submitted: 0,
      _fallback: true,
    };
  }

  function renderCard(d, st){
    const delta = formatDelta(d.views_7d, d.views_prev_7d);
    const tier = (st && st.tier) || 'starter';
    const pages = Array.isArray(d.pages) ? d.pages : [];
    const refs = Array.isArray(d.referrers) ? d.referrers : [];

    const rows = [];
    if(d.profile_slug){
      rows.push(
        '<a href="/u/' + encodeURIComponent(d.profile_slug) + '" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 0;border-bottom:1px solid var(--border);text-decoration:none">' +
          '<div style="min-width:0"><div style="font-size:12.5px;font-weight:600;color:var(--text)">' + esc(d.profile_name || 'Your Public Profile') + '</div>' +
          '<div style="font-size:10px;font-family:var(--mono);color:var(--text3)">/u/' + esc(d.profile_slug) + ' \u00B7 Personal Profile</div></div>' +
          '<span style="font-size:12px;font-family:var(--mono);font-weight:600;color:var(--blue-lt)">' + Number(d.profile_views || 0).toLocaleString() + ' views</span>' +
        '</a>'
      );
    }
    pages.forEach(function(pg){
      rows.push(
        '<a href="' + esc(pageHref(pg)) + '" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 0;border-bottom:1px solid var(--border);text-decoration:none">' +
          '<div style="min-width:0"><div style="font-size:12.5px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(pg.name || pg.slug) + '</div>' +
          '<div style="font-size:10px;font-family:var(--mono);color:var(--text3)">' + esc(pageHref(pg)) + ' \u00B7 ' + esc((pg.presence_type || 'business').replace(/_/g,' ')) + '</div></div>' +
          '<span style="font-size:12px;font-family:var(--mono);font-weight:600;color:var(--teal)">' + Number(pg.views_period || 0).toLocaleString() + ' views</span>' +
        '</a>'
      );
    });

    const refHtml = refs.length
      ? '<div style="margin-top:12px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
          '<span style="font-size:10px;font-family:var(--mono);color:var(--text3);text-transform:uppercase">Top sources:</span>' +
          refs.map(function(r){
            return '<span style="font-size:11px;font-family:var(--mono);padding:3px 8px;border-radius:10px;background:var(--bg2);border:1px solid var(--border);color:var(--text2)">' + esc(r.host) + ' (' + Number(r.visits || 0) + ')</span>';
          }).join('') +
        '</div>'
      : '';

    let ctaHref = '/share-studio.html', ctaLabel = 'Boost visibility with Share Studio \u2192';
    if(Number(d.owned_pages_count || 0) === 0){
      ctaHref = '/claim';
      ctaLabel = 'Claim your company page \u2192';
    } else if(tier === 'starter'){
      ctaHref = '/membership.html?from=roi';
      ctaLabel = 'Unlock Featured Placement & Deal Rooms \u2192';
    }

    return '<div class="card" style="margin-bottom:16px">' +
      '<div class="card-head">' +
        '<div class="card-title">Visibility &amp; Network ROI <span style="font-size:10px;font-family:var(--mono);color:var(--text3);font-weight:400">\u00B7 Last ' + Number(d.days || 30) + ' days</span></div>' +
        '<a class="link" href="' + esc(ctaHref) + '">' + esc(ctaLabel) + '</a>' +
      '</div>' +
      '<div class="card-body">' +
        '<div class="grid g4" style="margin-bottom:14px">' +
          '<div class="stat" style="--accent:var(--blue)"><div class="stat-l">Total Views</div><div class="stat-v" style="margin-top:6px">' + Number(d.total_views || 0).toLocaleString() + '</div><div class="stat-m" style="color:' + delta.tone + '">' + esc(delta.label) + '</div></div>' +
          '<div class="stat" style="--accent:var(--teal)"><div class="stat-l">Owned Pages</div><div class="stat-v" style="margin-top:6px;color:var(--teal)">' + Number(d.owned_pages_count || 0) + '</div><div class="stat-m" style="color:var(--text3)">' + (Number(d.owned_pages_count || 0) ? 'Company / presence' : 'Claim your company') + '</div></div>' +
          '<div class="stat" style="--accent:var(--green)"><div class="stat-l">Inbound Connections</div><div class="stat-v" style="margin-top:6px;color:var(--green)">' + Number(d.inbound_connections || 0) + '</div><div class="stat-m" style="color:var(--text3)">Direct member reach</div></div>' +
          '<div class="stat" style="--accent:var(--amber)"><div class="stat-l">Active Deal Rooms</div><div class="stat-v" style="margin-top:6px;color:var(--amber)">' + Number(d.active_deal_rooms || 0) + '</div><div class="stat-m" style="color:var(--text3)">' + Number(d.scenarios_submitted || 0) + ' scenarios (30d)</div></div>' +
        '</div>' +
        (rows.length ? '<div>' + rows.join('') + '</div>' : '<div style="font-size:12px;color:var(--text3)">Share your profile or claim your company listing to start tracking discovery views here.</div>') +
        refHtml +
      '</div></div>';
  }

  async function mount(hostEl, st){
    if(!hostEl || !st || st.mode !== 'live' || !st.user) return;
    try{
      const sb = await window.PegSB.ready;
      if(!sb) return;
      let data = null;
      const r = await sb.rpc('get_my_visibility_roi', { p_days: 30 });
      if(!r.error && r.data){
        data = r.data;
      } else {
        data = await fetchFallback(sb, st);
      }
      if(data) hostEl.innerHTML = renderCard(data, st);
    }catch(_){
      // Non-fatal: keep dashboard clean
    }
  }

  window.PegDashboardROI = { mount, formatDelta, renderCard, pageHref };
})();
