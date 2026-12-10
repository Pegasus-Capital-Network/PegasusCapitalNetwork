// ============================================================================
// PEGASUS INFRASTRUCTURE — DEAL MONITOR API
// netlify/functions/infrastructure-monitor.js
//
// Endpoints (GET / POST /api/infrastructure-monitor):
//   - GET ?track=all|equipment_for_sale|equipment_wanted|powered_land|projects_opportunities
//         &origin=all|owner_verified|public_finding
//         &status=all|owner_verified|verified_public|needs_verification
//         &q=...
//       Returns structured active deals combining:
//         (a) public_finding & owner_verified rows from public.infra_deal_monitor
//         (b) owner-verified published listings from public.infra_listings
//       Strict origin separation & attribution on every record.
//       NEVER leaks private contact_email or internal user IDs.
//   - POST { action: "inquire", ... }
//       Records an inquiry / verification request / match submission on any card
//       and sends Resend notifications (with Reply-To set to requester).
//   - POST { action: "submit_owner_deal", ... }
//       Accepts a structured owner/buyer submission across any of the 4 tracks,
//       stores it in pending review (is_active = false, nothing auto-publishes),
//       and notifies admin via Resend for verification.
// ============================================================================

const ORIGIN = 'https://pegasuscapitalnetwork.com';
const FROM = 'Pegasus Capital Network <invites@pegasuscapitalnetwork.com>';
const ADMIN_EMAIL = 'westccmortgage@gmail.com';

export const VALID_TRACKS = new Set([
  'equipment_for_sale',
  'equipment_wanted',
  'powered_land',
  'projects_opportunities',
]);

export const VALID_ORIGINS = new Set(['owner_verified', 'public_finding']);

export const VALID_VERIFICATION_STATUSES = new Set([
  'owner_verified',
  'verified_public',
  'needs_verification',
  'stale',
  'closed',
]);

export const VALID_CONDITIONS = new Set([
  'new',
  'new_uninstalled',
  'refurbished',
  'surplus',
  'used',
]);

export const VALID_POWER_STATUSES = new Set([
  'energized',
  'reserved',
  'contracted',
  'study_complete',
  'headroom_unconfirmed',
  'requested',
]);

export const VALID_PROJECT_STAGES = new Set([
  'operating',
  'development',
  'lease',
  'cancelled',
  'distressed',
  'call_for_sites',
  'capital_jv',
]);

export const MONITORED_SOURCES = [
  { name: 'PEARL', role: 'Reconditioned & surplus electrical apparatus league', url: 'https://pearl1.org/' },
  { name: 'UNEDA', role: 'Used network & data-center equipment dealers', url: 'https://www.uneda.com/' },
  { name: 'ITAD Association', role: 'Enterprise IT & data-center decommissioning', url: 'https://www.itad.org/' },
  { name: 'Investment Recovery Association', role: 'Utility surplus, decommissioning & auction channels', url: 'https://invrecovery.org/servicedirectory/' },
  { name: 'Heritage Global Partners', role: 'Industrial, energy & facility closure auctions', url: 'https://www.hgpauction.com/' },
  { name: 'SecondBloom Auctions', role: 'Commercial thermal, chiller & facility equipment auctions', url: 'https://www.secondbloomauctions.com/' },
  { name: 'Utility Surplus Exchange', role: 'Substation transformers, switchgear & utility gear', url: 'https://utilitysurplusexchange.com/buyers-list/' },
  { name: 'Proven Performer', role: 'Industrial & power equipment remarketing channel', url: 'https://www.provenperformer.com/' },
  { name: 'Volterra Advisors', role: 'Public Calls for Sites & hyperscale power mandates', url: 'https://www.volterraadvisors.com/' },
];

function env(name) {
  return (globalThis.Netlify && globalThis.Netlify.env && globalThis.Netlify.env.get(name)) || process.env[name] || '';
}

export function escHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function cleanStr(v, max = 300) {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanUrl(v) {
  const s = cleanStr(v, 500);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(s)) return 'https://' + s;
  return null;
}

function cleanEmail(v) {
  const s = cleanStr(v, 160).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : '';
}

function cleanNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function slugify(title) {
  const base = cleanStr(title, 90)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const rnd = Math.random().toString(36).slice(2, 6);
  return (base || 'infra-deal') + '-' + rnd;
}

function formatMoney(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (num >= 1e9) return '$' + (Math.round(num / 1e8) / 10) + 'B';
  if (num >= 1e6) return '$' + (Math.round(num / 1e5) / 10) + 'M';
  if (num >= 1e3) return '$' + Math.round(num / 1e3) + 'K';
  return '$' + Math.round(num);
}

export function buildOwnershipDisclaimer(originType, sourceName) {
  if (originType === 'owner_verified') {
    return 'Owner-verified listing submitted directly to Pegasus Capital Network.';
  }
  const src = cleanStr(sourceName, 120) || 'public market source';
  return `Public market finding sourced from ${src} — third-party listing, NOT Pegasus-owned inventory.`;
}

export function stripPrivateDealFields(row) {
  if (!row || typeof row !== 'object') return null;
  const origin_type = VALID_ORIGINS.has(row.origin_type) ? row.origin_type : 'public_finding';
  const source_name = cleanStr(row.source_name, 140) || (origin_type === 'owner_verified' ? 'Owner / Principal on Pegasus' : 'Public Market Source');
  return {
    id: row.id || null,
    slug: row.slug || null,
    legacy_listing_slug: row.legacy_listing_slug || null,
    deal_track: VALID_TRACKS.has(row.deal_track) ? row.deal_track : 'projects_opportunities',
    origin_type,
    verification_status: VALID_VERIFICATION_STATUSES.has(row.verification_status) ? row.verification_status : 'needs_verification',
    title: cleanStr(row.title, 220),
    summary: cleanStr(row.summary, 1400) || null,
    location: cleanStr(row.location, 160) || null,
    market: cleanStr(row.market, 120) || null,
    equipment_condition: VALID_CONDITIONS.has(row.equipment_condition) ? row.equipment_condition : null,
    model_specs: cleanStr(row.model_specs, 600) || null,
    quantity: cleanStr(row.quantity, 160) || null,
    price_label: cleanStr(row.price_label, 220) || null,
    warehouse_location: cleanStr(row.warehouse_location, 180) || null,
    delivery_timeline: cleanStr(row.delivery_timeline, 200) || null,
    acreage: row.acreage != null && Number.isFinite(Number(row.acreage)) ? Number(row.acreage) : null,
    zoning: cleanStr(row.zoning, 220) || null,
    power_capacity_label: cleanStr(row.power_capacity_label, 220) || null,
    mw_capacity: row.mw_capacity != null && Number.isFinite(Number(row.mw_capacity)) ? Number(row.mw_capacity) : null,
    power_status: VALID_POWER_STATUSES.has(row.power_status) ? row.power_status : null,
    utility_provider: cleanStr(row.utility_provider, 180) || null,
    gas_availability: cleanStr(row.gas_availability, 200) || null,
    fiber_availability: cleanStr(row.fiber_availability, 200) || null,
    water_availability: cleanStr(row.water_availability, 200) || null,
    project_stage: VALID_PROJECT_STAGES.has(row.project_stage) ? row.project_stage : null,
    capital_or_supplier_need: cleanStr(row.capital_or_supplier_need, 260) || null,
    deadline_at: cleanStr(row.deadline_at, 80) || null,
    source_name,
    source_url: cleanUrl(row.source_url),
    source_channel: cleanStr(row.source_channel, 100) || null,
    published_at: row.published_at ? String(row.published_at).slice(0, 10) : null,
    last_verified_at: row.last_verified_at ? String(row.last_verified_at).slice(0, 10) : null,
    verification_notes: cleanStr(row.verification_notes, 800) || null,
    contact_name: cleanStr(row.contact_name, 120) || null,
    contact_org: cleanStr(row.contact_org, 140) || null,
    contact_phone: cleanStr(row.contact_phone, 40) || null,
    contact_url: cleanUrl(row.contact_url),
    supporting_company_slug: cleanStr(row.supporting_company_slug, 120) || null,
    ownership_disclaimer: buildOwnershipDisclaimer(origin_type, source_name),
  };
}

export function mapLegacyListingToMonitorDeal(row) {
  if (!row || typeof row !== 'object') return null;
  const cat = String(row.category || '').toLowerCase();
  const meta = (row.metadata && typeof row.metadata === 'object') ? row.metadata : {};
  let deal_track = 'projects_opportunities';
  if (VALID_TRACKS.has(meta.deal_track)) {
    deal_track = meta.deal_track;
  } else if (cat === 'powered_land') {
    deal_track = 'powered_land';
  } else if (cat === 'equipment_tech') {
    deal_track = String(row.role || '').toLowerCase() === 'buyer' ? 'equipment_wanted' : 'equipment_for_sale';
  }

  let project_stage = null;
  if (deal_track === 'projects_opportunities') {
    if (cat === 'capital_jv') project_stage = 'capital_jv';
    else if (cat === 'buyers_sellers') project_stage = 'call_for_sites';
    else project_stage = 'development';
  }

  const priceVal = row.price_disclosed ? (formatMoney(row.asking_price) || formatMoney(row.budget)) : null;
  const powerLabel = row.mw_capacity
    ? `${row.mw_capacity} MW${row.it_load_mw ? ` (${row.it_load_mw} MW IT)` : ''}`
    : null;

  return stripPrivateDealFields({
    id: row.id,
    slug: row.slug,
    legacy_listing_slug: row.slug,
    deal_track,
    origin_type: 'owner_verified',
    verification_status: 'owner_verified',
    title: row.title,
    summary: row.summary,
    location: row.location,
    market: row.market,
    price_label: priceVal || (row.transaction_type ? `${row.transaction_type} · terms via Pegasus` : 'Terms via Pegasus inquiry'),
    delivery_timeline: row.expected_delivery || null,
    acreage: row.acreage,
    power_capacity_label: powerLabel,
    mw_capacity: row.mw_capacity,
    power_status: VALID_POWER_STATUSES.has(row.power_status) ? row.power_status : null,
    project_stage,
    capital_or_supplier_need: row.transaction_type || null,
    source_name: 'Owner / Principal on Pegasus',
    source_url: `${ORIGIN}/infrastructure/listing/${encodeURIComponent(row.slug || '')}`,
    source_channel: 'Owner Direct (Pegasus Verified)',
    published_at: row.created_at ? String(row.created_at).slice(0, 10) : null,
    last_verified_at: (row.updated_at || row.created_at) ? String(row.updated_at || row.created_at).slice(0, 10) : null,
    verification_notes: 'Submitted directly by an account holder and reviewed by Pegasus before publishing. Private contact details stay protected until parties connect.',
    contact_name: 'Verified Lister',
    contact_org: 'Pegasus Direct Inquiry',
    contact_url: `${ORIGIN}/infrastructure/listing/${encodeURIComponent(row.slug || '')}`,
  });
}

export function sanitizeInquiryInput(raw) {
  const b = raw && typeof raw === 'object' ? raw : {};
  if (cleanStr(b.website_hp, 40)) return { error: 'spam_detected' };

  const deal_title = cleanStr(b.deal_title, 220);
  const requester_name = cleanStr(b.requester_name, 100);
  const requester_email = cleanEmail(b.requester_email);
  const inquiry_type = ['inquire', 'request_verification', 'submit_match'].includes(b.inquiry_type)
    ? b.inquiry_type
    : 'inquire';

  if (!deal_title) return { error: 'Missing deal reference.' };
  if (requester_name.length < 2) return { error: 'Enter your name.' };
  if (!requester_email) return { error: 'Enter a valid email address.' };

  return {
    data: {
      deal_id: /^[0-9a-f-]{36}$/i.test(String(b.deal_id || '')) ? String(b.deal_id) : null,
      deal_slug: cleanStr(b.deal_slug, 120) || null,
      deal_title,
      origin_type: VALID_ORIGINS.has(b.origin_type) ? b.origin_type : null,
      inquiry_type,
      requester_name,
      requester_email,
      requester_company: cleanStr(b.requester_company, 120) || null,
      requester_phone: cleanStr(b.requester_phone, 40) || null,
      message: cleanStr(b.message, 2000) || null,
    },
  };
}

export function sanitizeOwnerDealInput(raw) {
  const b = raw && typeof raw === 'object' ? raw : {};
  if (cleanStr(b.website_hp, 40)) return { error: 'spam_detected' };

  const deal_track = VALID_TRACKS.has(b.deal_track) ? b.deal_track : '';
  const title = cleanStr(b.title, 200);
  const contact_name = cleanStr(b.contact_name, 100);
  const contact_email = cleanEmail(b.contact_email);

  if (!deal_track) return { error: 'Choose a valid deal track.' };
  if (title.length < 6) return { error: 'Enter a clear headline (at least 6 characters).' };
  if (contact_name.length < 2) return { error: 'Enter your contact name.' };
  if (!contact_email) return { error: 'Enter a valid contact email.' };

  const origin_type = b.origin_type === 'public_finding' ? 'public_finding' : 'owner_verified';
  const source_name = origin_type === 'public_finding'
    ? (cleanStr(b.source_name, 140) || 'Public Market Tip')
    : (cleanStr(b.contact_org, 140) || 'Owner / Principal Submission');

  return {
    data: {
      slug: slugify(title),
      deal_track,
      origin_type,
      verification_status: 'needs_verification',
      is_active: false, // Nothing publishes automatically — admin verifies first
      title,
      summary: cleanStr(b.summary, 1400) || null,
      location: cleanStr(b.location, 160) || null,
      market: cleanStr(b.market, 120) || null,
      equipment_condition: VALID_CONDITIONS.has(b.equipment_condition) ? b.equipment_condition : null,
      model_specs: cleanStr(b.model_specs, 600) || null,
      quantity: cleanStr(b.quantity, 160) || null,
      price_label: cleanStr(b.price_label, 220) || null,
      warehouse_location: cleanStr(b.warehouse_location, 180) || null,
      delivery_timeline: cleanStr(b.delivery_timeline, 200) || null,
      acreage: cleanNum(b.acreage),
      zoning: cleanStr(b.zoning, 220) || null,
      power_capacity_label: cleanStr(b.power_capacity_label, 220) || null,
      mw_capacity: cleanNum(b.mw_capacity),
      power_status: VALID_POWER_STATUSES.has(b.power_status) ? b.power_status : null,
      utility_provider: cleanStr(b.utility_provider, 180) || null,
      gas_availability: cleanStr(b.gas_availability, 200) || null,
      fiber_availability: cleanStr(b.fiber_availability, 200) || null,
      water_availability: cleanStr(b.water_availability, 200) || null,
      project_stage: VALID_PROJECT_STAGES.has(b.project_stage) ? b.project_stage : null,
      capital_or_supplier_need: cleanStr(b.capital_or_supplier_need, 260) || null,
      deadline_at: cleanStr(b.deadline_at, 80) || null,
      source_name,
      source_url: cleanUrl(b.source_url),
      source_channel: origin_type === 'public_finding'
        ? (cleanStr(b.source_channel, 100) || 'Community Tip')
        : 'Owner Direct Submission',
      published_at: new Date().toISOString().slice(0, 10),
      last_verified_at: new Date().toISOString(),
      verification_notes: 'Pending Pegasus verification before publication.',
      contact_name,
      contact_org: cleanStr(b.contact_org, 140) || null,
      contact_phone: cleanStr(b.contact_phone, 40) || null,
      contact_email,
      contact_url: cleanUrl(b.contact_url),
    },
  };
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function sbFetch(path, opts = {}) {
  const base = env('SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !key) return { ok: false, status: 500, data: null, error: 'missing_supabase_env' };
  try {
    const r = await fetch(`${base}/rest/v1/${path}`, {
      method: opts.method || 'GET',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: opts.prefer || 'return=representation',
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
    return { ok: r.ok, status: r.status, data };
  } catch (e) {
    return { ok: false, status: 502, data: null, error: e.message };
  }
}

async function sendResend({ to, subject, html, replyTo }) {
  const apiKey = env('RESEND_API_KEY');
  if (!apiKey) return { skipped: true };
  try {
    const payload = { from: FROM, to: Array.isArray(to) ? to : [to], subject, html };
    if (replyTo) payload.reply_to = replyTo;
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return { ok: r.ok, status: r.status };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function matchesQuery(deal, q) {
  if (!q) return true;
  const hay = [
    deal.title,
    deal.summary,
    deal.location,
    deal.market,
    deal.model_specs,
    deal.power_capacity_label,
    deal.utility_provider,
    deal.source_name,
    deal.source_channel,
    deal.zoning,
    deal.capital_or_supplier_need,
  ].filter(Boolean).join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).every((tok) => hay.includes(tok));
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  if (req.method === 'GET') {
    const url = new URL(req.url);
    const track = cleanStr(url.searchParams.get('track'), 40) || 'all';
    const origin = cleanStr(url.searchParams.get('origin'), 40) || 'all';
    const status = cleanStr(url.searchParams.get('status'), 40) || 'all';
    const q = cleanStr(url.searchParams.get('q'), 120);
    const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '100', 10) || 100, 1), 200);

    const [dmRes, legacyRes] = await Promise.all([
      sbFetch('infra_deal_monitor?is_active=eq.true&verification_status=in.(owner_verified,verified_public,needs_verification)&order=last_verified_at.desc,published_at.desc&limit=200'),
      sbFetch('infra_listings?is_public=eq.true&verification_status=eq.published&order=updated_at.desc&limit=100'),
    ]);

    const schema_pending = !dmRes.ok && (dmRes.status === 404 || (dmRes.data && dmRes.data.code === 'PGRST205'));
    const monitorDeals = (dmRes.ok && Array.isArray(dmRes.data))
      ? dmRes.data.map(stripPrivateDealFields).filter(Boolean)
      : [];
    const seenSlugs = new Set(monitorDeals.map((d) => d.slug).filter(Boolean));
    const ownerLegacyDeals = (legacyRes.ok && Array.isArray(legacyRes.data))
      ? legacyRes.data
          .map(mapLegacyListingToMonitorDeal)
          .filter((d) => d && !seenSlugs.has(d.slug))
      : [];

    const allDeals = [...ownerLegacyDeals, ...monitorDeals];

    // Sort: owner_verified first when same freshness, urgent deadlines surfaced clearly, newest verified first
    allDeals.sort((a, b) => {
      if (a.origin_type !== b.origin_type) {
        return a.origin_type === 'owner_verified' ? -1 : 1;
      }
      const ad = a.deadline_at ? 0 : 1;
      const bd = b.deadline_at ? 0 : 1;
      if (ad !== bd) return ad - bd;
      return String(b.last_verified_at || '').localeCompare(String(a.last_verified_at || ''));
    });

    const counts = {
      total: allDeals.length,
      owner_verified: allDeals.filter((d) => d.origin_type === 'owner_verified').length,
      public_finding: allDeals.filter((d) => d.origin_type === 'public_finding').length,
      by_track: {
        equipment_for_sale: allDeals.filter((d) => d.deal_track === 'equipment_for_sale').length,
        equipment_wanted: allDeals.filter((d) => d.deal_track === 'equipment_wanted').length,
        powered_land: allDeals.filter((d) => d.deal_track === 'powered_land').length,
        projects_opportunities: allDeals.filter((d) => d.deal_track === 'projects_opportunities').length,
      },
    };

    const filtered = allDeals
      .filter((d) => track === 'all' || d.deal_track === track)
      .filter((d) => origin === 'all' || d.origin_type === origin)
      .filter((d) => status === 'all' || d.verification_status === status)
      .filter((d) => matchesQuery(d, q))
      .slice(0, limit);

    return json(200, {
      ok: true,
      schema_pending,
      as_of: new Date().toISOString().slice(0, 10),
      counts,
      sources_monitored: MONITORED_SOURCES,
      deals: filtered,
    });
  }

  if (req.method === 'POST') {
    let body = null;
    try { body = await req.json(); } catch (_) { return json(400, { ok: false, error: 'Invalid JSON payload.' }); }
    const action = cleanStr(body && body.action, 40);

    if (action === 'inquire') {
      const parsed = sanitizeInquiryInput(body);
      if (parsed.error === 'spam_detected') return json(200, { ok: true });
      if (parsed.error) return json(400, { ok: false, error: parsed.error });

      const inq = parsed.data;
      await sbFetch('infra_deal_inquiries', { method: 'POST', body: inq });

      const typeLabels = {
        inquire: 'Deal Inquiry',
        request_verification: 'Verification Request',
        submit_match: 'Matching Site / Lot Submission',
      };
      const label = typeLabels[inq.inquiry_type] || 'Deal Inquiry';

      await sendResend({
        to: ADMIN_EMAIL,
        replyTo: inq.requester_email,
        subject: `[Pegasus Infrastructure Deal Monitor] ${label}: ${inq.deal_title}`,
        html:
          `<h2 style="margin:0 0 12px;font-family:sans-serif">${escHtml(label)}</h2>` +
          `<p style="font-family:sans-serif;font-size:14px"><b>Deal:</b> ${escHtml(inq.deal_title)} (${escHtml(inq.origin_type || 'monitor')})</p>` +
          `<p style="font-family:sans-serif;font-size:14px"><b>From:</b> ${escHtml(inq.requester_name)}${inq.requester_company ? ' · ' + escHtml(inq.requester_company) : ''}<br>` +
          `<b>Email:</b> ${escHtml(inq.requester_email)}${inq.requester_phone ? ' · <b>Phone:</b> ' + escHtml(inq.requester_phone) : ''}</p>` +
          (inq.message ? `<div style="font-family:sans-serif;font-size:14px;padding:12px;background:#f5f7fa;border-radius:8px;white-space:pre-wrap">${escHtml(inq.message)}</div>` : '') +
          `<p style="font-family:sans-serif;font-size:12px;color:#666;margin-top:16px">View Deal Monitor: <a href="${ORIGIN}/infrastructure">${ORIGIN}/infrastructure</a></p>`,
      });

      await sendResend({
        to: inq.requester_email,
        subject: `Received: ${inq.deal_title} — Pegasus Infrastructure Deal Monitor`,
        html:
          `<p style="font-family:sans-serif;font-size:14px">Hi ${escHtml(inq.requester_name)},</p>` +
          `<p style="font-family:sans-serif;font-size:14px">We received your ${escHtml(label.toLowerCase())} regarding <b>${escHtml(inq.deal_title)}</b>. Our infrastructure desk will follow up directly with verification status or introduction details.</p>` +
          `<p style="font-family:sans-serif;font-size:12px;color:#666">Note: Public market findings on Pegasus Infrastructure are third-party public opportunities and are not Pegasus-owned inventory.</p>`,
      });

      return json(200, {
        ok: true,
        message: 'Inquiry received. Our infrastructure desk has been notified and will follow up shortly.',
      });
    }

    if (action === 'submit_owner_deal') {
      const parsed = sanitizeOwnerDealInput(body);
      if (parsed.error === 'spam_detected') return json(200, { ok: true });
      if (parsed.error) return json(400, { ok: false, error: parsed.error });

      const deal = parsed.data;
      const ins = await sbFetch('infra_deal_monitor', { method: 'POST', body: deal });

      await sendResend({
        to: ADMIN_EMAIL,
        replyTo: deal.contact_email,
        subject: `[Pegasus Infrastructure Submission] ${deal.deal_track}: ${deal.title}`,
        html:
          `<h2 style="margin:0 0 12px;font-family:sans-serif">New Infrastructure Deal Submission (Pending Verification)</h2>` +
          `<p style="font-family:sans-serif;font-size:14px"><b>Track:</b> ${escHtml(deal.deal_track)} · <b>Origin:</b> ${escHtml(deal.origin_type)}</p>` +
          `<p style="font-family:sans-serif;font-size:14px"><b>Title:</b> ${escHtml(deal.title)}<br>` +
          `<b>Location:</b> ${escHtml(deal.location || '—')} ${deal.market ? '(' + escHtml(deal.market) + ')' : ''}<br>` +
          `<b>Price / Budget:</b> ${escHtml(deal.price_label || '—')}<br>` +
          `<b>Specs / Power:</b> ${escHtml(deal.model_specs || deal.power_capacity_label || '—')}<br>` +
          `<b>Timeline / Deadline:</b> ${escHtml(deal.delivery_timeline || deal.deadline_at || '—')}</p>` +
          `<p style="font-family:sans-serif;font-size:14px"><b>Contact:</b> ${escHtml(deal.contact_name)} (${escHtml(deal.contact_org || '—')}) · ${escHtml(deal.contact_email)} · ${escHtml(deal.contact_phone || '—')}</p>` +
          (deal.source_url ? `<p style="font-family:sans-serif;font-size:13px"><b>Source / Evidence URL:</b> <a href="${escHtml(deal.source_url)}">${escHtml(deal.source_url)}</a></p>` : '') +
          (deal.summary ? `<div style="font-family:sans-serif;font-size:14px;padding:12px;background:#f5f7fa;border-radius:8px;white-space:pre-wrap">${escHtml(deal.summary)}</div>` : '') +
          `<p style="font-family:sans-serif;font-size:12px;color:#666;margin-top:16px">Stored as inactive pending verification (DB saved: ${ins.ok ? 'yes' : 'email-only fallback'}).</p>`,
      });

      return json(200, {
        ok: true,
        slug: deal.slug,
        message: 'Submitted for verification. Nothing publishes automatically — our desk reviews provenance and key specs before going live.',
      });
    }

    if (action === 'subscribe_alerts') {
      if (cleanStr(body.website_hp, 40)) return json(200, { ok: true });
      const email = cleanEmail(body.email);
      if (!email) return json(400, { ok: false, error: 'Enter a valid email address.' });
      const rawTracks = Array.isArray(body.tracks) ? body.tracks : [];
      const tracks = rawTracks.filter((t) => VALID_TRACKS.has(t));
      const trackList = tracks.length ? tracks.join(', ') : 'all_tracks';
      const name = cleanStr(body.name, 100) || email.split('@')[0];
      const company = cleanStr(body.company, 120) || null;

      await sbFetch('infra_deal_inquiries', {
        method: 'POST',
        body: {
          deal_slug: 'weekly-deal-alert',
          deal_title: `Weekly Infrastructure Deal Brief (${trackList})`,
          origin_type: 'public_finding',
          inquiry_type: 'inquire',
          requester_name: name,
          requester_email: email,
          requester_company: company,
          message: `Subscribed to Weekly Infrastructure Deal Brief. Tracks: ${trackList}`,
        },
      });

      await sendResend({
        to: ADMIN_EMAIL,
        replyTo: email,
        subject: `[Pegasus Infrastructure Alert Subscriber] ${email} (${trackList})`,
        html:
          `<h2 style="margin:0 0 10px;font-family:sans-serif">New Weekly Infrastructure Deal Brief Subscriber</h2>` +
          `<p style="font-family:sans-serif;font-size:14px"><b>Email:</b> ${escHtml(email)}${company ? ' · <b>Company:</b> ' + escHtml(company) : ''}<br>` +
          `<b>Selected tracks:</b> ${escHtml(trackList)}</p>`,
      });

      await sendResend({
        to: email,
        subject: 'Confirmed: Weekly Infrastructure Deal Brief — Pegasus Capital Network',
        html:
          `<p style="font-family:sans-serif;font-size:14px">You're subscribed to the <b>Pegasus Weekly Infrastructure Deal Brief</b>.</p>` +
          `<p style="font-family:sans-serif;font-size:14px">Every week we send verified equipment lots (transformers, switchgear, chillers, BESS/inverters), powered-land sites (MW & utility status), and active Calls for Sites — keeping owner-verified listings strictly separate from third-party public findings.</p>` +
          `<p style="font-family:sans-serif;font-size:13px"><a href="${ORIGIN}/infrastructure">Open the live Deal Monitor →</a></p>`,
      });

      return json(200, {
        ok: true,
        message: 'Subscribed! You will receive our Weekly Infrastructure Deal Brief.',
      });
    }

    if (action === 'partner_inquiry') {
      if (cleanStr(body.website_hp, 40)) return json(200, { ok: true });
      const requester_name = cleanStr(body.name, 100);
      const requester_email = cleanEmail(body.email);
      const organization = cleanStr(body.organization, 140);
      const event_name = cleanStr(body.event_name, 180);
      const event_dates = cleanStr(body.event_dates, 120);
      const message = cleanStr(body.message, 2000);
      if (requester_name.length < 2) return json(400, { ok: false, error: 'Enter your name.' });
      if (!requester_email) return json(400, { ok: false, error: 'Enter a valid email address.' });
      if (!organization && !event_name) return json(400, { ok: false, error: 'Enter your organization or conference name.' });

      const deal_title = `Media / Conference Partnership: ${event_name || organization}`;
      await sbFetch('infra_deal_inquiries', {
        method: 'POST',
        body: {
          deal_slug: 'media-partnership',
          deal_title,
          origin_type: 'owner_verified',
          inquiry_type: 'inquire',
          requester_name,
          requester_email,
          requester_company: organization || null,
          message: [event_name ? `Event: ${event_name}` : '', event_dates ? `Dates/Location: ${event_dates}` : '', message].filter(Boolean).join('\n'),
        },
      });

      await sendResend({
        to: ADMIN_EMAIL,
        replyTo: requester_email,
        subject: `[Pegasus Media Kit Inquiry] ${event_name || organization}`,
        html:
          `<h2 style="margin:0 0 10px;font-family:sans-serif">New Media / Conference Partnership Inquiry</h2>` +
          `<p style="font-family:sans-serif;font-size:14px"><b>Contact:</b> ${escHtml(requester_name)} (${escHtml(organization || '—')}) · ${escHtml(requester_email)}<br>` +
          `<b>Event / Campaign:</b> ${escHtml(event_name || '—')}<br>` +
          `<b>Dates / Location:</b> ${escHtml(event_dates || '—')}</p>` +
          (message ? `<div style="font-family:sans-serif;font-size:14px;padding:12px;background:#f5f7fa;border-radius:8px;white-space:pre-wrap">${escHtml(message)}</div>` : ''),
      });

      await sendResend({
        to: requester_email,
        subject: `Received: Partnership Inquiry — Pegasus Capital Network`,
        html:
          `<p style="font-family:sans-serif;font-size:14px">Hi ${escHtml(requester_name)},</p>` +
          `<p style="font-family:sans-serif;font-size:14px">Thank you for reaching out about a Media / Community Partnership with <b>Pegasus Capital Network</b>. Anatoliy Kanevsky's partnerships desk will reply directly within 1 business day.</p>` +
          `<p style="font-family:sans-serif;font-size:13px"><a href="${ORIGIN}/media-kit">View Pegasus Media Kit →</a></p>`,
      });

      return json(200, {
        ok: true,
        message: 'Partnership inquiry sent! Our partnerships desk will respond within 1 business day.',
      });
    }

    return json(400, { ok: false, error: 'Unsupported action.' });
  }

  return json(405, { ok: false, error: 'Method not allowed.' });
}
