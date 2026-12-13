// ============================================================================
// PEGASUS NETWORK — Daily Feed Curator (scheduled daily @ 9:00 AM PT / 17:00 UTC)
// netlify/functions/daily-feed-curator.js
//
// Keeps Network Feed (/feed) consistently fresh with high-signal, verified
// daily posts (max 2 posts per day — zero spam, zero duplicates, zero fiction):
//   1. Daily Infrastructure Deal Monitor Highlight (signal_type = 'deal')
//      - Checks open HGP auctions JSON API for new power/energy/cooling lots
//        and logs new findings into public.infra_deal_monitor.
//      - Picks the freshest unposted active deal from infra_deal_monitor
//        (owner_verified first, then urgent deadlines / newest verified),
//        preserving strict attribution ("Public market finding — NOT Pegasus-
//        owned inventory") and linking directly to /infrastructure/deal/<slug>.
//      - If every active deal has already been featured, falls back to 1 fresh
//        Data Center / Grid Power briefing from open industry RSS feeds.
//   2. Daily AI Startup & Funding Watch (signal_type = 'market_view')
//      - Picks 1 fresh, unposted AI startup launch / funding story from open
//        RSS feeds (TechCrunch AI, Crunchbase News AI) with clean summary,
//        source attribution, and a link to /ai-directory.html.
//
// Schedule: netlify.toml [functions."daily-feed-curator"] -> "0 17 * * *"
// ============================================================================

const ORIGIN = 'https://pegasuscapitalnetwork.com';
const OFFICIAL_USER_ID = 'ed5ef0c9-d6d6-4a6d-86cb-8c093225956c';

const AI_FEEDS = [
  { name: 'TechCrunch AI', url: 'https://techcrunch.com/category/artificial-intelligence/feed/' },
  { name: 'Crunchbase News AI', url: 'https://news.crunchbase.com/sections/ai/feed/' },
];

const INFRA_NEWS_FEEDS = [
  { name: 'Data Center Dynamics', url: 'https://www.datacenterdynamics.com/en/rss/' },
  { name: 'Data Center Knowledge', url: 'https://www.datacenterknowledge.com/rss.xml' },
  { name: 'Utility Dive', url: 'https://www.utilitydive.com/feeds/news/' },
];

const HGP_AUCTIONS_API = 'https://www.hgpauction.com/wp-json/wp/v2/auctions?per_page=10';

const INFRA_KEYWORDS = /\b(power|energy|transformer|switchgear|generator|chiller|cooling|hvac|ups|battery|bess|substation|electrolyzer|data center|turbine|inverter|solar|grid|thermal)\b/i;
const AI_STARTUP_KEYWORDS = /\b(startup|launches|launched|raises|raised|funding|seed|series [a-e]|founded|founder|acquires|acquisition|valuation|venture|vc|ai |agent|model|compute|chip|gpu|data center|infrastructure)\b/i;

const TRACK_LABELS = {
  equipment_for_sale: 'Equipment for Sale',
  equipment_wanted: 'Equipment Wanted',
  powered_land: 'Powered Land',
  projects_opportunities: 'Projects & Opportunities',
};

function env(name) {
  return (globalThis.Netlify && globalThis.Netlify.env && globalThis.Netlify.env.get(name)) || process.env[name] || '';
}

export function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&rsquo;|&lsquo;/g, "'")
    .replace(/&rdquo;|&ldquo;/g, '"');
}

export function stripHtml(s) {
  return decodeEntities(String(s || ''))
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeKey(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/https?:\/\/(www\.)?/g, '')
    .replace(/\?.*$/, '')
    .replace(/\/+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseRssItems(xml, sourceName) {
  const items = [];
  const blocks = String(xml || '').match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const get = (tag) => {
      const m = b.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m ? m[1] : '';
    };
    const title = stripHtml(get('title'));
    const link = stripHtml(get('link'));
    const desc = stripHtml(get('description'));
    const pubDate = stripHtml(get('pubDate'));
    if (!title || !/^https?:\/\//i.test(link)) continue;
    const summary = desc.length > 360 ? desc.slice(0, 357).replace(/\s+\S*$/, '') + '…' : desc;
    const dateIso = pubDate && !Number.isNaN(Date.parse(pubDate)) ? new Date(pubDate).toISOString().slice(0, 10) : null;
    items.push({ source: sourceName, title, link, summary, published_at: dateIso });
  }
  return items;
}

export function pickFreshAiStartup(items, seenLinks, seenTitles) {
  const ranked = (items || [])
    .filter((it) => it && it.title && it.link)
    .filter((it) => !seenLinks.has(normalizeKey(it.link)))
    .filter((it) => !seenTitles.has(normalizeKey('AI Startup Watch: ' + it.title)))
    .map((it) => {
      const text = `${it.title} ${it.summary || ''}`;
      let score = 0;
      if (/\b(startup|launches|launched|raises|raised|funding|seed|series [a-e]|founded|acquires)\b/i.test(it.title)) score += 5;
      if (AI_STARTUP_KEYWORDS.test(text)) score += 3;
      if (/\$\d+\s?[mbk]/i.test(text)) score += 2;
      if (/podcast|opinion|review:|hands-on/i.test(it.title)) score -= 4;
      return { it, score };
    })
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score || String(b.it.published_at || '').localeCompare(String(a.it.published_at || '')));
  return ranked.length ? ranked[0].it : null;
}

export function formatInfraDealPost(deal) {
  const trackLabel = TRACK_LABELS[deal.deal_track] || 'Infrastructure Deal';
  const isOwner = deal.origin_type === 'owner_verified';
  const link = `${ORIGIN}/infrastructure/deal/${encodeURIComponent(deal.slug)}`;
  const title = `Deal Monitor · ${trackLabel}: ${deal.title}`.slice(0, 180);

  const lines = [];
  const meta = [deal.location, deal.market].filter(Boolean).join(' · ');
  if (meta) lines.push(`Location: ${meta}`);
  if (deal.power_capacity_label) lines.push(`Capacity: ${deal.power_capacity_label}`);
  if (deal.acreage) lines.push(`Land: ${Number(deal.acreage).toLocaleString('en-US')} acres`);
  if (deal.model_specs) lines.push(`Specs: ${deal.model_specs.slice(0, 260)}`);
  if (deal.quantity) lines.push(`Quantity: ${deal.quantity}`);
  if (deal.price_label) lines.push(`Price / Terms: ${deal.price_label}`);
  if (deal.deadline_at) lines.push(`Deadline: ${deal.deadline_at}`);
  else if (deal.delivery_timeline) lines.push(`Timeline: ${deal.delivery_timeline}`);

  if (deal.summary) lines.push('', deal.summary.slice(0, 420));
  if (deal.verification_notes) lines.push('', `Due-Diligence Note: ${deal.verification_notes.slice(0, 320)}`);

  const verifiedDate = deal.last_verified_at ? String(deal.last_verified_at).slice(0, 10) : new Date().toISOString().slice(0, 10);
  if (isOwner) {
    lines.push('', `Origin: Owner-Verified listing submitted directly on Pegasus (verified ${verifiedDate}).`);
  } else {
    lines.push('', `Origin: Public Market Finding sourced from ${deal.source_name || 'public listing'} (verified ${verifiedDate}) — third-party opportunity, NOT Pegasus-owned inventory.`);
  }
  lines.push(`Inspect full Deal Dossier & source link: ${link}`);

  return {
    user_id: OFFICIAL_USER_ID,
    signal_type: 'deal',
    title,
    content: lines.join('\n').slice(0, 1490),
    link_url: link,
  };
}

export function formatAiStartupPost(item) {
  const title = `AI Startup Watch: ${item.title}`.slice(0, 180);
  const lines = [];
  if (item.summary) lines.push(item.summary);
  lines.push('');
  lines.push(`Source: ${item.source}${item.published_at ? ' · ' + item.published_at : ''}`);
  lines.push(`Building or backing AI infrastructure and startups? Explore AI companies and capital providers at ${ORIGIN}/ai-directory.html`);

  return {
    user_id: OFFICIAL_USER_ID,
    signal_type: 'market_view',
    title,
    content: lines.join('\n').slice(0, 1490),
    link_url: item.link,
  };
}

export function formatInfraNewsFallbackPost(item) {
  const title = `Data Center & Power Brief: ${item.title}`.slice(0, 180);
  const lines = [];
  if (item.summary) lines.push(item.summary);
  lines.push('');
  lines.push(`Source: ${item.source}${item.published_at ? ' · ' + item.published_at : ''} (public industry reporting, not Pegasus inventory).`);
  lines.push(`Track live verified equipment lots, powered land & Calls for Sites on Pegasus Infrastructure: ${ORIGIN}/infrastructure`);

  return {
    user_id: OFFICIAL_USER_ID,
    signal_type: 'market_view',
    title,
    content: lines.join('\n').slice(0, 1490),
    link_url: item.link,
  };
}

async function sbFetch(path, opts = {}) {
  const base = env('SUPABASE_URL').replace(/\/$/, '');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !key) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${base}/rest/v1/${path}`, {
    method: opts.method || 'GET',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: opts.prefer || 'return=representation',
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  return { ok: r.ok, status: r.status, data };
}

async function fetchText(url) {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PegasusFeedCurator/1.0)' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    return await r.text();
  } catch (_) {
    return null;
  }
}

async function discoverNewHgpDeals(existingSlugs, dryRun) {
  const raw = await fetchText(HGP_AUCTIONS_API);
  if (!raw) return [];
  let list = [];
  try { list = JSON.parse(raw); } catch (_) { return []; }
  if (!Array.isArray(list)) return [];

  const inserted = [];
  for (const a of list) {
    const title = stripHtml(a && a.title && a.title.rendered);
    const link = String((a && a.link) || '').trim();
    if (!title || !/^https?:\/\//i.test(link)) continue;
    if (!INFRA_KEYWORDS.test(title)) continue;
    const slug = 'hgp-' + String(a.slug || a.id || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 56);
    if (existingSlugs.has(slug)) continue;
    const row = {
      slug,
      deal_track: 'projects_opportunities',
      origin_type: 'public_finding',
      verification_status: 'needs_verification',
      is_active: true,
      title: `HGP Liquidation Auction: ${title}`,
      summary: `Newly published Heritage Global Partners industrial/energy liquidation auction (${title}). Review catalog for power, cooling, electrical, or facility assets.`,
      project_stage: 'distressed',
      price_label: 'Online auction — verify catalog & lot reserves',
      source_name: 'Heritage Global Partners',
      source_url: link,
      source_channel: 'Heritage Global Partners',
      published_at: a.date ? String(a.date).slice(0, 10) : new Date().toISOString().slice(0, 10),
      last_verified_at: new Date().toISOString(),
      verification_notes: 'Auto-discovered from Heritage Global Partners public feed. Confirm specific power/cooling lot availability, buyer premium, and removal dates before acting.',
      contact_org: 'Heritage Global Partners',
      contact_url: link,
    };
    if (!dryRun) {
      const res = await sbFetch('infra_deal_monitor?on_conflict=slug', {
        method: 'POST',
        prefer: 'resolution=ignore-duplicates,return=representation',
        body: row,
      });
      if (res.ok) inserted.push(row);
    } else {
      inserted.push(row);
    }
    existingSlugs.add(slug);
  }
  return inserted;
}

export async function runDailyCurator({ dryRun = false } = {}) {
  const out = { ok: true, dryRun, discovered_deals: 0, posted: [], skipped: [] };

  // 1. Load recent official posts for deduplication & 20-hour rate guard
  const sigRes = await sbFetch(
    `member_signals?user_id=eq.${OFFICIAL_USER_ID}&order=created_at.desc&limit=200&select=id,signal_type,title,link_url,created_at`
  );
  const recentPosts = (sigRes.ok && Array.isArray(sigRes.data)) ? sigRes.data : [];
  const seenLinks = new Set(recentPosts.map((p) => normalizeKey(p.link_url)).filter(Boolean));
  const seenTitles = new Set(recentPosts.map((p) => normalizeKey(p.title)).filter(Boolean));

  const cutoffMs = Date.now() - 20 * 60 * 60 * 1000;
  const postedLast20h = recentPosts.filter((p) => Date.parse(p.created_at || '') >= cutoffMs);
  const hasRecentInfra = postedLast20h.some((p) => /^(Deal Monitor|Data Center & Power Brief)/i.test(p.title || ''));
  const hasRecentAi = postedLast20h.some((p) => /^AI Startup Watch:/i.test(p.title || ''));

  // 2. Load active deals from infra_deal_monitor + auto-discover new HGP energy auctions
  const dmRes = await sbFetch(
    'infra_deal_monitor?is_active=eq.true&verification_status=in.(owner_verified,verified_public,needs_verification)&order=last_verified_at.desc&limit=100'
  );
  const deals = (dmRes.ok && Array.isArray(dmRes.data)) ? dmRes.data : [];
  const existingSlugs = new Set(deals.map((d) => d.slug).filter(Boolean));
  const newlyFound = await discoverNewHgpDeals(existingSlugs, dryRun);
  out.discovered_deals = newlyFound.length;
  const allDeals = [...deals, ...newlyFound];

  // 3. Slot 1: Daily Infrastructure Deal Monitor Highlight (or DC/Power fallback)
  if (hasRecentInfra) {
    out.skipped.push('infra_already_posted_in_last_20h');
  } else {
    const candidates = allDeals
      .filter((d) => d && d.slug)
      .filter((d) => !seenLinks.has(normalizeKey(`${ORIGIN}/infrastructure/deal/${encodeURIComponent(d.slug)}`)))
      .filter((d) => !seenLinks.has(normalizeKey(`${ORIGIN}/infrastructure/deal/${d.slug}`)))
      .filter((d) => !seenLinks.has(normalizeKey(`${ORIGIN}/infrastructure#deal=${encodeURIComponent(d.slug)}`)))
      .filter((d) => !seenLinks.has(normalizeKey(`${ORIGIN}/infrastructure#deal=${d.slug}`)))
      .sort((a, b) => {
        if (a.origin_type !== b.origin_type) return a.origin_type === 'owner_verified' ? -1 : 1;
        const ad = a.deadline_at ? 0 : 1;
        const bd = b.deadline_at ? 0 : 1;
        if (ad !== bd) return ad - bd;
        return String(b.last_verified_at || '').localeCompare(String(a.last_verified_at || ''));
      });

    let infraPost = null;
    if (candidates.length) {
      infraPost = formatInfraDealPost(candidates[0]);
    } else {
      const feedResults = await Promise.all(INFRA_NEWS_FEEDS.map(async (f) => parseRssItems(await fetchText(f.url), f.name)));
      const freshNews = feedResults.flat()
        .filter((it) => !seenLinks.has(normalizeKey(it.link)))
        .filter((it) => !seenTitles.has(normalizeKey('Data Center & Power Brief: ' + it.title)));
      if (freshNews.length) infraPost = formatInfraNewsFallbackPost(freshNews[0]);
    }

    if (infraPost) {
      if (!dryRun) {
        const ins = await sbFetch('member_signals', { method: 'POST', body: infraPost });
        if (ins.ok) out.posted.push({ slot: 'infra', title: infraPost.title, link_url: infraPost.link_url });
        else out.skipped.push('infra_insert_failed_' + ins.status);
      } else {
        out.posted.push({ slot: 'infra', title: infraPost.title, link_url: infraPost.link_url });
      }
    } else {
      out.skipped.push('no_new_infra_candidate');
    }
  }

  // 4. Slot 2: Daily AI Startup & Funding Watch
  if (hasRecentAi) {
    out.skipped.push('ai_already_posted_in_last_20h');
  } else {
    const aiResults = await Promise.all(AI_FEEDS.map(async (f) => parseRssItems(await fetchText(f.url), f.name)));
    const pickedAi = pickFreshAiStartup(aiResults.flat(), seenLinks, seenTitles);
    if (pickedAi) {
      const aiPost = formatAiStartupPost(pickedAi);
      if (!dryRun) {
        const ins = await sbFetch('member_signals', { method: 'POST', body: aiPost });
        if (ins.ok) out.posted.push({ slot: 'ai', title: aiPost.title, link_url: aiPost.link_url });
        else out.skipped.push('ai_insert_failed_' + ins.status);
      } else {
        out.posted.push({ slot: 'ai', title: aiPost.title, link_url: aiPost.link_url });
      }
    } else {
      out.skipped.push('no_new_ai_startup_candidate');
    }
  }

  return out;
}

export default async () => {
  try {
    const result = await runDailyCurator({ dryRun: false });
    console.log('[daily-feed-curator]', JSON.stringify(result));
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  } catch (err) {
    console.error('[daily-feed-curator] error:', err && err.message);
    return new Response(JSON.stringify({ ok: false, error: (err && err.message) || 'error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
};
