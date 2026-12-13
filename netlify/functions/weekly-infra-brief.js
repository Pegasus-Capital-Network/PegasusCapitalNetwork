// ============================================================================
// PEGASUS INFRASTRUCTURE — Weekly Infrastructure Deal Brief (scheduled)
// netlify/functions/weekly-infra-brief.js
//
// Sends a crisp institutional weekly email brief to opted-in subscribers from
// public.infra_deal_inquiries (deal_slug = 'weekly-deal-alert'), matching each
// subscriber's preferred deal tracks against active public.infra_deal_monitor
// opportunities.
//
// Guarantees:
//   - Deduplicates subscribers by lowercase email (latest preference wins).
//   - Honors opt-outs (inquiry status='closed', pn_invite_consent opted_out,
//     and profiles.digest_opt_out = true).
//   - Strict provenance separation: Owner-Verified vs Public Market Findings
//     (third-party listings are NEVER represented as Pegasus-owned inventory).
//   - NEVER leaks private contact_email fields.
//   - Safe weekly idempotency via pn_settings ('weekly_infra_brief_state') +
//     Resend Idempotency-Key header so running twice in the same ISO week never
//     double-emails subscribers.
//   - Supports dryRun mode and single-recipient test mode.
//
// Schedule: netlify.toml [functions."weekly-infra-brief"] -> "0 16 * * 2"
//           (Tuesday 8:00 AM PT / 16:00 UTC)
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//      PEGASUS_RESEND_API_KEY || RESEND_API_KEY
// ============================================================================

import crypto from 'node:crypto';

const ORIGIN = 'https://pegasuscapitalnetwork.com';
const FROM = 'Pegasus Infrastructure Desk <digest@pegasuscapitalnetwork.com>';
const REPLY_TO = 'info@pegasuscapitalnetwork.com';
const ADDRESS = 'Pegasus Capital Network · 150 E Olive Ave, Unit 112, Burbank, CA 91502';
const SETTINGS_KEY = 'weekly_infra_brief_state';
const MAX_SUBSCRIBERS = 500;

export const VALID_TRACKS = [
  'equipment_for_sale',
  'equipment_wanted',
  'powered_land',
  'projects_opportunities',
];

const VALID_TRACK_SET = new Set(VALID_TRACKS);

export const TRACK_META = {
  equipment_for_sale: {
    label: 'Equipment for Sale',
    kicker: 'Transformers · Switchgear · Chillers · BESS · UPS',
  },
  equipment_wanted: {
    label: 'Equipment Wanted',
    kicker: 'Verified Buyer Mandates & Immediate Procurement Specs',
  },
  powered_land: {
    label: 'Powered Land',
    kicker: 'Data-Center Sites · MW Capacity · Utility & Substation Status',
  },
  projects_opportunities: {
    label: 'Projects & Opportunities',
    kicker: 'Calls for Sites · Facility Closures · Development & Capital JV',
  },
};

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

function trunc(s, n) {
  const clean = String(s || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= n) return clean;
  return clean.slice(0, n - 1).replace(/\s+\S*$/, '') + '…';
}

function cleanEmail(v) {
  const s = String(v || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : '';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ISO-8601 week key, e.g. "2026-W50" (UTC) for weekly idempotency.
export function getIsoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

// Parse preferred tracks from an infra_deal_inquiries row (deal_title / message).
// Returns an array of valid track slugs, or [] meaning "all tracks".
export function parseSubscriberTracks(row) {
  const raw = `${row && row.deal_title ? row.deal_title : ''} ${row && row.message ? row.message : ''}`.toLowerCase();
  if (!raw || raw.includes('all_tracks')) return [];
  const found = [];
  for (const t of VALID_TRACKS) {
    if (raw.includes(t)) found.push(t);
  }
  return found;
}

// Deduplicate subscriber rows by lowercase email (latest created_at wins),
// excluding opted-out addresses and closed records.
export function dedupeSubscribers(rows, optedOutEmails = new Set()) {
  const blocked = new Set(
    [...(optedOutEmails || [])].map((e) => cleanEmail(e)).filter(Boolean)
  );
  const sorted = [...(rows || [])].sort((a, b) =>
    String((b && b.created_at) || '').localeCompare(String((a && a.created_at) || ''))
  );
  const byEmail = new Map();
  for (const row of sorted) {
    const email = cleanEmail(row && row.requester_email);
    if (!email || byEmail.has(email)) continue;
    const status = String((row && row.status) || '').toLowerCase();
    const msg = String((row && row.message) || '').toLowerCase();
    const isOptOut = blocked.has(email) || status === 'closed' || /\bunsubscrib(e|ed)\b|\bopt[- ]?out\b/.test(msg);
    byEmail.set(email, {
      email,
      optedOut: isOptOut,
      name: String((row && row.requester_name) || '').trim() || email.split('@')[0],
      company: String((row && row.requester_company) || '').trim() || null,
      tracks: parseSubscriberTracks(row),
      subscribed_at: (row && row.created_at) || null,
    });
  }
  return [...byEmail.values()]
    .filter((s) => !s.optedOut)
    .map(({ optedOut, ...rest }) => rest)
    .slice(0, MAX_SUBSCRIBERS);
}

// Filter out subscribers already emailed for the given ISO week.
export function filterUnsentSubscribers(subscribers, state, weekKey) {
  const alreadySent = new Set(
    state && state.last_week === weekKey && Array.isArray(state.sent_emails)
      ? state.sent_emails.map((e) => cleanEmail(e)).filter(Boolean)
      : []
  );
  const pending = [];
  const skipped = [];
  for (const sub of subscribers || []) {
    const email = cleanEmail(sub && sub.email);
    if (!email) continue;
    if (alreadySent.has(email)) skipped.push(sub);
    else pending.push(sub);
  }
  return { pending, skipped };
}

// Strip private fields and normalize a deal record for email rendering.
export function sanitizeBriefDeal(row) {
  if (!row || typeof row !== 'object' || !row.slug || !row.title) return null;
  const origin_type = row.origin_type === 'owner_verified' ? 'owner_verified' : 'public_finding';
  const deal_track = VALID_TRACK_SET.has(row.deal_track) ? row.deal_track : 'projects_opportunities';
  return {
    slug: String(row.slug).trim(),
    deal_track,
    origin_type,
    verification_status: String(row.verification_status || 'needs_verification').trim(),
    title: String(row.title).trim(),
    summary: row.summary ? String(row.summary).trim() : null,
    location: row.location ? String(row.location).trim() : null,
    market: row.market ? String(row.market).trim() : null,
    model_specs: row.model_specs ? String(row.model_specs).trim() : null,
    quantity: row.quantity ? String(row.quantity).trim() : null,
    price_label: row.price_label ? String(row.price_label).trim() : null,
    power_capacity_label: row.power_capacity_label ? String(row.power_capacity_label).trim() : null,
    acreage: row.acreage != null && Number.isFinite(Number(row.acreage)) ? Number(row.acreage) : null,
    delivery_timeline: row.delivery_timeline ? String(row.delivery_timeline).trim() : null,
    deadline_at: row.deadline_at ? String(row.deadline_at).trim() : null,
    source_name: String(row.source_name || (origin_type === 'owner_verified' ? 'Owner / Principal on Pegasus' : 'Public Market Source')).trim(),
    last_verified_at: row.last_verified_at ? String(row.last_verified_at).slice(0, 10) : null,
    deal_url: `${ORIGIN}/infrastructure/deal/${encodeURIComponent(String(row.slug).trim())}`,
  };
}

// Filter active deals for a subscriber's track preference (empty array = all tracks).
export function filterDealsForSubscriber(deals, tracks = []) {
  const clean = (deals || []).map(sanitizeBriefDeal).filter(Boolean);
  const want = new Set((tracks || []).filter((t) => VALID_TRACK_SET.has(t)));
  const matched = want.size ? clean.filter((d) => want.has(d.deal_track)) : clean;
  // Fall back to all active deals if subscriber's specific track currently has zero active items
  const list = matched.length ? matched : clean;
  return list.sort((a, b) => {
    if (a.origin_type !== b.origin_type) return a.origin_type === 'owner_verified' ? -1 : 1;
    const ad = a.deadline_at ? 0 : 1;
    const bd = b.deadline_at ? 0 : 1;
    if (ad !== bd) return ad - bd;
    return String(b.last_verified_at || '').localeCompare(String(a.last_verified_at || ''));
  });
}

// Group deals by deal_track (ordered by VALID_TRACKS), keeping Owner-Verified
// clearly separated from Public Market Findings within each group.
export function groupDealsByTrack(deals) {
  const groups = [];
  for (const track of VALID_TRACKS) {
    const items = (deals || []).filter((d) => d.deal_track === track);
    if (!items.length) continue;
    groups.push({
      track,
      label: TRACK_META[track].label,
      kicker: TRACK_META[track].kicker,
      ownerVerified: items.filter((d) => d.origin_type === 'owner_verified'),
      publicFindings: items.filter((d) => d.origin_type !== 'owner_verified'),
      all: items,
    });
  }
  return groups;
}

export function buildBriefSubject(deals, weekKey) {
  const list = deals || [];
  const urgent = list.filter((d) => d.deadline_at).length;
  const ownerCount = list.filter((d) => d.origin_type === 'owner_verified').length;
  const parts = [`Pegasus Infrastructure Deal Brief (${weekKey})`];
  if (list.length) {
    const bits = [`${list.length} active`];
    if (ownerCount) bits.push(`${ownerCount} owner-verified`);
    if (urgent) bits.push(`${urgent} deadline${urgent === 1 ? '' : 's'}`);
    parts.push(bits.join(' · '));
  }
  return parts.join(' — ');
}

function renderDealCardHtml(deal) {
  const isOwner = deal.origin_type === 'owner_verified';
  const badgeBg = isOwner ? '#e7f6ee' : '#fef5e7';
  const badgeColor = isOwner ? '#0a7a4f' : '#9a5b08';
  const badgeBorder = isOwner ? '#b5e3cc' : '#f4d39c';
  const badgeText = isOwner
    ? 'OWNER-VERIFIED · DIRECT ON PEGASUS'
    : `PUBLIC FINDING — 3RD-PARTY SOURCE (${deal.source_name})`;

  const specs = [
    deal.location ? `Location: ${deal.location}` : '',
    deal.power_capacity_label ? `Power: ${deal.power_capacity_label}` : '',
    deal.acreage ? `Land: ${deal.acreage.toLocaleString('en-US')} acres` : '',
    deal.quantity ? `Qty: ${deal.quantity}` : '',
    deal.price_label ? `Terms: ${deal.price_label}` : '',
    deal.delivery_timeline ? `Timeline: ${deal.delivery_timeline}` : '',
  ].filter(Boolean);

  const deadlineHtml = deal.deadline_at
    ? `<div style="margin:8px 0 0;display:inline-block;padding:4px 9px;background:#fff1f0;border:1px solid #f5b7b1;border-radius:6px;font-size:12px;font-weight:700;color:#b42318;">DEADLINE: ${escHtml(deal.deadline_at)}</div>`
    : '';

  return (
    `<div style="padding:14px 16px;margin:0 0 12px;border:1px solid #e4e7eb;border-left:4px solid ${isOwner ? '#0a7a4f' : '#d99018'};border-radius:10px;background:#ffffff;">` +
      `<div style="margin:0 0 6px;">` +
        `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:.05em;background:${badgeBg};color:${badgeColor};border:1px solid ${badgeBorder};">${escHtml(badgeText)}</span>` +
      `</div>` +
      `<div style="font-size:15px;font-weight:700;line-height:1.35;margin:0 0 4px;">` +
        `<a href="${escHtml(deal.deal_url)}" style="color:#16202e;text-decoration:none;">${escHtml(deal.title)}</a>` +
      `</div>` +
      (specs.length ? `<div style="font-size:12.5px;color:#46525f;line-height:1.5;margin:4px 0 0;">${escHtml(specs.join(' · '))}</div>` : '') +
      (deal.summary ? `<div style="font-size:13px;color:#3f4a5a;line-height:1.55;margin:6px 0 0;">${escHtml(trunc(deal.summary, 220))}</div>` : '') +
      deadlineHtml +
      `<div style="margin:10px 0 0;font-size:12.5px;">` +
        `<a href="${escHtml(deal.deal_url)}" style="color:#1b3a5b;font-weight:700;text-decoration:none;">Inspect Deal Dossier →</a>` +
        (deal.last_verified_at ? `<span style="color:#8a97a8;margin-left:10px;font-size:11.5px;">Verified ${escHtml(deal.last_verified_at)}</span>` : '') +
      `</div>` +
    `</div>`
  );
}

export function buildBriefHtml(subscriber, deals, opts = {}) {
  const first = String((subscriber && subscriber.name) || 'there').trim().split(/\s+/)[0] || 'there';
  const email = cleanEmail(subscriber && subscriber.email) || '';
  const weekKey = opts.weekKey || getIsoWeekKey();
  const unsub = opts.unsubscribeUrl || `${ORIGIN}/unsubscribe?e=${encodeURIComponent(email)}&digest=1`;

  const ownerDeals = (deals || []).filter((d) => d.origin_type === 'owner_verified');
  const publicDeals = (deals || []).filter((d) => d.origin_type !== 'owner_verified');
  const urgentDeals = (deals || []).filter((d) => d.deadline_at);
  const groups = groupDealsByTrack(deals);

  const deadlineBox = urgentDeals.length
    ? `<div style="margin:18px 0 22px;padding:14px 16px;background:#fff8f6;border:1px solid #f5b7b1;border-radius:10px;">` +
        `<div style="font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#b42318;margin:0 0 8px;">Upcoming Deadlines &amp; Closing Windows</div>` +
        urgentDeals.slice(0, 5).map((d) =>
          `<div style="font-size:13px;line-height:1.5;margin:0 0 5px;color:#16202e;">` +
            `<b style="color:#b42318;">${escHtml(d.deadline_at)}</b> — ` +
            `<a href="${escHtml(d.deal_url)}" style="color:#1b3a5b;font-weight:600;text-decoration:none;">${escHtml(trunc(d.title, 95))}</a>` +
          `</div>`
        ).join('') +
      `</div>`
    : '';

  const ownerSection = ownerDeals.length
    ? `<div style="margin:24px 0 8px;padding:10px 14px;background:#edf8f2;border:1px solid #b5e3cc;border-radius:8px;">` +
        `<div style="font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#0a7a4f;">Owner-Verified Listings (${ownerDeals.length})</div>` +
        `<div style="font-size:12px;color:#2e5a44;margin-top:2px;">Submitted directly by asset owners or principals on Pegasus Capital Network.</div>` +
      `</div>` +
      ownerDeals.map(renderDealCardHtml).join('')
    : '';

  const publicSections = groups
    .filter((g) => g.publicFindings.length > 0)
    .map((g) =>
      `<div style="margin:24px 0 10px;border-bottom:1px solid #e4e7eb;padding-bottom:6px;">` +
        `<div style="font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#1b3a5b;">${escHtml(g.label)} · Public Market Findings (${g.publicFindings.length})</div>` +
        `<div style="font-size:12px;color:#697386;margin-top:2px;">${escHtml(g.kicker)}</div>` +
      `</div>` +
      g.publicFindings.map(renderDealCardHtml).join('')
    )
    .join('');

  return (
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>' +
    '<body style="margin:0;padding:0;background-color:#f4f6f8;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f6f8"><tr><td align="center" style="padding:24px 12px;">' +
    '<table role="presentation" width="620" cellpadding="0" cellspacing="0" border="0" style="max-width:620px;width:100%;background-color:#ffffff;border:1px solid #e4e7eb;border-radius:12px;">' +
    '<tr><td style="padding:28px 32px;font-family:Arial,Helvetica,sans-serif;color:#16202e;">' +
      `<p style="margin:0 0 4px;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#1b3a5b;">Pegasus Capital Network · Infrastructure Desk · ${escHtml(weekKey)}</p>` +
      `<h1 style="margin:0 0 10px;font-size:22px;line-height:1.25;color:#16202e;">Weekly Infrastructure Deal Brief</h1>` +
      `<p style="margin:0 0 14px;font-size:14.5px;line-height:1.6;color:#3f4a5a;">Hi ${escHtml(first)} — here is this week's curated digest of verified power equipment lots, powered-land sites, and active Calls for Sites. <b>Owner-Verified</b> listings are strictly separated from <b>Public Market Findings</b> (third-party opportunities, not Pegasus-owned inventory).</p>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;background:#f7f9fb;border:1px solid #e4e7eb;border-radius:10px;">` +
        `<tr>` +
          `<td style="padding:12px 14px;text-align:center;border-right:1px solid #e4e7eb;"><div style="font-size:18px;font-weight:700;color:#16202e;">${deals.length}</div><div style="font-size:11px;color:#697386;">Active Deals</div></td>` +
          `<td style="padding:12px 14px;text-align:center;border-right:1px solid #e4e7eb;"><div style="font-size:18px;font-weight:700;color:#0a7a4f;">${ownerDeals.length}</div><div style="font-size:11px;color:#697386;">Owner-Verified</div></td>` +
          `<td style="padding:12px 14px;text-align:center;border-right:1px solid #e4e7eb;"><div style="font-size:18px;font-weight:700;color:#9a5b08;">${publicDeals.length}</div><div style="font-size:11px;color:#697386;">Public Findings</div></td>` +
          `<td style="padding:12px 14px;text-align:center;"><div style="font-size:18px;font-weight:700;color:#b42318;">${urgentDeals.length}</div><div style="font-size:11px;color:#697386;">Deadlines</div></td>` +
        `</tr>` +
      `</table>` +
      deadlineBox +
      ownerSection +
      publicSections +
      `<div style="margin:26px 0 0;padding:18px 20px;background:#0b1626;border-radius:10px;color:#f4f8fc;">` +
        `<div style="font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#8cb8e8;margin:0 0 6px;">Founding Spotlight · Free During Launch</div>` +
        `<div style="font-size:15px;font-weight:700;margin:0 0 6px;color:#ffffff;">Feature your powered land, equipment lot, or capital desk — complimentary during launch</div>` +
        `<div style="font-size:13px;line-height:1.55;color:#c3d0df;margin:0 0 12px;">Apply for a complimentary 30-day Featured Spotlight on the Deal Monitor and Weekly Infrastructure Brief for Founding Members, active lenders, and verified operators. Zero cost, zero referral fees.</div>` +
        `<a href="${escHtml(ORIGIN + '/featured')}" style="display:inline-block;padding:10px 18px;background:#3a8fe8;color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;border-radius:8px;">Apply for Free Founding Spotlight →</a>` +
      `</div>` +
      `<div style="margin:20px 0 0;font-size:13px;line-height:1.7;">` +
        `<a href="${escHtml(ORIGIN + '/infrastructure')}" style="color:#1b3a5b;font-weight:700;text-decoration:none;">Open Live Deal Monitor</a> &nbsp;·&nbsp; ` +
        `<a href="${escHtml(ORIGIN + '/infrastructure-submit.html')}" style="color:#1b3a5b;font-weight:700;text-decoration:none;">Post an Asset, Site or Mandate</a>` +
      `</div>` +
      `<hr style="border:none;border-top:1px solid #e4e7eb;margin:22px 0 14px;">` +
      `<p style="margin:0 0 8px;font-size:11px;line-height:1.55;color:#697386;"><b>Provenance &amp; compliance:</b> Public Market Findings are third-party public opportunities and are never represented as Pegasus-owned inventory. Pegasus Capital Network is an information and connection platform — not a broker-dealer, real-estate broker, auctioneer, or lender. Verify all specs, reserves, and utility letters directly with the source.</p>` +
      `<p style="margin:0;font-size:11px;line-height:1.55;color:#8a97a8;">${escHtml(ADDRESS)}<br>You subscribed to the Weekly Infrastructure Deal Brief on Pegasus Capital Network. <a href="${escHtml(unsub)}" style="color:#5b6573;">Unsubscribe or manage alerts</a></p>` +
    '</td></tr></table></td></tr></table></body></html>'
  );
}

export function buildBriefText(subscriber, deals, opts = {}) {
  const first = String((subscriber && subscriber.name) || 'there').trim().split(/\s+/)[0] || 'there';
  const email = cleanEmail(subscriber && subscriber.email) || '';
  const weekKey = opts.weekKey || getIsoWeekKey();
  const unsub = opts.unsubscribeUrl || `${ORIGIN}/unsubscribe?e=${encodeURIComponent(email)}&digest=1`;

  const ownerDeals = (deals || []).filter((d) => d.origin_type === 'owner_verified');
  const urgentDeals = (deals || []).filter((d) => d.deadline_at);
  const groups = groupDealsByTrack(deals);

  const lines = [
    `PEGASUS CAPITAL NETWORK — WEEKLY INFRASTRUCTURE DEAL BRIEF (${weekKey})`,
    '',
    `Hi ${first},`,
    '',
    `Active deals in your brief: ${(deals || []).length} (${ownerDeals.length} Owner-Verified · ${(deals || []).length - ownerDeals.length} Public Market Findings).`,
    'Note: Public Market Findings are third-party listings and are NOT Pegasus-owned inventory.',
    '',
  ];

  if (urgentDeals.length) {
    lines.push('UPCOMING DEADLINES');
    for (const d of urgentDeals.slice(0, 5)) {
      lines.push(`- [${d.deadline_at}] ${d.title} -> ${d.deal_url}`);
    }
    lines.push('');
  }

  if (ownerDeals.length) {
    lines.push('OWNER-VERIFIED LISTINGS (DIRECT ON PEGASUS)');
    for (const d of ownerDeals) {
      const meta = [d.location, d.power_capacity_label, d.price_label].filter(Boolean).join(' | ');
      lines.push(`- ${d.title}`);
      if (meta) lines.push(`  ${meta}`);
      lines.push(`  Inspect dossier: ${d.deal_url}`);
    }
    lines.push('');
  }

  for (const g of groups) {
    if (!g.publicFindings.length) continue;
    lines.push(`${g.label.toUpperCase()} — PUBLIC MARKET FINDINGS (THIRD-PARTY SOURCES)`);
    for (const d of g.publicFindings) {
      const meta = [d.location, d.power_capacity_label, d.price_label, d.deadline_at ? `Deadline: ${d.deadline_at}` : ''].filter(Boolean).join(' | ');
      lines.push(`- ${d.title} [Source: ${d.source_name}]`);
      if (meta) lines.push(`  ${meta}`);
      lines.push(`  Inspect dossier: ${d.deal_url}`);
    }
    lines.push('');
  }

  lines.push(
    'FOUNDING SPOTLIGHT (FREE DURING LAUNCH)',
    `Apply for complimentary featured visibility for your lot, site, or capital desk: ${ORIGIN}/featured`,
    '',
    `Live Deal Monitor: ${ORIGIN}/infrastructure`,
    `Post an Asset, Site or Mandate: ${ORIGIN}/infrastructure-submit.html`,
    '',
    '— Pegasus Capital Network',
    ADDRESS,
    `Unsubscribe / manage alerts: ${unsub}`
  );
  return lines.join('\n');
}

async function sbFetch(path, opts = {}) {
  const base = env('SUPABASE_URL').replace(/\/$/, '');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !key) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${base}/rest/v1/${path}`, {
    method: opts.method || 'GET',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const txt = await res.text().catch(() => '');
  let data = null;
  try { data = txt ? JSON.parse(txt) : null; } catch (_) { data = txt; }
  return { ok: res.ok, status: res.status, data };
}

async function loadBriefState() {
  try {
    const r = await sbFetch(`pn_settings?select=value&key=eq.${SETTINGS_KEY}&limit=1`);
    if (r.ok && Array.isArray(r.data) && r.data[0] && r.data[0].value) {
      return r.data[0].value;
    }
  } catch (_) {}
  return { last_week: null, sent_emails: [] };
}

async function saveBriefState(state) {
  try {
    const payload = {
      key: SETTINGS_KEY,
      value: state,
      updated_at: new Date().toISOString(),
    };
    const r = await sbFetch('pn_settings?on_conflict=key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: payload,
    });
    return r.ok;
  } catch (_) {
    return false;
  }
}

async function sendViaResend({ to, subject, html, text, unsub, idempotencyKey }) {
  const apiKey = env('PEGASUS_RESEND_API_KEY') || env('RESEND_API_KEY');
  if (!apiKey) throw new Error('Missing PEGASUS_RESEND_API_KEY / RESEND_API_KEY');
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      from: FROM,
      to: [to],
      reply_to: REPLY_TO,
      subject,
      html,
      text,
      headers: {
        'List-Unsubscribe': `<${unsub}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`resend ${res.status} ${t.slice(0, 160)}`);
  }
  return res.json().catch(() => ({ ok: true }));
}

export async function runWeeklyInfraBrief({ dryRun = false, testEmail = null, now = new Date() } = {}) {
  const weekKey = getIsoWeekKey(now);
  const out = {
    ok: true,
    week: weekKey,
    dryRun: !!dryRun,
    deals_active: 0,
    subscribers_total: 0,
    skipped_already_sent: 0,
    sent: 0,
    failed: 0,
    errors: [],
    previews: [],
  };

  const [dealsRes, subsRes, inviteOptRes, digestOptRes, state] = await Promise.all([
    sbFetch(
      'infra_deal_monitor?is_active=eq.true&verification_status=in.(owner_verified,verified_public,needs_verification)&order=last_verified_at.desc&limit=100'
    ),
    sbFetch(
      'infra_deal_inquiries?deal_slug=eq.weekly-deal-alert&select=id,deal_title,requester_name,requester_email,requester_company,message,status,created_at&order=created_at.desc&limit=2000'
    ),
    sbFetch('pn_invite_consent?select=email&status=eq.opted_out&limit=5000').catch(() => ({ ok: false, data: [] })),
    sbFetch('profiles?select=email&digest_opt_out=eq.true&email=not.is.null&limit=5000').catch(() => ({ ok: false, data: [] })),
    loadBriefState(),
  ]);

  const activeDeals = (dealsRes.ok && Array.isArray(dealsRes.data))
    ? dealsRes.data.map(sanitizeBriefDeal).filter(Boolean)
    : [];
  out.deals_active = activeDeals.length;

  if (!activeDeals.length) {
    out.skipped = true;
    out.reason = 'no_active_deals';
    return out;
  }

  const optedOut = new Set([
    ...((inviteOptRes.ok && Array.isArray(inviteOptRes.data)) ? inviteOptRes.data.map((r) => r.email) : []),
    ...((digestOptRes.ok && Array.isArray(digestOptRes.data)) ? digestOptRes.data.map((r) => r.email) : []),
  ]);

  const cleanTest = testEmail ? cleanEmail(testEmail) : '';
  const allSubscribers = cleanTest
    ? [{ email: cleanTest, name: 'there', company: null, tracks: [] }]
    : dedupeSubscribers((subsRes.ok && Array.isArray(subsRes.data)) ? subsRes.data : [], optedOut);

  out.subscribers_total = allSubscribers.length;
  if (!allSubscribers.length) {
    out.skipped = true;
    out.reason = 'no_subscribers';
    return out;
  }

  const { pending, skipped } = cleanTest
    ? { pending: allSubscribers, skipped: [] }
    : filterUnsentSubscribers(allSubscribers, state, weekKey);
  out.skipped_already_sent = skipped.length;

  if (!pending.length) {
    out.skipped = true;
    out.reason = 'already_sent_this_week';
    return out;
  }

  const sentThisWeek = new Set(
    state && state.last_week === weekKey && Array.isArray(state.sent_emails)
      ? state.sent_emails.map((e) => cleanEmail(e)).filter(Boolean)
      : []
  );

  for (const sub of pending) {
    const matchedDeals = filterDealsForSubscriber(activeDeals, sub.tracks);
    if (!matchedDeals.length) continue;
    const unsub = `${ORIGIN}/unsubscribe?e=${encodeURIComponent(sub.email)}&digest=1`;
    const subject = buildBriefSubject(matchedDeals, weekKey);
    const html = buildBriefHtml(sub, matchedDeals, { weekKey, unsubscribeUrl: unsub });
    const text = buildBriefText(sub, matchedDeals, { weekKey, unsubscribeUrl: unsub });

    if (dryRun) {
      out.sent++;
      if (out.previews.length < 3) {
        out.previews.push({
          email_masked: sub.email.replace(/(^.).*(@.*$)/, '$1***$2'),
          tracks: sub.tracks.length ? sub.tracks : ['all_tracks'],
          deals_count: matchedDeals.length,
          subject,
        });
      }
      continue;
    }

    const emailHash = crypto.createHash('sha256').update(sub.email).digest('hex').slice(0, 16);
    const idempotencyKey = `weekly-infra-brief-${weekKey}-${emailHash}`;
    try {
      await sendViaResend({ to: sub.email, subject, html, text, unsub, idempotencyKey });
      out.sent++;
      if (!cleanTest) sentThisWeek.add(sub.email);
    } catch (err) {
      out.failed++;
      out.errors.push(
        sub.email.replace(/(^.).*(@.*$)/, '$1***$2') + ': ' + ((err && err.message) || String(err))
      );
    }
    await sleep(120);
  }

  if (!dryRun && !cleanTest && sentThisWeek.size > 0) {
    await saveBriefState({
      last_week: weekKey,
      sent_emails: [...sentThisWeek],
      last_run_at: now.toISOString(),
    });
  }

  return out;
}

export default async (request) => {
  try {
    let dryRun = false;
    let testEmail = null;
    if (request && typeof request.json === 'function' && request.method === 'POST') {
      try {
        const body = await request.json();
        if (body && typeof body === 'object') {
          dryRun = body.dryRun === true || body.dry_run === true;
          if (typeof body.test === 'string') testEmail = body.test;
        }
      } catch (_) {}
    }
    if (request && request.url) {
      try {
        const u = new URL(request.url);
        if (u.searchParams.get('dry_run') === '1') dryRun = true;
      } catch (_) {}
    }
    const result = await runWeeklyInfraBrief({ dryRun, testEmail });
    console.log('[weekly-infra-brief]', JSON.stringify(result));
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    console.error('[weekly-infra-brief] error:', err && err.message);
    return new Response(
      JSON.stringify({ ok: false, error: (err && err.message) || 'error' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      }
    );
  }
};
