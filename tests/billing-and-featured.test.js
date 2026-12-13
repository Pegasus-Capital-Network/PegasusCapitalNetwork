'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const checkoutFn = require(path.join(ROOT, 'netlify', 'functions', 'create-checkout-session.js'));
const featuredFn = require(path.join(ROOT, 'netlify', 'functions', 'featured-placement-request.js'));

function assertInlineScriptsParse(relFile) {
  const html = fs.readFileSync(path.join(ROOT, relFile), 'utf8');
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, code] of scripts) {
    if (!code.trim()) continue;
    // Skip JSON-LD blocks
    if (/^\s*[\[{]/.test(code)) {
      JSON.parse(code);
      continue;
    }
    new Function(code);
  }
  return html;
}

// ---------------------------------------------------------------------------
// 1. create-checkout-session.js — tier, env compatibility & SITE_URL tests
// ---------------------------------------------------------------------------
test('create-checkout-session: SITE_URL defaults to pegasuscapitalnetwork.com and never falls back to legacy domain', () => {
  assert.equal(checkoutFn.resolveSiteUrl('', {}), 'https://pegasuscapitalnetwork.com');
  assert.equal(
    checkoutFn.resolveSiteUrl('', { SITE_URL: 'https://pegasuslendersgroup.com' }),
    'https://pegasuscapitalnetwork.com'
  );
  assert.equal(
    checkoutFn.resolveSiteUrl('https://pegasuslendersgroup.com', {}),
    'https://pegasuscapitalnetwork.com'
  );
  assert.equal(
    checkoutFn.resolveSiteUrl('https://evil.example.com', {}),
    'https://pegasuscapitalnetwork.com'
  );
  assert.equal(
    checkoutFn.resolveSiteUrl('https://www.pegasuscapitalnetwork.com', {}),
    'https://www.pegasuscapitalnetwork.com'
  );
});

test('create-checkout-session: resolves pro/institutional/gold/free tiers and legacy Stripe price env vars', () => {
  assert.equal(checkoutFn.resolveTier('pro'), 'pro');
  assert.equal(checkoutFn.resolveTier('professional'), 'pro');
  assert.equal(checkoutFn.resolveTier('gold'), 'gold');
  assert.equal(checkoutFn.resolveTier('institutional'), 'gold');
  assert.equal(checkoutFn.resolveTier('free'), 'starter');
  assert.equal(checkoutFn.resolveTier('starter'), 'starter');
  assert.equal(checkoutFn.resolveTier('unknown_plan'), null);

  // Backwards compatibility with STRIPE_PRICE_PRO_MONTHLY and STRIPE_PRICE_GOLD_MONTHLY
  const legacyEnv = {
    STRIPE_PRICE_PRO_MONTHLY: 'price_pro_m_legacy',
    STRIPE_PRICE_GOLD_MONTHLY: 'price_gold_m_legacy',
  };
  assert.equal(checkoutFn.resolvePriceId('pro', 'monthly', legacyEnv), 'price_pro_m_legacy');
  assert.equal(checkoutFn.resolvePriceId('gold', 'monthly', legacyEnv), 'price_gold_m_legacy');

  // New institutional env var takes precedence when configured
  const newEnv = {
    STRIPE_PRICE_GOLD_MONTHLY: 'price_gold_m_legacy',
    STRIPE_PRICE_INSTITUTIONAL_MONTHLY: 'price_inst_m_new',
  };
  assert.equal(checkoutFn.resolvePriceId('gold', 'monthly', newEnv), 'price_inst_m_new');
});

test('create-checkout-session: handles invalid inputs, free tier, and unconfigured Stripe without crashing', async () => {
  const res405 = await checkoutFn.handleCheckout({ httpMethod: 'GET' });
  assert.equal(res405.statusCode, 405);

  const resBadJson = await checkoutFn.handleCheckout({ httpMethod: 'POST', body: '{oops' });
  assert.equal(resBadJson.statusCode, 400);

  const resFree = await checkoutFn.handleCheckout({
    httpMethod: 'POST',
    body: JSON.stringify({ tier: 'free', userId: 'u1' }),
  });
  assert.equal(resFree.statusCode, 400);
  assert.equal(JSON.parse(resFree.body).free_tier, true);

  const resNoKey = await checkoutFn.handleCheckout(
    {
      httpMethod: 'POST',
      body: JSON.stringify({ tier: 'institutional', cycle: 'monthly', userId: 'u1', email: 'a@b.com' }),
    },
    { env: {} }
  );
  assert.equal(resNoKey.statusCode, 503);
  const bodyNoKey = JSON.parse(resNoKey.body);
  assert.equal(bodyNoKey.setup_required, true);
  assert.equal(bodyNoKey.mode, 'unconfigured');
});

test('create-checkout-session: creates session cleanly with institutional alias and canonical PCN redirect URLs', async () => {
  let capturedSessionParams = null;
  const mockStripe = {
    customers: {
      list: async () => ({ data: [] }),
      create: async () => ({ id: 'cus_test_123' }),
      update: async () => ({}),
    },
    checkout: {
      sessions: {
        create: async (params) => {
          capturedSessionParams = params;
          return { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' };
        },
      },
    },
  };

  const res = await checkoutFn.handleCheckout(
    {
      httpMethod: 'POST',
      body: JSON.stringify({
        tier: 'institutional',
        cycle: 'monthly',
        userId: 'user-42',
        email: 'lender@example.com',
        origin: 'https://pegasuslendersgroup.com',
      }),
    },
    {
      env: {
        STRIPE_SECRET_KEY: 'sk_test_dummy_not_real',
        STRIPE_PRICE_GOLD_MONTHLY: 'price_gold_monthly_123',
      },
      stripe: mockStripe,
    }
  );

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.ok, true);
  assert.equal(data.tier, 'gold');
  assert.equal(data.display_tier, 'Institutional');
  assert.equal(data.url, 'https://checkout.stripe.com/c/pay/cs_test_1');
  assert.equal(capturedSessionParams.line_items[0].price, 'price_gold_monthly_123');
  assert.ok(capturedSessionParams.success_url.startsWith('https://pegasuscapitalnetwork.com/dashboard.html'));
  assert.ok(capturedSessionParams.cancel_url.startsWith('https://pegasuscapitalnetwork.com/membership.html'));
});

// ---------------------------------------------------------------------------
// 2. featured-placement-request.js — free Founding Spotlight applications
// ---------------------------------------------------------------------------
test('featured-placement-request: all tracks are $0 complimentary during launch and validation works', () => {
  const tracks = Object.values(featuredFn.SPOTLIGHT_TRACKS);
  assert.equal(tracks.length, 4);
  for (const t of tracks) {
    assert.equal(t.price_usd, 0);
  }

  assert.equal(featuredFn.validatePlacementRequest({ website_hp: 'http://spam.bot' }).spam, true);
  assert.equal(featuredFn.validatePlacementRequest({ track: 'bad_track', name: 'Jane', email: 'j@co.com', company: 'Co' }).ok, false);
  assert.equal(featuredFn.validatePlacementRequest({ track: 'founding_member', name: 'J', email: 'j@co.com', company: 'Co' }).ok, false);
  assert.equal(featuredFn.validatePlacementRequest({ track: 'founding_member', name: 'Jane Doe', email: 'not-an-email', company: 'Co' }).ok, false);

  const valid = featuredFn.validatePlacementRequest({
    track: 'active_lender',
    name: 'Jane Doe',
    email: 'Jane@SummitLending.com',
    company: 'Summit Bridge Capital',
    company_slug: 'summit-bridge-capital',
    target_category: 'Private Lenders',
    target_states: 'CA, TX',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.spam, false);
  assert.equal(valid.data.email, 'jane@summitlending.com');
  assert.equal(valid.data.track.id, 'active_lender');
});

test('featured-placement-request: escapes XSS in emails and processes free application cleanly without payment', async () => {
  featuredFn.resetRateLimit();

  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, body: JSON.parse(opts.body) });
    return { ok: true, status: 200 };
  };

  // Honeypot spam returns 200 silently without calling downstream services
  const spamRes = await featuredFn.handleFeaturedPlacementRequest(
    {
      httpMethod: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.1' },
      body: JSON.stringify({ website_hp: 'bot-filled', track: 'founding_member', name: 'Bot', email: 'b@b.com', company: 'Spam' }),
    },
    { env: { SUPABASE_URL: 'https://sb.example.com', SUPABASE_SERVICE_ROLE_KEY: 'k', RESEND_API_KEY: 'r' }, fetch: mockFetch }
  );
  assert.equal(spamRes.statusCode, 200);
  assert.equal(calls.length, 0);

  // Valid complimentary application writes to Supabase + sends admin & applicant emails
  const res = await featuredFn.handleFeaturedPlacementRequest(
    {
      httpMethod: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.2' },
      body: JSON.stringify({
        track: 'founding_member',
        name: 'Alex <script>alert(1)</script>',
        email: 'alex@acme.com',
        company: 'Acme & Partners',
        target_category: 'Private Lenders',
        target_states: 'CA',
        notes: '<img src=x onerror=alert(1)> Claimed our page today.',
      }),
    },
    {
      env: {
        SUPABASE_URL: 'https://sb.example.com',
        SUPABASE_SERVICE_ROLE_KEY: 'dummy-sb-key',
        RESEND_API_KEY: 'dummy-resend-key',
        PEGASUS_ADMIN_EMAIL: 'partnerships@pegasuslendersgroup.com',
      },
      fetch: mockFetch,
    }
  );

  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, true);
  assert.equal(body.mode, 'complimentary_application');
  assert.equal(body.payment_required, false);
  assert.match(body.reference_id, /^FS-[A-F0-9]{8}$/);
  assert.equal(body.track.price_usd, 0);
  assert.equal(calls.length, 3); // 1 Supabase + 2 Resend

  const adminEmailCall = calls.find((c) => c.url.includes('resend.com') && c.body.to.includes('partnerships@pegasuslendersgroup.com'));
  assert.ok(adminEmailCall);
  assert.ok(!adminEmailCall.body.html.includes('<script>'));
  assert.ok(!adminEmailCall.body.html.includes('<img src=x'));
  assert.ok(adminEmailCall.body.html.includes('&lt;script&gt;'));
});

test('featured-placement-request: enforces per-IP rate limiting (429)', async () => {
  featuredFn.resetRateLimit();
  const baseNow = 1_700_000_000_000;
  for (let i = 0; i < 10; i++) {
    const r = await featuredFn.handleFeaturedPlacementRequest(
      {
        httpMethod: 'POST',
        headers: { 'x-forwarded-for': '192.0.2.99' },
        body: JSON.stringify({ website_hp: 'trap' }),
      },
      { now: baseNow + i * 1000 }
    );
    assert.equal(r.statusCode, 200);
  }
  const throttled = await featuredFn.handleFeaturedPlacementRequest(
    {
      httpMethod: 'POST',
      headers: { 'x-forwarded-for': '192.0.2.99' },
      body: JSON.stringify({ website_hp: 'trap' }),
    },
    { now: baseNow + 20_000 }
  );
  assert.equal(throttled.statusCode, 429);
  featuredFn.resetRateLimit();
});

// ---------------------------------------------------------------------------
// 3. Frontend HTML & JS contracts (Free Launch, Compliance, Parent Attribution)
// ---------------------------------------------------------------------------
test('membership.html & billing JS: zero fake VISA/invoices, zero paywalls, 100% free founding access', () => {
  const memHtml = assertInlineScriptsParse('membership.html');
  assert.ok(!memHtml.includes('4242'), 'hardcoded VISA 4242 must be removed');
  assert.ok(!memHtml.includes('VISA'), 'hardcoded VISA badge must be removed');
  assert.ok(!memHtml.includes('May 1'), 'hardcoded fake May 1 invoice must be removed');
  assert.ok(!memHtml.includes('console.log('), 'no console.log in membership.html');
  assert.ok(memHtml.includes('Founding Member Access — 100% Free'));
  assert.ok(memHtml.includes('PegBilling.billingStatusCards()'));

  // Verify entitlements do not paywall Free/Founding members
  const entSrc = fs.readFileSync(path.join(ROOT, 'js', 'pegasus-entitlements.js'), 'utf8');
  const billSrc = fs.readFileSync(path.join(ROOT, 'js', 'pegasus-billing.js'), 'utf8');
  assert.ok(!entSrc.includes('console.log('));
  assert.ok(!billSrc.includes('console.log('));

  const sandbox = { window: {} };
  vm.runInNewContext(entSrc, sandbox);
  assert.equal(sandbox.window.PEG_TIERS.starter.monthly, 0);
  assert.equal(sandbox.window.PEG_TIERS.starter.limits.dealRooms, Infinity);
  assert.equal(sandbox.window.PEG_TIERS.starter.limits.aiQueries, Infinity);
});

test('featured.html: framed as 100% Free Founding Spotlight with zero Stripe paywalls', () => {
  const html = assertInlineScriptsParse('featured.html');
  assert.ok(html.includes('Founding Spotlight &amp; Partner Visibility — Free During Launch'));
  assert.ok(html.includes('/.netlify/functions/featured-placement-request'));
  assert.ok(html.includes('public_business_placements'));
  assert.ok(!html.includes('$299'), 'no paid $299 paywall during free launch');
  assert.ok(!html.includes('$499'), 'no paid $499 paywall during free launch');
  assert.ok(!html.includes('$1,500'), 'no paid $1,500 paywall during free launch');
  assert.ok(!html.includes('console.log('));
});

test('partner-media-kit.html: barter-first free partnerships, updated email, 30+ sites & PLG link', () => {
  const html = assertInlineScriptsParse('partner-media-kit.html');
  assert.ok(!html.includes('pegasuslendersgroup@gmail.com'), 'legacy gmail must be replaced');
  assert.ok(html.includes('partnerships@pegasuslendersgroup.com'));
  assert.ok(!html.includes('12+'), 'legacy 12+ sites count must be updated to 30+');
  assert.ok(html.includes('30+'));
  assert.ok(html.includes('https://pegasuslendersgroup.com'));
  assert.ok(html.includes('Custom Co-Marketing'));
  assert.ok(!html.includes('$1,500'), 'no dollar rate card paywall prices during free launch');
  assert.ok(!html.includes('$3,500'), 'no dollar rate card paywall prices during free launch');
  assert.ok(html.includes("action: 'partner_inquiry'"));
  assert.ok(!html.includes('console.log('));
});

test('pegasus-direct-lending.html: strictly compliant — zero investment solicitation, clean PLG routing', () => {
  const html = assertInlineScriptsParse('pegasus-direct-lending.html');
  assert.ok(!/Be the lender/i.test(html));
  assert.ok(!/Invest in California/i.test(html));
  assert.ok(!/Become a Pegasus investor/i.test(html));
  assert.ok(!html.includes('public_dl_deals'));
  assert.ok(!html.includes('dl_investor_interest'));
  assert.ok(html.includes('https://pegasuslendersgroup.com/direct-lending'));
  assert.ok(html.includes('/capital-providers'));
  assert.ok(html.includes('broker-dealer'));
  assert.ok(html.includes('registered investment advisor'));
  assert.ok(!html.includes('console.log('));
});

test('Bidirectional parent attribution across footer, about.html, and index.html JSON-LD', () => {
  const coreJs = fs.readFileSync(path.join(ROOT, 'js', 'pegasus-core.js'), 'utf8');
  assert.ok(coreJs.includes('href="https://pegasuslendersgroup.com"'));
  assert.ok(coreJs.includes('Operated by'));

  const aboutHtml = assertInlineScriptsParse('about.html');
  assert.ok(aboutHtml.includes('<title>About — Pegasus Capital Network</title>'));
  assert.ok(aboutHtml.includes('https://pegasuslendersgroup.com'));
  const contentJs = fs.readFileSync(path.join(ROOT, 'js', 'pegasus-content.js'), 'utf8');
  assert.ok(contentJs.includes('"title":"About — Pegasus Capital Network"'));

  const idxHtml = assertInlineScriptsParse('index.html');
  assert.ok(idxHtml.includes('https://pegasuslendersgroup.com'));
  const ldMatches = [...idxHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
  assert.ok(ldMatches.length >= 1);
  const orgSchema = JSON.parse(ldMatches[0][1]);
  assert.equal(orgSchema['@type'], 'Organization');
  assert.equal(orgSchema.parentOrganization['@type'], 'Organization');
  assert.equal(orgSchema.parentOrganization.name, 'Pegasus Lenders Group LLC');
  assert.equal(orgSchema.parentOrganization.url, 'https://pegasuslendersgroup.com/');
});
