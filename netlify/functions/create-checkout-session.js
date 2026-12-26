// ============================================================================
// PEGASUS CAPITAL NETWORK — Create Stripe Checkout Session (subscription)
// netlify/functions/create-checkout-session.js
//
// Client POSTs: { tier, cycle, userId, email, origin? }
// Returns:      { url, mode } -> redirect the browser there.
//
// Supported tiers:
//   - pro (alias: professional)         -> $99/mo or $890/yr
//   - institutional (alias: gold)       -> $299/mo or $2,690/yr (stored as 'gold' for RLS compat)
//   - free / starter                    -> $0/mo (no checkout required)
//
// Env vars (backwards compatible with legacy STRIPE_PRICE_PRO_* and STRIPE_PRICE_GOLD_*):
//   STRIPE_SECRET_KEY, SITE_URL (defaults to https://pegasuscapitalnetwork.com),
//   STRIPE_PRICE_PRO_MONTHLY / STRIPE_PROFESSIONAL_MONTHLY,
//   STRIPE_PRICE_PRO_ANNUAL / STRIPE_PROFESSIONAL_ANNUAL,
//   STRIPE_PRICE_INSTITUTIONAL_MONTHLY / STRIPE_PRICE_GOLD_MONTHLY / STRIPE_GOLD_MONTHLY,
//   STRIPE_PRICE_INSTITUTIONAL_ANNUAL / STRIPE_PRICE_GOLD_ANNUAL / STRIPE_GOLD_ANNUAL
// ============================================================================
'use strict';

const DEFAULT_SITE_URL = 'https://pegasuscapitalnetwork.com';
const ALLOWED_ORIGINS = [
  'https://pegasuscapitalnetwork.com',
  'https://www.pegasuscapitalnetwork.com',
  'https://pegasuslendersgroup.netlify.app',
];

// Canonical internal DB tier ids (preserving existing RLS/entitlement keys)
const TIER_MAP = {
  free: 'starter',
  starter: 'starter',
  pro: 'pro',
  professional: 'pro',
  gold: 'gold',
  institutional: 'gold',
};

const TIER_DISPLAY = {
  starter: 'Free',
  pro: 'Pro',
  gold: 'Institutional',
};

function resolveTier(raw) {
  if (!raw || typeof raw !== 'string') return null;
  return TIER_MAP[raw.trim().toLowerCase()] || null;
}

function resolveCycle(raw) {
  const c = String(raw || 'monthly').trim().toLowerCase();
  if (c === 'annual' || c === 'yearly') return 'annual';
  if (c === 'monthly') return 'monthly';
  return null;
}

function resolvePriceId(tier, cycle, env = process.env) {
  const e = env || {};
  const map = {
    pro: {
      monthly: e.STRIPE_PRICE_PRO_MONTHLY || e.STRIPE_PROFESSIONAL_MONTHLY || null,
      annual:  e.STRIPE_PRICE_PRO_ANNUAL  || e.STRIPE_PROFESSIONAL_ANNUAL  || null,
    },
    gold: {
      monthly: e.STRIPE_PRICE_INSTITUTIONAL_MONTHLY || e.STRIPE_PRICE_GOLD_MONTHLY || e.STRIPE_GOLD_MONTHLY || null,
      annual:  e.STRIPE_PRICE_INSTITUTIONAL_ANNUAL  || e.STRIPE_PRICE_GOLD_ANNUAL  || e.STRIPE_GOLD_ANNUAL  || null,
    },
  };
  return (map[tier] && map[tier][cycle]) || null;
}

function getStripeMode(env = process.env) {
  const key = (env && env.STRIPE_SECRET_KEY) || '';
  if (!key) return 'unconfigured';
  if (key.startsWith('sk_live_')) return 'live';
  if (key.startsWith('sk_test_')) return 'test';
  return 'configured';
}

function resolveSiteUrl(origin, env = process.env) {
  const e = env || {};
  // Never fall back to legacy pegasuslendersgroup.com for PCN checkout redirects
  const envSite = String(e.SITE_URL || '').trim().replace(/\/+$/, '');
  let site = DEFAULT_SITE_URL;
  if (envSite && /^https?:\/\//i.test(envSite) && !/pegasuslendersgroup\.com$/i.test(envSite.replace(/^https?:\/\/(www\.)?/i, ''))) {
    site = envSite;
  }
  const cleanOrigin = String(origin || '').trim().replace(/\/+$/, '');
  if (cleanOrigin && ALLOWED_ORIGINS.includes(cleanOrigin)) {
    site = cleanOrigin;
  }
  return site;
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

let _cachedStripe = null;
let _cachedKey = null;
function getStripe(env = process.env) {
  const key = env && env.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (_cachedStripe && _cachedKey === key) return _cachedStripe;
  const Stripe = require('stripe');
  _cachedStripe = Stripe(key);
  _cachedKey = key;
  return _cachedStripe;
}

async function handleCheckout(event, deps = {}) {
  const env = deps.env || process.env;
  if (event.httpMethod !== 'POST') {
    return json(405, { ok: false, error: 'Method Not Allowed' });
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch (_) {
    return json(400, { ok: false, error: 'Invalid JSON request body' });
  }

  const rawTier = body.tier || body.plan;
  const tier = resolveTier(rawTier);
  const cycle = resolveCycle(body.billing || body.cycle || 'monthly');
  const { userId, email } = body;

  if (!tier) {
    return json(400, { ok: false, error: 'Invalid membership tier. Choose pro or institutional.' });
  }
  if (tier === 'starter') {
    return json(400, { ok: false, free_tier: true, error: 'Free tier ($0/mo) requires no Stripe checkout.' });
  }
  if (!cycle) {
    return json(400, { ok: false, error: 'Invalid billing cycle. Choose monthly or annual.' });
  }
  if (!userId) {
    return json(400, { ok: false, error: 'Missing userId' });
  }

  const stripeMode = getStripeMode(env);
  const price = resolvePriceId(tier, cycle, env);
  if (stripeMode === 'unconfigured' || !price) {
    return json(503, {
      ok: false,
      setup_required: true,
      mode: stripeMode === 'unconfigured' ? 'unconfigured' : 'missing_price',
      tier,
      display_tier: TIER_DISPLAY[tier] || tier,
      cycle,
      error: `Online checkout for ${TIER_DISPLAY[tier] || tier} (${cycle}) is being finalized. Contact partnerships@pegasuslendersgroup.com for immediate activation.`,
    });
  }

  const stripe = deps.stripe || getStripe(env);
  if (!stripe) {
    return json(503, {
      ok: false,
      setup_required: true,
      mode: 'unconfigured',
      error: 'Stripe billing is not configured on this environment yet.',
    });
  }

  try {
    // Reuse an existing customer for this user if one exists, else create.
    let customerId;
    if (email) {
      const existing = await stripe.customers.list({ email, limit: 1 });
      customerId = existing.data && existing.data[0] && existing.data[0].id;
    }
    if (!customerId) {
      const c = await stripe.customers.create({ email, metadata: { user_id: userId } });
      customerId = c.id;
    } else {
      await stripe.customers.update(customerId, { metadata: { user_id: userId } })
        .catch(e => console.warn('[checkout] metadata update failed:', e.message));
    }

    const site = resolveSiteUrl(body.origin, env);
    const displayTier = TIER_DISPLAY[tier] || tier;
    const attrMeta = { site: 'pcn', company_id: 'pcn' };
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'cng_vid']) {
      const v = typeof body[k] === 'string' ? body[k].trim().replace(/[^\w.:/-]/g, '').slice(0, 120) : '';
      if (v) attrMeta[k] = v;
    }
    const baseMeta = { user_id: userId, tier, display_tier: displayTier, cycle, ...attrMeta };
    const clientRef = attrMeta.utm_campaign || attrMeta.cng_vid || '';
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price, quantity: 1 }],
      ...(clientRef ? { client_reference_id: clientRef.slice(0, 80) } : {}),
      subscription_data: {
        metadata: baseMeta,
      },
      metadata: baseMeta,
      allow_promotion_codes: true,
      success_url: `${site}/dashboard.html?upgrade=success&tier=${tier}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/membership.html?upgrade=cancelled`,
    });

    return json(200, { ok: true, url: session.url, mode: stripeMode, tier, display_tier: displayTier, cycle });
  } catch (err) {
    console.error('[checkout] error:', err && err.message);
    return json(500, { ok: false, error: (err && err.message) || 'Checkout failed' });
  }
}

exports.handler = (event) => handleCheckout(event);
exports.handleCheckout = handleCheckout;
exports.resolveTier = resolveTier;
exports.resolveCycle = resolveCycle;
exports.resolvePriceId = resolvePriceId;
exports.resolveSiteUrl = resolveSiteUrl;
exports.getStripeMode = getStripeMode;
exports.DEFAULT_SITE_URL = DEFAULT_SITE_URL;
exports.ALLOWED_ORIGINS = ALLOWED_ORIGINS;
