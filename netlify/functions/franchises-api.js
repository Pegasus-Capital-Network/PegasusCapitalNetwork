// ============================================================================
// PEGASUS CAPITAL NETWORK — FRANCHISES & BUSINESSES FOR SALE API
// netlify/functions/franchises-api.js
//
// Endpoint: GET / POST /api/franchises-for-sale
//   - GET ?track=all|franchise_resale|operating_business|buyer_mandate
//         &state=CA|FL|TX|...
//         &origin=all|owner_or_broker_direct|public_finding
//         &sba=1
//         &cre=1
//         &max_price=500000
//         &q=...
//       Returns structured active listings from business_sale_listings_public,
//       live track & state counts, and SBA estimate metadata.
//       NEVER leaks private contact_email, contact_phone, or private_address_notes.
//   - POST { action: "submit_listing", ... }
//       Free & confidential listing submission for owners, business brokers,
//       franchise consultants, or buyers (pending review, is_active = false).
//       Zero brokerage or platform commission fees.
//   - POST { action: "inquire", ... }
//       Handles buyer NDA requests, SBA/acquisition financing pre-qualification,
//       co-brokerage inquiries, and free weekly buyer deal alerts.
// ============================================================================

const ORIGIN = 'https://pegasuscapitalnetwork.com';
const FROM = 'Pegasus Capital Network <invites@pegasuscapitalnetwork.com>';
const ADMIN_EMAIL = 'westccmortgage@gmail.com';

export const VALID_TRACKS = new Set([
  'franchise_resale',
  'operating_business',
  'buyer_mandate',
]);

export const VALID_ORIGINS = new Set([
  'owner_or_broker_direct',
  'public_finding',
]);

export const VALID_POSTER_ROLES = new Set([
  'owner',
  'business_broker',
  'franchise_consultant',
  'buyer',
  'public_source',
]);

export const VALID_RE_STATUSES = new Set([
  'leased',
  'included',
  'optional_purchase',
  'home_based',
  'none',
]);

export const VALID_INQUIRY_TYPES = new Set([
  'buyer_nda_request',
  'financing_prequal',
  'broker_cobroke',
  'alert_subscribe',
]);

const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 15;
const rateBuckets = new Map();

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

function cleanState(v) {
  const s = cleanStr(v, 4).toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? s : '';
}

function slugify(text) {
  const base = String(text || 'listing')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base || 'business'}-${suffix}`;
}

export function calculateSbaEstimate(askingPriceUsd, {
  downPct = 15,
  annualRatePct = 9.75,
  termYears = 10,
  cashFlowSdeUsd = null,
} = {}) {
  const price = Number(askingPriceUsd);
  if (!Number.isFinite(price) || price <= 0) return null;
  const dp = Math.min(50, Math.max(5, Number(downPct) || 15));
  const downPayment = Math.round(price * (dp / 100));
  const loanAmount = Math.max(0, Math.round(price - downPayment));
  const r = (Number(annualRatePct) || 9.75) / 100 / 12;
  const n = Math.max(12, Math.round((Number(termYears) || 10) * 12));
  const monthlyPayment = loanAmount > 0
    ? Math.round((loanAmount * (r * Math.pow(1 + r, n))) / (Math.pow(1 + r, n) - 1))
    : 0;
  const annualDebtService = monthlyPayment * 12;
  const cf = Number(cashFlowSdeUsd);
  const dscr = Number.isFinite(cf) && cf > 0 && annualDebtService > 0
    ? Number((cf / annualDebtService).toFixed(2))
    : null;
  return {
    asking_price_usd: price,
    down_payment_pct: dp,
    down_payment_usd: downPayment,
    loan_amount_usd: loanAmount,
    annual_rate_pct: Number(annualRatePct) || 9.75,
    term_years: Number(termYears) || 10,
    monthly_payment_usd: monthlyPayment,
    annual_debt_service_usd: annualDebtService,
    dscr,
  };
}

export function sanitizePublicListing(row) {
  if (!row || typeof row !== 'object') return null;
  const slug = cleanStr(row.slug, 120);
  const title = cleanStr(row.title, 200);
  if (!slug || !title) return null;
  const isConfidential = row.is_confidential !== false;
  const asking = cleanNum(row.asking_price_usd);
  const sde = cleanNum(row.cash_flow_sde_usd);
  const reStatus = VALID_RE_STATUSES.has(row.real_estate_status) ? row.real_estate_status : null;
  const termYears = reStatus === 'included' ? 25 : 10;
  return {
    id: row.id ? String(row.id) : null,
    slug,
    listing_track: VALID_TRACKS.has(row.listing_track) ? row.listing_track : 'franchise_resale',
    origin_type: VALID_ORIGINS.has(row.origin_type) ? row.origin_type : 'public_finding',
    verification_status: cleanStr(row.verification_status || 'verified_public', 40),
    is_confidential: isConfidential,
    title,
    summary: cleanStr(row.summary, 1600),
    brand_or_sector: cleanStr(row.brand_or_sector, 120),
    franchise_brand: isConfidential ? null : (cleanStr(row.franchise_brand, 120) || null),
    city: cleanStr(row.city, 80),
    state: cleanState(row.state),
    market: cleanStr(row.market, 120),
    asking_price_usd: asking,
    price_label: cleanStr(row.price_label, 80) || (asking ? `$${asking.toLocaleString('en-US')}` : 'Price on NDA'),
    gross_revenue_usd: cleanNum(row.gross_revenue_usd),
    revenue_label: cleanStr(row.revenue_label, 80) || (cleanNum(row.gross_revenue_usd) ? `$${cleanNum(row.gross_revenue_usd).toLocaleString('en-US')}` : 'NDA Required'),
    cash_flow_sde_usd: sde,
    cash_flow_label: cleanStr(row.cash_flow_label, 80) || (sde ? `$${sde.toLocaleString('en-US')}` : 'NDA Required'),
    ebitda_usd: cleanNum(row.ebitda_usd),
    inventory_included: Boolean(row.inventory_included),
    real_estate_status: reStatus,
    real_estate_value_usd: cleanNum(row.real_estate_value_usd),
    sba_prequalified: Boolean(row.sba_prequalified),
    seller_financing_available: Boolean(row.seller_financing_available),
    down_payment_pct: Number(row.down_payment_pct) || 15,
    years_established: row.years_established ? Number(row.years_established) : null,
    founded_year: row.founded_year ? Number(row.founded_year) : null,
    employees_count: cleanStr(row.employees_count, 40) || null,
    units_count: Number(row.units_count) || 1,
    poster_role: VALID_POSTER_ROLES.has(row.poster_role) ? row.poster_role : 'public_source',
    co_broker_open: Boolean(row.co_broker_open),
    source_name: cleanStr(row.source_name, 140),
    source_url: cleanUrl(row.source_url),
    source_channel: cleanStr(row.source_channel, 120),
    published_at: row.published_at ? String(row.published_at).slice(0, 10) : null,
    last_verified_at: row.last_verified_at || null,
    verification_notes: cleanStr(row.verification_notes, 800),
    contact_name: cleanStr(row.contact_name, 120) || null,
    contact_org: cleanStr(row.contact_org, 140) || null,
    contact_url: cleanUrl(row.contact_url),
    sba_estimate: calculateSbaEstimate(asking, {
      downPct: Number(row.down_payment_pct) || 15,
      termYears,
      cashFlowSdeUsd: sde,
    }),
  };
}

export function validateListingSubmission(body) {
  const b = body || {};
  const title = cleanStr(b.title, 200);
  const contactEmail = cleanEmail(b.contact_email);
  const contactName = cleanStr(b.contact_name, 120);
  const listingTrack = VALID_TRACKS.has(b.listing_track) ? b.listing_track : 'franchise_resale';
  const posterRole = VALID_POSTER_ROLES.has(b.poster_role) ? b.poster_role : 'owner';
  const state = cleanState(b.state);
  if (title.length < 6) return { ok: false, error: 'Please provide a clear listing headline (at least 6 characters).' };
  if (!contactName) return { ok: false, error: 'Please enter your name.' };
  if (!contactEmail) return { ok: false, error: 'Please enter a valid contact email.' };
  if (!state && listingTrack !== 'buyer_mandate') return { ok: false, error: 'Please select a 2-letter U.S. state.' };
  const asking = cleanNum(b.asking_price_usd);
  const rev = cleanNum(b.gross_revenue_usd);
  const sde = cleanNum(b.cash_flow_sde_usd);
  const reStatus = VALID_RE_STATUSES.has(b.real_estate_status) ? b.real_estate_status : 'leased';
  const isConfidential = b.is_confidential !== false && b.is_confidential !== 'false';
  return {
    ok: true,
    record: {
      slug: slugify(`${title}-${state || 'us'}`),
      listing_track: listingTrack,
      origin_type: 'owner_or_broker_direct',
      verification_status: 'needs_verification',
      is_active: false, // Held for quick review before publishing
      is_confidential: isConfidential,
      title,
      summary: cleanStr(b.summary, 1600),
      brand_or_sector: cleanStr(b.brand_or_sector, 120) || 'Franchise / Operating Business',
      franchise_brand: cleanStr(b.franchise_brand, 120) || null,
      city: cleanStr(b.city, 80) || null,
      state: state || null,
      market: cleanStr(b.market, 120) || (state ? `${cleanStr(b.city, 60) ? cleanStr(b.city, 60) + ', ' : ''}${state}` : 'United States'),
      asking_price_usd: asking,
      price_label: cleanStr(b.price_label, 80) || (asking ? `$${asking.toLocaleString('en-US')}` : 'Confidential / On NDA'),
      gross_revenue_usd: rev,
      revenue_label: rev ? `$${rev.toLocaleString('en-US')}` : 'NDA Required',
      cash_flow_sde_usd: sde,
      cash_flow_label: sde ? `$${sde.toLocaleString('en-US')}` : 'NDA Required',
      real_estate_status: reStatus,
      sba_prequalified: Boolean(b.sba_prequalified),
      seller_financing_available: Boolean(b.seller_financing_available),
      down_payment_pct: cleanNum(b.down_payment_pct) || 15,
      founded_year: cleanNum(b.founded_year) ? Math.round(cleanNum(b.founded_year)) : null,
      employees_count: cleanStr(b.employees_count, 40) || null,
      units_count: cleanNum(b.units_count) ? Math.round(cleanNum(b.units_count)) : 1,
      poster_role: posterRole,
      co_broker_open: Boolean(b.co_broker_open),
      source_name: cleanStr(b.contact_org, 120) || `${contactName} (Direct Submission)`,
      source_url: cleanUrl(b.source_url),
      source_channel: posterRole === 'business_broker' ? 'Business Broker Direct' : posterRole === 'buyer' ? 'Buyer Mandate' : 'Owner Direct',
      published_at: new Date().toISOString().slice(0, 10),
      last_verified_at: new Date().toISOString(),
      verification_notes: 'Submitted via Pegasus Free & Confidential listing form. Pending review.',
      contact_name: contactName,
      contact_org: cleanStr(b.contact_org, 140) || null,
      contact_phone: cleanStr(b.contact_phone, 40) || null,
      contact_email: contactEmail,
      private_address_notes: cleanStr(b.private_address_notes, 500) || null,
    },
  };
}

export function validateInquiry(body) {
  const b = body || {};
  const inquiryType = VALID_INQUIRY_TYPES.has(b.inquiry_type) ? b.inquiry_type : 'buyer_nda_request';
  const email = cleanEmail(b.email);
  const fullName = cleanStr(b.full_name, 120) || (inquiryType === 'alert_subscribe' ? 'Deal Alert Subscriber' : '');
  const listingSlug = cleanStr(b.listing_slug, 120) || (inquiryType === 'alert_subscribe' ? 'weekly-franchise-alert' : '');
  if (!email) return { ok: false, error: 'Please enter a valid email address.' };
  if (!fullName) return { ok: false, error: 'Please enter your name.' };
  if (!listingSlug) return { ok: false, error: 'Missing listing reference.' };
  return {
    ok: true,
    record: {
      listing_slug: listingSlug,
      inquiry_type: inquiryType,
      full_name: fullName,
      email,
      phone: cleanStr(b.phone, 40) || null,
      company: cleanStr(b.company, 140) || null,
      target_states: cleanStr(b.target_states, 120) || null,
      liquid_capital_usd: cleanNum(b.liquid_capital_usd),
      estimated_loan_usd: cleanNum(b.estimated_loan_usd),
      financing_needed: b.financing_needed !== false && b.financing_needed !== 'false',
      notes: cleanStr(b.notes, 1500) || null,
      metadata: {
        listing_title: cleanStr(b.listing_title, 200) || null,
        listing_state: cleanState(b.listing_state) || null,
        asking_price_usd: cleanNum(b.asking_price_usd),
      },
    },
  };
}

function checkRate(ip) {
  const now = Date.now();
  const key = ip || 'unknown';
  const list = (rateBuckets.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX) {
    rateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  return true;
}

export function _resetRateLimiterForTest() {
  rateBuckets.clear();
}

function jsonResponse(status, data, cacheControl = 'no-store') {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
}

async function sbFetch(path, { method = 'GET', body = null, useService = false } = {}) {
  const url = env('SUPABASE_URL').replace(/\/$/, '');
  const key = useService ? env('SUPABASE_SERVICE_ROLE_KEY') : (env('SUPABASE_SERVICE_ROLE_KEY') || env('SUPABASE_PUBLISHABLE_KEY'));
  if (!url || !key) throw new Error('Supabase configuration missing');
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
  if (method === 'POST') headers.Prefer = 'return=representation';
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  if (!res.ok) {
    const msg = (json && json.message) || `Supabase HTTP ${res.status}`;
    throw new Error(msg);
  }
  return json;
}

async function sendResend({ to, replyTo, subject, html, text }) {
  const key = env('PEGASUS_RESEND_API_KEY') || env('RESEND_API_KEY');
  if (!key) return { skipped: true };
  const payload = { from: FROM, to: Array.isArray(to) ? to : [to], subject, html, text };
  if (replyTo) payload.reply_to = replyTo;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  return { ok: res.ok, status: res.status };
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  if (req.method === 'GET') {
    try {
      const u = new URL(req.url);
      const track = cleanStr(u.searchParams.get('track') || 'all', 40);
      const state = cleanState(u.searchParams.get('state') || '');
      const origin = cleanStr(u.searchParams.get('origin') || 'all', 40);
      const sbaOnly = u.searchParams.get('sba') === '1';
      const creOnly = u.searchParams.get('cre') === '1';
      const maxPrice = cleanNum(u.searchParams.get('max_price'));
      const q = cleanStr(u.searchParams.get('q') || '', 120).toLowerCase();

      const rows = await sbFetch(
        'business_sale_listings_public?select=*&order=published_at.desc.nullslast,created_at.desc&limit=200'
      );
      const all = (Array.isArray(rows) ? rows : []).map(sanitizePublicListing).filter(Boolean);

      const counts = {
        total: all.length,
        owner_or_broker_direct: all.filter((x) => x.origin_type === 'owner_or_broker_direct').length,
        public_finding: all.filter((x) => x.origin_type === 'public_finding').length,
        by_track: {
          franchise_resale: all.filter((x) => x.listing_track === 'franchise_resale').length,
          operating_business: all.filter((x) => x.listing_track === 'operating_business').length,
          buyer_mandate: all.filter((x) => x.listing_track === 'buyer_mandate').length,
        },
        by_state: all.reduce((acc, x) => {
          if (x.state) acc[x.state] = (acc[x.state] || 0) + 1;
          return acc;
        }, {}),
      };

      const filtered = all.filter((item) => {
        if (track !== 'all' && VALID_TRACKS.has(track) && item.listing_track !== track) return false;
        if (state && item.state !== state) return false;
        if (origin !== 'all' && VALID_ORIGINS.has(origin) && item.origin_type !== origin) return false;
        if (sbaOnly && !item.sba_prequalified) return false;
        if (creOnly && !['included', 'optional_purchase'].includes(item.real_estate_status || '')) return false;
        if (maxPrice && item.asking_price_usd && item.asking_price_usd > maxPrice) return false;
        if (q) {
          const hay = [
            item.title,
            item.summary,
            item.brand_or_sector,
            item.franchise_brand,
            item.city,
            item.state,
            item.market,
            item.source_name,
          ].filter(Boolean).join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      return jsonResponse(200, {
        ok: true,
        listings: filtered,
        counts,
        disclosure: 'Pegasus Capital Network charges zero brokerage or success fees. Public third-party listings are attributed to their original source; confidential details are shared only under NDA.',
      }, 'public, max-age=60');
    } catch (err) {
      return jsonResponse(500, { ok: false, error: 'Unable to load franchise & business listings right now.' });
    }
  }

  if (req.method !== 'POST') {
    return jsonResponse(405, { ok: false, error: 'Method not allowed' });
  }

  const ip = req.headers.get('x-nf-client-connection-ip') || req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || 'unknown';
  if (!checkRate(ip)) {
    return jsonResponse(429, { ok: false, error: 'Too many requests. Please try again in a few minutes.' });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(400, { ok: false, error: 'Invalid JSON body' });
  }

  // Honeypot trap
  if (cleanStr(body && (body.website_hp || body.bot_field || body.hp), 40)) {
    return jsonResponse(200, { ok: true, received: true });
  }

  const action = cleanStr(body && body.action, 40);

  if (action === 'submit_listing') {
    const v = validateListingSubmission(body);
    if (!v.ok) return jsonResponse(400, { ok: false, error: v.error });
    try {
      await sbFetch('business_sale_listings', { method: 'POST', body: v.record, useService: true });
      const r = v.record;
      const html = `
        <h2>New Free &amp; Confidential Business / Franchise Listing (Pending Review)</h2>
        <p><strong>Headline:</strong> ${escHtml(r.title)}</p>
        <p><strong>Track:</strong> ${escHtml(r.listing_track)} · <strong>Role:</strong> ${escHtml(r.poster_role)} · <strong>Co-Broker Open:</strong> ${r.co_broker_open ? 'Yes' : 'No'}</p>
        <p><strong>Location:</strong> ${escHtml(r.market || r.state || 'US')} · <strong>Asking:</strong> ${escHtml(r.price_label)} · <strong>Gross Revenue:</strong> ${escHtml(r.revenue_label)} · <strong>Cash Flow/SDE:</strong> ${escHtml(r.cash_flow_label)}</p>
        <p><strong>Confidential (Blind):</strong> ${r.is_confidential ? 'Yes (Brand &amp; address hidden publicly)' : 'No'} · <strong>SBA Pre-Qualified:</strong> ${r.sba_prequalified ? 'Yes' : 'Not stated'}</p>
        <p><strong>Contact:</strong> ${escHtml(r.contact_name)} (${escHtml(r.contact_org || 'Independent')}) — ${escHtml(r.contact_email)} ${r.contact_phone ? '· ' + escHtml(r.contact_phone) : ''}</p>
        <p><strong>Summary:</strong><br>${escHtml(r.summary)}</p>
        ${r.private_address_notes ? `<p><strong>Private / NDA Notes:</strong> ${escHtml(r.private_address_notes)}</p>` : ''}
      `;
      await sendResend({
        to: ADMIN_EMAIL,
        replyTo: r.contact_email,
        subject: `[Pegasus Franchises] New Free Listing (${r.state || 'US'}): ${r.title}`,
        html,
        text: `New listing submitted by ${r.contact_name} (${r.contact_email}): ${r.title} (${r.price_label})`,
      }).catch(() => {});

      await sendResend({
        to: r.contact_email,
        subject: `Received: Your Free & Confidential Listing on Pegasus Capital Network`,
        html: `<p>Hi ${escHtml(r.contact_name)},</p><p>We received your listing <strong>${escHtml(r.title)}</strong> on Pegasus Capital Network (${ORIGIN}/franchises-for-sale). Our desk reviews every direct submission before publishing to keep listings verified and confidential.</p><p>Reminder: Listing on Pegasus is 100% free with zero platform commissions.</p><p>— Pegasus Capital Network</p>`,
        text: `Hi ${r.contact_name}, we received your free confidential listing "${r.title}" on Pegasus Capital Network. It is queued for verification.`,
      }).catch(() => {});

      return jsonResponse(201, {
        ok: true,
        slug: r.slug,
        status: 'pending_review',
        message: 'Listing received for verification. Zero platform fees — we will notify you as soon as it goes live.',
      });
    } catch (err) {
      return jsonResponse(500, { ok: false, error: 'Could not save listing right now. Please try again.' });
    }
  }

  if (action === 'inquire') {
    const v = validateInquiry(body);
    if (!v.ok) return jsonResponse(400, { ok: false, error: v.error });
    try {
      await sbFetch('business_sale_inquiries', { method: 'POST', body: v.record, useService: true });
      const r = v.record;
      const typeLabel = {
        buyer_nda_request: 'Buyer NDA & Financials Request',
        financing_prequal: 'Acquisition / SBA Financing Pre-Qual',
        broker_cobroke: 'Broker Co-Brokerage Inquiry',
        alert_subscribe: 'Franchise & Business Deal Alert Signup',
      }[r.inquiry_type] || r.inquiry_type;

      await sendResend({
        to: ADMIN_EMAIL,
        replyTo: r.email,
        subject: `[Pegasus Franchises] ${typeLabel}: ${r.metadata.listing_title || r.listing_slug}`,
        html: `
          <h2>${escHtml(typeLabel)}</h2>
          <p><strong>Listing:</strong> ${escHtml(r.metadata.listing_title || r.listing_slug)} (${escHtml(r.metadata.listing_state || r.target_states || 'US')})</p>
          <p><strong>From:</strong> ${escHtml(r.full_name)} — ${escHtml(r.email)} ${r.phone ? '· ' + escHtml(r.phone) : ''} ${r.company ? '· ' + escHtml(r.company) : ''}</p>
          <p><strong>Financing Needed:</strong> ${r.financing_needed ? 'Yes' : 'No'} · <strong>Est. Loan:</strong> ${r.estimated_loan_usd ? '$' + r.estimated_loan_usd.toLocaleString('en-US') : 'N/A'} · <strong>Liquid Capital:</strong> ${r.liquid_capital_usd ? '$' + r.liquid_capital_usd.toLocaleString('en-US') : 'N/A'}</p>
          ${r.notes ? `<p><strong>Notes:</strong><br>${escHtml(r.notes)}</p>` : ''}
        `,
        text: `${typeLabel} from ${r.full_name} (${r.email}) for ${r.listing_slug}. ${r.notes || ''}`,
      }).catch(() => {});

      return jsonResponse(201, {
        ok: true,
        inquiry_type: r.inquiry_type,
        message: r.inquiry_type === 'alert_subscribe'
          ? 'Subscribed to free Franchise & Business deal alerts.'
          : r.inquiry_type === 'financing_prequal'
            ? 'Financing pre-qualification inquiry received. Our financing desk will follow up with SBA & acquisition options.'
            : 'Request received. You can also open a private NDA Deal Room on Pegasus to exchange financials securely.',
      });
    } catch (err) {
      return jsonResponse(500, { ok: false, error: 'Could not submit inquiry right now. Please try again.' });
    }
  }

  return jsonResponse(400, { ok: false, error: 'Unsupported action' });
}
