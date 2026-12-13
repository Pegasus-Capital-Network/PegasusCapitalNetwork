// ============================================================================
// PEGASUS CAPITAL NETWORK — Founding Spotlight & Partner Visibility Requests
// netlify/functions/featured-placement-request.js
//
// 100% FREE during launch — complimentary 30-day Featured Spotlight applications
// for Founding Members, Active Lenders, Conference Partners, and Referral Contributors.
// Zero payment or credit card required.
//
// Supported complimentary spotlight tracks:
//   - founding_member       — Founding Member Spotlight (30-day directory feature)
//   - active_lender         — Active Lender Spotlight (criteria + /lend/:slug Event QR)
//   - conference_partner    — Conference & Community Partner (Events + Feed + Digest)
//   - referral_contributor  — Referral & Ecosystem Contributor (peers / deals / infra)
//
// Features:
//   - Honeypot spam trap + per-IP rate limiting + strict input validation
//   - Persists application to Supabase `infra_deal_inquiries` (if configured)
//   - Sends Resend admin & applicant confirmation emails (if configured)
//   - Never requires Stripe payment or exposes secrets
// ============================================================================
'use strict';

const crypto = require('node:crypto');

const DEFAULT_ORIGIN = 'https://pegasuscapitalnetwork.com';
const ALLOWED_ORIGINS = [
  'https://pegasuscapitalnetwork.com',
  'https://www.pegasuscapitalnetwork.com',
  'https://pegasuslendersgroup.netlify.app',
];

const SPOTLIGHT_TRACKS = {
  founding_member: {
    id: 'founding_member',
    name: 'Founding Member Spotlight',
    price_usd: 0,
    billing_label: 'Complimentary · 30 Days',
    surfaces: ['directory', 'search'],
    summary: 'Complimentary 30-day Featured Spotlight in your business category and state directory via public_business_placements.',
  },
  active_lender: {
    id: 'active_lender',
    name: 'Active Lender Spotlight',
    price_usd: 0,
    billing_label: 'Complimentary · 30 Days',
    surfaces: ['directory', 'search'],
    summary: 'Complimentary 30-day Featured Spotlight for active lenders publishing live programs and branded /lend/:slug Event QR pages.',
  },
  conference_partner: {
    id: 'conference_partner',
    name: 'Conference & Community Partner Spotlight',
    price_usd: 0,
    billing_label: 'Complimentary · Barter / Exchange',
    surfaces: ['events', 'feed', 'digest'],
    summary: 'Complimentary reciprocal promotion across Upcoming Events, Network Feed, and Weekly Digests for industry conferences and associations.',
  },
  referral_contributor: {
    id: 'referral_contributor',
    name: 'Referral & Ecosystem Contributor Spotlight',
    price_usd: 0,
    billing_label: 'Complimentary · 30 Days',
    surfaces: ['directory', 'infrastructure'],
    summary: 'Complimentary 30-day spotlight for members inviting peers, posting verified infrastructure lots, or contributing market briefings.',
  },
};

// Backwards-compatible alias export name
const PLACEMENT_PLANS = SPOTLIGHT_TRACKS;

const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 10;
const rateBucket = new Map();

function cleanStr(val, maxLen) {
  return String(val == null ? '' : val).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLen);
}

function cleanEmail(val) {
  const s = cleanStr(val, 160).toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s : '';
}

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

function resolveOrigin(origin, env = process.env) {
  const envSite = String((env && env.SITE_URL) || '').trim().replace(/\/+$/, '');
  let base = DEFAULT_ORIGIN;
  if (envSite && /^https?:\/\//i.test(envSite) && !/pegasuslendersgroup\.com$/i.test(envSite.replace(/^https?:\/\/(www\.)?/i, ''))) {
    base = envSite;
  }
  const clean = String(origin || '').trim().replace(/\/+$/, '');
  if (clean && ALLOWED_ORIGINS.includes(clean)) base = clean;
  return base;
}

function getClientIp(headers) {
  const h = headers || {};
  const raw = h['x-nf-client-connection-ip'] || h['X-Nf-Client-Connection-Ip'] ||
              h['x-forwarded-for'] || h['X-Forwarded-For'] ||
              h['client-ip'] || h['Client-Ip'] || 'unknown';
  return String(raw).split(',')[0].trim().slice(0, 64) || 'unknown';
}

function checkRateLimit(ip, now = Date.now()) {
  const key = ip || 'unknown';
  const list = (rateBucket.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX_REQUESTS) {
    rateBucket.set(key, list);
    return { allowed: false, remaining: 0 };
  }
  list.push(now);
  rateBucket.set(key, list);
  return { allowed: true, remaining: RATE_MAX_REQUESTS - list.length };
}

function resetRateLimit() {
  rateBucket.clear();
}

function validatePlacementRequest(body) {
  const b = body && typeof body === 'object' ? body : {};
  const honeypot = cleanStr(b.website_hp || b.company_website_hp || '', 80);
  if (honeypot) {
    return { ok: true, spam: true };
  }

  const trackId = cleanStr(b.track || b.plan || b.package_id || '', 60).toLowerCase();
  const track = SPOTLIGHT_TRACKS[trackId] || null;
  if (!track) {
    return { ok: false, error: 'Select a valid Founding Spotlight track.' };
  }

  const name = cleanStr(b.name, 100);
  const email = cleanEmail(b.email);
  const company = cleanStr(b.company, 140);
  const company_slug = cleanStr(b.company_slug || b.slug || '', 120);
  const website = cleanStr(b.website || '', 240);
  const target_category = cleanStr(b.target_category || b.category || '', 120);
  const target_states = cleanStr(b.target_states || b.states || '', 140);
  const notes = cleanStr(b.notes || b.message || '', 1500);

  if (name.length < 2) return { ok: false, error: 'Enter your full name.' };
  if (!email) return { ok: false, error: 'Enter a valid work email address.' };
  if (company.length < 2) return { ok: false, error: 'Enter your company or organization name.' };

  return {
    ok: true,
    spam: false,
    data: {
      track,
      name,
      email,
      company,
      company_slug,
      website,
      target_category,
      target_states,
      notes,
    },
  };
}

function buildNotificationEmails(reqData, referenceId, origin) {
  const { track, name, email, company, company_slug, website, target_category, target_states, notes } = reqData;

  const adminHtml =
    `<h2 style="margin:0 0 12px;font-family:sans-serif;color:#0e1824">New Founding Spotlight Application (Free Launch)</h2>` +
    `<p style="font-family:sans-serif;font-size:14px;line-height:1.6">` +
    `<b>Reference:</b> ${escHtml(referenceId)}<br>` +
    `<b>Track:</b> ${escHtml(track.name)} (${escHtml(track.billing_label)})<br>` +
    `<b>Contact:</b> ${escHtml(name)} &lt;${escHtml(email)}&gt;<br>` +
    `<b>Company:</b> ${escHtml(company)}<br>` +
    `<b>Directory Slug / Website:</b> ${escHtml(company_slug || website || '—')}<br>` +
    `<b>Category / Vertical:</b> ${escHtml(target_category || '—')}<br>` +
    `<b>State(s):</b> ${escHtml(target_states || '—')}</p>` +
    (notes ? `<p style="font-family:sans-serif;font-size:13.5px;background:#f6f7f9;padding:12px;border-radius:8px">${escHtml(notes).replace(/\n/g, '<br>')}</p>` : '');

  const customerHtml =
    `<h2 style="margin:0 0 12px;font-family:sans-serif;color:#0e1824">Founding Spotlight Application Received — Pegasus Capital Network</h2>` +
    `<p style="font-family:sans-serif;font-size:14px;line-height:1.6">Hi ${escHtml(name)},</p>` +
    `<p style="font-family:sans-serif;font-size:14px;line-height:1.6">Thanks for applying for a complimentary 30-day Founding Spotlight for <b>${escHtml(company)}</b>:</p>` +
    `<p style="font-family:sans-serif;font-size:14px;line-height:1.6;background:#f6f7f9;padding:12px 14px;border-radius:8px">` +
    `<b>Reference:</b> ${escHtml(referenceId)}<br>` +
    `<b>Track:</b> ${escHtml(track.name)} (${escHtml(track.billing_label)})<br>` +
    `<b>Fee:</b> $0 — 100% Free during launch (no credit card required)<br>` +
    `<b>Category / States:</b> ${escHtml([target_category, target_states].filter(Boolean).join(' · ') || 'To be confirmed with our team')}</p>` +
    `<p style="font-family:sans-serif;font-size:13.5px;line-height:1.6">Our team reviews Founding Spotlight applications within 1–2 business days and activates approved listings directly on our directory placement engine. Reply to <a href="mailto:partnerships@pegasuslendersgroup.com">partnerships@pegasuslendersgroup.com</a> with any updates.</p>` +
    `<p style="font-family:sans-serif;font-size:12px;color:#64748b">Complimentary visibility only — zero fees, zero referral or success commissions. HMDA rankings and data awards are strictly independent. Operated by Pegasus Lenders Group LLC · <a href="${escHtml(origin)}/featured">${escHtml(origin)}/featured</a></p>`;

  return {
    adminSubject: `[Pegasus Founding Spotlight] ${track.name} — ${company} (${referenceId})`,
    adminHtml,
    customerSubject: `Application Received (${referenceId}): ${track.name} — Pegasus Capital Network`,
    customerHtml,
  };
}

function json(statusCode, payload) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(payload),
  };
}

async function persistToSupabase(reqData, referenceId, env, fetchImpl) {
  const url = env && env.SUPABASE_URL;
  const key = env && env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { saved: false, reason: 'supabase_unconfigured' };
  const f = fetchImpl || globalThis.fetch;
  if (typeof f !== 'function') return { saved: false, reason: 'no_fetch' };

  const { track, name, email, company, company_slug, website, target_category, target_states, notes } = reqData;
  const msgLines = [
    `Reference: ${referenceId}`,
    `Track: ${track.name} (${track.billing_label})`,
    company_slug ? `Directory slug: ${company_slug}` : '',
    website ? `Website: ${website}` : '',
    target_category ? `Category: ${target_category}` : '',
    target_states ? `States: ${target_states}` : '',
    notes ? `Notes: ${notes}` : '',
  ].filter(Boolean).join('\n');

  try {
    const res = await f(`${url.replace(/\/+$/, '')}/rest/v1/infra_deal_inquiries`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        deal_slug: 'founding-spotlight-application',
        deal_title: `Founding Spotlight: ${track.name} — ${company}`,
        origin_type: 'owner_verified',
        inquiry_type: 'inquire',
        requester_name: name,
        requester_email: email,
        requester_company: company,
        message: msgLines,
      }),
    });
    return { saved: res.ok, status: res.status };
  } catch (err) {
    console.warn('[featured-placement] supabase write skipped:', err && err.message);
    return { saved: false, reason: 'write_error' };
  }
}

async function sendResendEmail({ to, replyTo, subject, html }, env, fetchImpl) {
  const apiKey = (env && (env.PEGASUS_RESEND_API_KEY || env.RESEND_API_KEY)) || '';
  if (!apiKey) return { sent: false, reason: 'resend_unconfigured' };
  const f = fetchImpl || globalThis.fetch;
  if (typeof f !== 'function') return { sent: false, reason: 'no_fetch' };

  const from = (env && env.PEGASUS_FROM_EMAIL) || 'Pegasus Capital Network <notifications@pegasuscapitalnetwork.com>';
  try {
    const res = await f('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: Array.isArray(to) ? to : [to],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject,
        html,
      }),
    });
    return { sent: res.ok, status: res.status };
  } catch (err) {
    console.warn('[featured-placement] resend skipped:', err && err.message);
    return { sent: false, reason: 'send_error' };
  }
}

async function handleFeaturedPlacementRequest(event, deps = {}) {
  const env = deps.env || process.env;
  const fetchImpl = deps.fetch || globalThis.fetch;

  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
      },
      body: '',
    };
  }

  if (event.httpMethod !== 'POST') {
    return json(405, { ok: false, error: 'Method Not Allowed' });
  }

  const ip = getClientIp(event.headers);
  const rl = checkRateLimit(ip, deps.now);
  if (!rl.allowed) {
    return json(429, { ok: false, error: 'Too many requests. Please wait a few minutes and try again.' });
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch (_) {
    return json(400, { ok: false, error: 'Invalid JSON request body.' });
  }

  const check = validatePlacementRequest(body);
  if (!check.ok) {
    return json(400, { ok: false, error: check.error });
  }
  if (check.spam) {
    return json(200, { ok: true, message: 'Application received.' });
  }

  const reqData = check.data;
  const referenceId = 'FS-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const origin = resolveOrigin(body.origin, env);

  const adminEmail = (env && env.PEGASUS_ADMIN_EMAIL) || 'partnerships@pegasuslendersgroup.com';
  const emails = buildNotificationEmails(reqData, referenceId, origin);

  const [dbResult] = await Promise.all([
    persistToSupabase(reqData, referenceId, env, fetchImpl),
    sendResendEmail({
      to: adminEmail,
      replyTo: reqData.email,
      subject: emails.adminSubject,
      html: emails.adminHtml,
    }, env, fetchImpl),
    sendResendEmail({
      to: reqData.email,
      replyTo: 'partnerships@pegasuslendersgroup.com',
      subject: emails.customerSubject,
      html: emails.customerHtml,
    }, env, fetchImpl),
  ]);

  return json(200, {
    ok: true,
    reference_id: referenceId,
    mode: 'complimentary_application',
    payment_required: false,
    persisted: Boolean(dbResult && dbResult.saved),
    track: {
      id: reqData.track.id,
      name: reqData.track.name,
      price_usd: 0,
      billing_label: reqData.track.billing_label,
    },
    contact_email: 'partnerships@pegasuslendersgroup.com',
    message: `Application ${referenceId} received! Our team will review your complimentary 30-day Founding Spotlight request and follow up within 1–2 business days — zero payment required.`,
  });
}

exports.handler = (event) => handleFeaturedPlacementRequest(event);
exports.handleFeaturedPlacementRequest = handleFeaturedPlacementRequest;
exports.SPOTLIGHT_TRACKS = SPOTLIGHT_TRACKS;
exports.PLACEMENT_PLANS = PLACEMENT_PLANS;
exports.validatePlacementRequest = validatePlacementRequest;
exports.resolveOrigin = resolveOrigin;
exports.buildNotificationEmails = buildNotificationEmails;
exports.checkRateLimit = checkRateLimit;
exports.resetRateLimit = resetRateLimit;
