// ============================================================================
// PEGASUS — Block C QA Unit & Contract Tests
// Covers:
//   1. Scheduled Weekly Infrastructure Deal Brief (weekly-infra-brief.js)
//   2. Crawlable SSR Infrastructure Deal Pages (infra-deal-seo-page.js)
//   3. Dynamic Content Sitemap (entity-sitemap.js) + sitemap.xml + llms.txt
//   4. Infrastructure fixes, netlify.toml routing, and surfaced built modules
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SAMPLE_DEALS = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    slug: 'owner-texas-100mw-campus',
    deal_track: 'powered_land',
    origin_type: 'owner_verified',
    verification_status: 'owner_verified',
    title: 'Owner-Direct 100 MW Energized Campus — West Texas',
    summary: 'Contiguous 80-acre industrial site with signed 100 MW ERCOT interconnection agreement.',
    location: 'Midland, TX',
    market: 'ERCOT',
    acreage: 80,
    zoning: 'Heavy Industrial / Data Center',
    power_capacity_label: '100 MW energized (2027)',
    mw_capacity: 100,
    power_status: 'energized',
    utility_provider: 'Oncor',
    price_label: '$48M asking',
    source_name: 'West Texas Power Holdings',
    source_url: 'https://pegasuscapitalnetwork.com/infrastructure/listing/owner-texas-100mw-campus',
    last_verified_at: '2026-12-10T18:00:00Z',
    contact_email: 'secret-owner@example.com',
    created_by_user_id: '99999999-9999-9999-9999-999999999999',
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    slug: 'use-004-elpowertech-5mva-69kv',
    deal_track: 'equipment_for_sale',
    origin_type: 'public_finding',
    verification_status: 'verified_public',
    title: '(3) New Elpowertech 5 MVA Substation Transformers — 69kV',
    summary: 'Three new 5 MVA transformers staged in US warehouse.',
    location: 'Utah, USA',
    market: 'North America',
    equipment_condition: 'new',
    model_specs: '69kV Delta / 480Y/277V KNAN',
    quantity: '3 units',
    price_label: 'Quote on request',
    deadline_at: '2026-12-18 17:00 ET',
    source_name: 'Utility Surplus Exchange',
    source_url: 'https://utilitysurplusexchange.com/buyers-list/use-004/',
    last_verified_at: '2026-12-09T19:00:00Z',
    verification_notes: 'Verify factory test reports and FOB yard location.',
    contact_email: 'never-leak@example.com',
  },
];

test('Weekly Infrastructure Brief: dedup, opt-out, track matching, idempotency, HTML/text & XSS safety', async () => {
  const brief = await import('../netlify/functions/weekly-infra-brief.js');

  const subs = brief.dedupeSubscribers(
    [
      {
        requester_email: 'Alice@Example.com',
        requester_name: 'Alice Old',
        deal_title: 'Weekly Infrastructure Deal Brief (equipment_for_sale)',
        message: 'Tracks: equipment_for_sale',
        status: 'new',
        created_at: '2026-12-01T10:00:00Z',
      },
      {
        requester_email: 'alice@example.com',
        requester_name: 'Alice <script>alert(1)</script>',
        deal_title: 'Weekly Infrastructure Deal Brief (powered_land, equipment_for_sale)',
        message: 'Tracks: powered_land, equipment_for_sale',
        status: 'new',
        created_at: '2026-12-08T10:00:00Z',
      },
      {
        requester_email: 'optedout@example.com',
        requester_name: 'Opted Out',
        deal_title: 'Weekly Infrastructure Deal Brief (all_tracks)',
        status: 'new',
        created_at: '2026-12-08T10:00:00Z',
      },
      {
        requester_email: 'closed@example.com',
        requester_name: 'Closed Sub',
        deal_title: 'Weekly Infrastructure Deal Brief (all_tracks)',
        status: 'closed',
        created_at: '2026-12-08T10:00:00Z',
      },
      {
        requester_email: 'bob@fund.io',
        requester_name: 'Bob',
        deal_title: 'Weekly Infrastructure Deal Brief (all_tracks)',
        status: 'new',
        created_at: '2026-12-07T10:00:00Z',
      },
    ],
    new Set(['OPTEDOUT@example.com'])
  );

  assert.equal(subs.length, 2);
  const alice = subs.find((s) => s.email === 'alice@example.com');
  const bob = subs.find((s) => s.email === 'bob@fund.io');
  assert.ok(alice && bob);
  assert.deepEqual(alice.tracks, ['equipment_for_sale', 'powered_land']);
  assert.deepEqual(bob.tracks, []);

  // Track filtering + ordering (Owner-Verified first) + no private email leak
  const landOnly = brief.filterDealsForSubscriber(SAMPLE_DEALS, ['powered_land']);
  assert.equal(landOnly.length, 1);
  assert.equal(landOnly[0].slug, 'owner-texas-100mw-campus');
  assert.equal(landOnly[0].contact_email, undefined);

  const allMatched = brief.filterDealsForSubscriber(SAMPLE_DEALS, []);
  assert.equal(allMatched.length, 2);
  assert.equal(allMatched[0].origin_type, 'owner_verified');
  assert.equal(allMatched[1].origin_type, 'public_finding');

  // Same-week idempotency
  const weekKey = brief.getIsoWeekKey(new Date('2026-12-15T16:00:00Z'));
  assert.match(weekKey, /^\d{4}-W\d{2}$/);
  const sameWeek = brief.filterUnsentSubscribers(subs, { last_week: weekKey, sent_emails: ['alice@example.com'] }, weekKey);
  assert.equal(sameWeek.pending.length, 1);
  assert.equal(sameWeek.pending[0].email, 'bob@fund.io');
  assert.equal(sameWeek.skipped.length, 1);

  const nextWeek = brief.filterUnsentSubscribers(subs, { last_week: '2026-W49', sent_emails: ['alice@example.com'] }, weekKey);
  assert.equal(nextWeek.pending.length, 2);

  // HTML + Text rendering
  const html = brief.buildBriefHtml(alice, allMatched, { weekKey });
  const text = brief.buildBriefText(alice, allMatched, { weekKey });

  assert.ok(!html.includes('<script>alert(1)</script>'), 'Must escape subscriber name');
  assert.ok(!html.includes('secret-owner@example.com') && !html.includes('never-leak@example.com'));
  assert.ok(html.includes('https://pegasuscapitalnetwork.com/infrastructure/deal/owner-texas-100mw-campus'));
  assert.ok(html.includes('https://pegasuscapitalnetwork.com/infrastructure/deal/use-004-elpowertech-5mva-69kv'));
  assert.ok(html.includes('Owner-Verified Listings (1)'));
  assert.ok(html.includes('Public Market Findings (1)'));
  assert.ok(html.includes('2026-12-18 17:00 ET'));
  assert.ok(html.includes('https://pegasuscapitalnetwork.com/featured'));
  assert.ok(html.includes('Founding Spotlight'));
  assert.ok(!/flat-fee|paid advertising|\$\d+\/mo/i.test(html), 'Weekly brief must stay 100% free during launch');
  assert.ok(html.includes('/unsubscribe?e=alice%40example.com&amp;digest=1'));

  assert.ok(text.includes('https://pegasuscapitalnetwork.com/infrastructure/deal/owner-texas-100mw-campus'));
  assert.ok(text.includes('https://pegasuscapitalnetwork.com/featured'));
  assert.ok(text.includes('NOT Pegasus-owned inventory'));
});

test('Weekly Infrastructure Brief: dryRun and same-week skip with mocked Supabase', async () => {
  const brief = await import('../netlify/functions/weekly-infra-brief.js');
  const origFetch = globalThis.fetch;
  const origNetlify = globalThis.Netlify;
  const weekKey = brief.getIsoWeekKey(new Date('2026-12-15T16:00:00Z'));
  let resendCalled = false;
  let stateRow = { last_week: null, sent_emails: [] };

  globalThis.Netlify = {
    env: {
      get: (n) => ({
        SUPABASE_URL: 'https://db.example.test',
        SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
        PEGASUS_RESEND_API_KEY: 're_test_key',
      }[n] || ''),
    },
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('api.resend.com')) {
      resendCalled = true;
      return Response.json({ id: 'email-1' });
    }
    if (u.includes('/rest/v1/infra_deal_monitor')) return Response.json(SAMPLE_DEALS);
    if (u.includes('/rest/v1/infra_deal_inquiries')) {
      return Response.json([
        { requester_email: 'investor@firm.com', requester_name: 'Investor', deal_title: 'Weekly Infrastructure Deal Brief (all_tracks)', status: 'new', created_at: '2026-12-10T00:00:00Z' },
      ]);
    }
    if (u.includes('/rest/v1/pn_settings')) return Response.json([{ value: stateRow }]);
    return Response.json([]);
  };

  try {
    const dry = await brief.runWeeklyInfraBrief({ dryRun: true, now: new Date('2026-12-15T16:00:00Z') });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.sent, 1);
    assert.equal(resendCalled, false);
    assert.equal(dry.previews.length, 1);

    // Same week already sent -> skips
    stateRow = { last_week: weekKey, sent_emails: ['investor@firm.com'] };
    const repeat = await brief.runWeeklyInfraBrief({ dryRun: false, now: new Date('2026-12-15T18:00:00Z') });
    assert.equal(repeat.skipped, true);
    assert.equal(repeat.reason, 'already_sent_this_week');
    assert.equal(repeat.sent, 0);
    assert.equal(resendCalled, false);
  } finally {
    globalThis.fetch = origFetch;
    if (origNetlify === undefined) delete globalThis.Netlify;
    else globalThis.Netlify = origNetlify;
  }
});

test('SSR Infrastructure Deal Page: Powered Land & Equipment rendering, JSON-LD, privacy, 404 handling', async () => {
  const seo = await import('../netlify/functions/infra-deal-seo-page.js');

  // 1. Powered land -> RealEstateListing + no contact_email leak
  const landDeal = seo.sanitizePublicDeal(SAMPLE_DEALS[0]);
  assert.equal(landDeal.contact_email, undefined);
  assert.equal(landDeal.created_by_user_id, undefined);
  const landLd = seo.buildDealJsonLd(landDeal);
  assert.equal(landLd.mainSchema['@type'], 'RealEstateListing');
  assert.equal(landLd.breadcrumbs['@type'], 'BreadcrumbList');

  const landHtml = seo.renderDealPage(landDeal);
  assert.ok(landHtml.includes('<link rel="canonical" href="https://pegasuscapitalnetwork.com/infrastructure/deal/owner-texas-100mw-campus">'));
  assert.ok(landHtml.includes('Owner-Verified'));
  assert.ok(landHtml.includes('/infrastructure#deal=owner-texas-100mw-campus'));
  assert.ok(!landHtml.includes('secret-owner@example.com'));

  // 2. Equipment public finding -> Product + Offer + third-party provenance + XSS escaping
  const eqDeal = seo.sanitizePublicDeal({
    ...SAMPLE_DEALS[1],
    title: 'Transformer <script>alert(1)</script>',
  });
  const eqLd = seo.buildDealJsonLd(eqDeal);
  assert.equal(eqLd.mainSchema['@type'], 'Product');
  assert.equal(eqLd.mainSchema.offers['@type'], 'Offer');
  const eqHtml = seo.renderDealPage(eqDeal);
  assert.ok(!eqHtml.includes('<script>alert(1)</script>'));
  assert.ok(eqHtml.includes('Public Finding — Third-Party Source'));
  assert.ok(eqHtml.includes('NOT Pegasus-Owned Inventory'));
  assert.ok(!eqHtml.includes('never-leak@example.com'));

  // 3. Handler 200 vs 404
  const origFetch = globalThis.fetch;
  const origNetlify = globalThis.Netlify;
  globalThis.Netlify = {
    env: {
      get: (n) => ({ SUPABASE_URL: 'https://db.example.test', SUPABASE_PUBLISHABLE_KEY: 'pub-key' }[n] || ''),
    },
  };
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    assert.equal(u.pathname, '/rest/v1/infra_deal_monitor_public');
    assert.ok(!u.searchParams.get('select').includes('contact_email'));
    if (u.searchParams.get('slug') === 'eq.use-004-elpowertech-5mva-69kv') {
      return Response.json([SAMPLE_DEALS[1]]);
    }
    return Response.json([]);
  };
  try {
    const okRes = await seo.default(new Request('https://pegasuscapitalnetwork.com/infrastructure/deal/use-004-elpowertech-5mva-69kv'));
    assert.equal(okRes.status, 200);
    assert.match(okRes.headers.get('link'), /\/infrastructure\/deal\/use-004-elpowertech-5mva-69kv/);
    const body = await okRes.text();
    assert.ok(body.includes('Utility Surplus Exchange'));
    assert.ok(!body.includes('never-leak@example.com'));

    const missRes = await seo.default(new Request('https://pegasuscapitalnetwork.com/infrastructure/deal/does-not-exist'));
    assert.equal(missRes.status, 404);
    assert.match(missRes.headers.get('x-robots-tag'), /noindex/);

    const badRes = await seo.default(new Request('https://pegasuscapitalnetwork.com/infrastructure/deal/..%2Fbad'));
    assert.equal(badRes.status, 404);
  } finally {
    globalThis.fetch = origFetch;
    if (origNetlify === undefined) delete globalThis.Netlify;
    else globalThis.Netlify = origNetlify;
  }
});

test('Entity Sitemap: sitemap-content.xml emits infra deals, feed posts, live deals & products and survives partial failures', async () => {
  const sitemapMod = await import('../netlify/functions/entity-sitemap.js');
  const handler = sitemapMod.default;
  const origFetch = globalThis.fetch;
  const origNetlify = globalThis.Netlify;
  let failProducts = false;

  globalThis.Netlify = {
    env: {
      get: (n) => ({ SUPABASE_URL: 'https://db.example.test', SUPABASE_PUBLISHABLE_KEY: 'pub-key' }[n] || ''),
    },
  };
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/rest/v1/infra_deal_monitor_public') {
      return Response.json([{ slug: 'use-004-elpowertech-5mva-69kv', last_verified_at: '2026-12-09T19:00:00Z' }]);
    }
    if (u.pathname === '/rest/v1/rpc/get_network_feed_v2') {
      return Response.json([{ id: '12345678-1234-1234-1234-1234567890ab', created_at: '2026-12-10T10:00:00Z' }]);
    }
    if (u.pathname === '/rest/v1/public_live_deals') {
      return Response.json([{ ref: 'a1b2c3d4', published_at: '2026-12-11T10:00:00Z' }]);
    }
    if (u.pathname === '/rest/v1/public_products') {
      if (failProducts) return new Response('boom', { status: 500 });
      return Response.json([{ slug: 'measured-decision-ai', created_at: '2026-12-01T10:00:00Z' }]);
    }
    return Response.json([]);
  };

  try {
    const idxRes = await handler(new Request('https://pegasuscapitalnetwork.com/sitemap-entities.xml'));
    assert.equal(idxRes.status, 200);
    const idxXml = await idxRes.text();
    assert.ok(idxXml.includes('https://pegasuscapitalnetwork.com/sitemap-content.xml'));

    const contentRes = await handler(new Request('https://pegasuscapitalnetwork.com/sitemap-content.xml'));
    assert.equal(contentRes.status, 200);
    const xml = await contentRes.text();
    assert.ok(xml.includes('https://pegasuscapitalnetwork.com/infrastructure/deal/use-004-elpowertech-5mva-69kv'));
    assert.ok(xml.includes('https://pegasuscapitalnetwork.com/feed/post/12345678-1234-1234-1234-1234567890ab'));
    assert.ok(xml.includes('https://pegasuscapitalnetwork.com/deals/a1b2c3d4'));
    assert.ok(xml.includes('https://pegasuscapitalnetwork.com/products/measured-decision-ai'));

    // Partial failure in products must not break sitemap-content.xml
    failProducts = true;
    const partialRes = await handler(new Request('https://pegasuscapitalnetwork.com/sitemap-content.xml'));
    assert.equal(partialRes.status, 200);
    const partialXml = await partialRes.text();
    assert.ok(partialXml.includes('/infrastructure/deal/use-004-elpowertech-5mva-69kv'));
    assert.ok(partialXml.includes('/deals/a1b2c3d4'));
  } finally {
    globalThis.fetch = origFetch;
    if (origNetlify === undefined) delete globalThis.Netlify;
    else globalThis.Netlify = origNetlify;
  }
});

test('Block C contracts: netlify.toml, sitemap.xml, llms.txt, infrastructure fixes, and surfaced built modules', async () => {
  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  assert.ok(toml.includes('[functions."weekly-infra-brief"]'));
  assert.ok(toml.includes('schedule = "0 16 * * 2"'));
  assert.ok(toml.includes('from = "/infrastructure/deal/*"'));
  assert.ok(toml.includes('to = "/.netlify/functions/infra-deal-seo-page?slug=:splat"'));
  assert.ok(toml.includes('from = "/featured"') && toml.includes('to = "/featured.html"'));
  assert.ok(toml.includes('from = "/advertise"'));
  assert.ok(toml.includes('from = "/sitemap-content.xml"'));
  assert.ok(!toml.includes('from = "https://pegasuslendersgroup.com/*"'), 'Stale PLG 301 redirect must be removed');
  assert.ok(!toml.includes('from = "https://www.pegasuslendersgroup.com/*"'), 'Stale www PLG 301 redirect must be removed');

  // Infrastructure 404 link fix & legacy listing canonical
  const infHtml = fs.readFileSync(path.join(ROOT, 'infrastructure.html'), 'utf8');
  assert.ok(!infHtml.includes('/directory/energy'), 'All 404 /directory/energy links must be fixed');
  assert.ok(infHtml.includes('/businesses/energy'));

  const listHtml = fs.readFileSync(path.join(ROOT, 'infrastructure-listing.html'), 'utf8');
  assert.ok(listHtml.includes('<link rel="canonical" href="https://pegasuscapitalnetwork.com/infrastructure">'));

  // Sitemap cleanup
  const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  for (const legacy of [
    '/lender-directory.html',
    '/real-estate-agents.html',
    '/mortgage-brokers.html',
    '/category-capital-providers.html',
    '/category-capital-seekers.html',
    '/category-real-estate-agents.html',
    '/category-rwa.html',
    '/agent-partnership.html',
    '/explore.html',
    '/partner-media-kit.html',
  ]) {
    assert.ok(!sitemap.includes(legacy), `sitemap.xml must not contain legacy URL ${legacy}`);
  }
  for (const canonical of [
    'https://pegasuscapitalnetwork.com/events',
    'https://pegasuscapitalnetwork.com/deals',
    'https://pegasuscapitalnetwork.com/media-kit',
    'https://pegasuscapitalnetwork.com/featured',
    'https://pegasuscapitalnetwork.com/inspections',
    'https://pegasuscapitalnetwork.com/awards/top-lenders-2025',
    'https://pegasuscapitalnetwork.com/for-realtors',
    'https://pegasuscapitalnetwork.com/claim',
  ]) {
    assert.ok(sitemap.includes(`<loc>${canonical}</loc>`), `sitemap.xml missing ${canonical}`);
  }

  // llms.txt refresh
  const llms = fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8');
  for (const needle of [
    '/inspections',
    '/infrastructure',
    '/calculators',
    '/deals',
    '/events',
    '/news',
    '/media-kit',
    '/featured',
    '/rankings',
    '/awards/top-lenders-2025',
    'https://pegasuslendersgroup.com',
  ]) {
    assert.ok(llms.includes(needle), `llms.txt missing ${needle}`);
  }

  // Surfaced built modules
  const dealroomJs = fs.readFileSync(path.join(ROOT, 'js', 'pegasus-dealroom.js'), 'utf8');
  assert.ok(dealroomJs.includes('/inspections?deal_room='));
  assert.ok(dealroomJs.includes('Book Draw Inspector'));
  assert.ok(!dealroomJs.includes('console.log('));

  const dashHtml = fs.readFileSync(path.join(ROOT, 'dashboard.html'), 'utf8');
  assert.ok(dashHtml.includes('/lender-inbox.html'));
  assert.ok(dashHtml.includes('/awards/top-lenders-2025'));
  assert.ok(dashHtml.includes('/featured'));
  assert.ok(dashHtml.includes('Featured Spotlight (Free)'));
  assert.ok(dashHtml.includes('/lend/'));

  const navGroups = JSON.parse(fs.readFileSync(path.join(ROOT, 'js', 'nav-groups.json'), 'utf8'));
  assert.equal(navGroups.length, 7);
  const mediaItems = navGroups[0][1];
  const mediaHrefs = mediaItems.map((x) => x[1]);
  const capitalHrefs = navGroups[1][1].map((x) => x[1]);
  assert.ok(mediaHrefs.includes('/featured'));
  assert.ok(mediaItems.some((x) => x[1] === '/featured' && /Featured Spotlight \(Free\)|Founding Spotlight/i.test(x[0])));
  assert.ok(capitalHrefs.includes('/awards/top-lenders-2025'));

  // Claimed vs unclaimed lender /lend/:slug surfacing in presence-seo-page.js
  const presSource = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'presence-seo-page.js'), 'utf8');
  const { default: presHandler } = await import('data:text/javascript;base64,' + Buffer.from(presSource).toString('base64'));
  const origFetch = globalThis.fetch;
  const origNetlify = globalThis.Netlify;
  let claimable = false;
  globalThis.Netlify = { env: { get: (n) => (n === 'SUPABASE_URL' ? 'https://db.example.test' : 'pub-key') } };
  globalThis.fetch = async (input) => {
    const u = new URL(input);
    if (u.pathname === '/presence.html') return new Response('<html><head><title>Profile</title></head><body></body></html>');
    if (u.pathname.endsWith('/get_presence_page_by_slug')) {
      return Response.json({
        access: 'full',
        presence: {
          name: 'Claimed Lender Co',
          slug: 'claimed-lender-co',
          presence_type: 'company',
          visibility: 'public_preview',
          status: 'active',
          short_description: 'Private lender.',
        },
      });
    }
    if (u.pathname.endsWith('/public_presence_previews')) return Response.json([{ is_claimable: claimable }]);
    if (u.pathname.endsWith('/public_business_directory')) {
      return Response.json([{ cat_slug: 'private-lenders', cat_label: 'Private Lenders', section_slug: 'capital', section_label: 'Capital', unclaimed: claimable }]);
    }
    if (u.pathname.endsWith('/public_business_discovery')) return Response.json([{}]);
    return Response.json(0);
  };
  try {
    const claimedRes = await presHandler(new Request('https://pegasuscapitalnetwork.com/business/claimed-lender-co'));
    const claimedHtml = await claimedRes.text();
    assert.ok(claimedHtml.includes('href="/lend/claimed-lender-co"'));
    assert.ok(claimedHtml.includes('Direct Deal Intake &amp; Event QR'));

    claimable = true;
    const unclaimedRes = await presHandler(new Request('https://pegasuscapitalnetwork.com/business/claimed-lender-co'));
    const unclaimedHtml = await unclaimedRes.text();
    assert.ok(!unclaimedHtml.includes('href="/lend/claimed-lender-co"'));
  } finally {
    globalThis.fetch = origFetch;
    if (origNetlify === undefined) delete globalThis.Netlify;
    else globalThis.Netlify = origNetlify;
  }
});
