// ============================================================================
// PEGASUS — Priority 3 Growth Features Unit & Contract Tests
// Run: node --test qa/growth-features.test.mjs
// ============================================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { computeBenchmarks, benchmarksBlock } from '../netlify/functions/loan-landing.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function assertInlineScriptsParse(relFile) {
  const html = fs.readFileSync(path.join(ROOT, relFile), 'utf8');
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map(m => m[1])
    .filter(s => s.trim().length > 0 && !/^\s*\{[\s\S]*\}\s*$/.test(s));
  assert.ok(scripts.length > 0, `${relFile} should have inline scripts`);
  for (const code of scripts) {
    new Function(code);
  }
  return html;
}

test('3.1 Scenario Intake -> Match -> 1-Click Deal Room flow', () => {
  const html = assertInlineScriptsParse('scenario-intake.html');
  assert.ok(html.includes('window.__siLaunchDealRoom'));
  assert.ok(html.includes('si_dr_nda'));
  assert.ok(html.includes('si-match-chk'));
  assert.ok(html.includes('deal_room_id'));
  assert.ok(html.includes("initQs.get('type')") && html.includes("initQs.get('state')"));
});

test('3.2 Migration 119 (Visibility & ROI RPC) security & idempotency', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase', '119_visibility_roi_rpc.sql'), 'utf8');
  const noComments = sql.replace(/--[^\n]*/g, '');
  assert.match(sql, /create or replace function public\.get_my_visibility_roi/i);
  assert.match(sql, /security definer/i);
  assert.match(sql, /set search_path = public/i);
  assert.match(sql, /if uid is null then\s+raise exception 'not_authenticated'/i);
  assert.match(sql, /revoke all on function public\.get_my_visibility_roi\(int\) from public, anon/i);
  assert.match(sql, /grant execute on function public\.get_my_visibility_roi\(int\) to authenticated/i);
  assert.ok(!/grant\s+[^;]*\bto\s+[^;]*\banon\b/i.test(noComments), 'zero anon grants');
});

test('3.2 Dashboard ROI widget formatting, XSS safety, and dashboard wiring', () => {
  const code = fs.readFileSync(path.join(ROOT, 'js', 'dashboard-roi.js'), 'utf8');
  const sandbox = { window: {}, console };
  vm.runInNewContext(code, sandbox);
  const ROI = sandbox.window.PegDashboardROI;
  assert.ok(ROI && typeof ROI.mount === 'function');

  assert.equal(ROI.formatDelta(15, 10).label, '↑ +50% vs prior 7d');
  assert.equal(ROI.formatDelta(5, 10).label, '↓ -50% vs prior 7d');
  assert.equal(ROI.formatDelta(8, 0).label, '+8 in last 7d');
  assert.equal(ROI.formatDelta(0, 0).label, 'Building baseline');

  const html = ROI.renderCard({
    days: 30,
    profile_slug: 'alex-smith',
    profile_name: 'Alex <script>alert(1)</script>',
    profile_views: 42,
    presence_views: 120,
    total_views: 162,
    views_7d: 30,
    views_prev_7d: 20,
    owned_pages_count: 1,
    pages: [{ name: '<b>Apex Capital</b>', slug: 'apex-capital', presence_type: 'company', views_period: 120 }],
    referrers: [{ host: 'google.com', visits: 14 }],
    inbound_connections: 6,
    active_deal_rooms: 2,
    scenarios_submitted: 3,
  }, { tier: 'pro' });

  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('<b>Apex Capital</b>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('162'));
  assert.ok(html.includes('google.com (14)'));

  const dashHtml = fs.readFileSync(path.join(ROOT, 'dashboard.html'), 'utf8');
  assert.ok(dashHtml.includes('/js/dashboard-roi.js?v='));
  assert.ok(dashHtml.includes('id="ws-roi"'));
});

test('3.3 Homepage role-based quick-start switcher', () => {
  const html = assertInlineScriptsParse('index.html');
  assert.ok(html.includes('id="roleQuickStart"'));
  assert.ok(html.includes('data-role="borrower"'));
  assert.ok(html.includes('data-role="lender"'));
  assert.ok(html.includes('data-role="ai"'));
  assert.ok(html.includes('data-role="infra"'));
  assert.ok(html.includes('pegasus.homeRole'));
});

test('3.4 Live market benchmarks calculation and SEO rendering', () => {
  const lenders = [
    { lender: 'Lender A', max_ltv: 80, max_loan: 5000000, min_loan: 250000, rate_from: '8.75%' },
    { lender: 'Lender B', max_ltv: 75, max_loan: 10000000, min_loan: 500000, rate_from: '9.50%' },
    { lender: 'Lender C', max_ltv: 85, max_loan: 3000000, min_loan: 150000, rate_from: '10.25%' },
  ];
  const ticker = [
    { symbol: 'UST10Y', value: 5.0, as_of: '2026-12-06' },
    { symbol: 'SOFR', value: 3.93, as_of: '2026-12-06' },
    { symbol: 'PRIME', value: 7.0, as_of: '2026-12-06' },
    { symbol: 'PEG_RATE', value: 9.56, as_of: '2026-12-06' },
  ];

  const b = computeBenchmarks(lenders, ticker);
  assert.equal(b.minRate, 8.75);
  assert.equal(b.medRate, 9.5);
  assert.equal(b.maxRate, 10.25);
  assert.equal(b.medLtv, 80);
  assert.equal(b.maxLtv, 85);
  assert.equal(b.spreadBps, 450); // 9.50% - 5.00% = +450 bps
  assert.equal(b.asOf, '2026-12-06');

  const html = benchmarksBlock({ label: 'Bridge Loans', type: 'bridge' }, 'California', lenders, ticker);
  assert.ok(html.includes('Live Market Benchmarks'));
  assert.ok(html.includes('8.75%–10.25%'));
  assert.ok(html.includes('+450 bps vs 10Y UST'));
  assert.ok(html.includes('80% LTV'));
  assert.ok(html.includes('Updated 2026-12-06'));

  const fnSrc = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'loan-landing.js'), 'utf8');
  assert.ok(fnSrc.includes('/scenario-intake.html?type='));
  assert.ok(!fnSrc.includes('/lender-directory.html'));
});

test('Growth 1: PegAuth.safeNext & callbackUrl open-redirect protection', () => {
  const code = fs.readFileSync(path.join(ROOT, 'js', 'pegasus-auth.js'), 'utf8');
  const sandbox = {
    window: {
      PegSB: { ready: Promise.resolve(null) },
      PEG_CONFIG: { ALLOW_DEMO_FALLBACK: false },
      location: { origin: 'https://pegasuscapitalnetwork.com' },
    },
    location: { replace: () => {} },
    localStorage: { length: 0, key: () => null, removeItem: () => {} },
    setTimeout,
  };
  vm.runInNewContext(code, sandbox);
  const Auth = sandbox.window.PegAuth;
  assert.ok(Auth && typeof Auth.safeNext === 'function' && typeof Auth.callbackUrl === 'function');

  assert.equal(Auth.safeNext('/claim?presence=acme&auto=1'), '/claim?presence=acme&auto=1');
  assert.equal(Auth.safeNext('/claim-realtor?agent=jane-doe&auto=1'), '/claim-realtor?agent=jane-doe&auto=1');
  assert.equal(Auth.safeNext('/deal-room.html?id=123'), '/deal-room.html?id=123');

  // Open redirects and auth loops must be rejected
  assert.equal(Auth.safeNext('//evil.com/phish'), '');
  assert.equal(Auth.safeNext('https://evil.com/phish'), '');
  assert.equal(Auth.safeNext('/\\evil.com'), '');
  assert.equal(Auth.safeNext('javascript:alert(1)'), '');
  assert.equal(Auth.safeNext('/signin.html'), '');
  assert.equal(Auth.safeNext('/signup.html?next=/feed'), '');
  assert.equal(Auth.safeNext('/auth-callback.html'), '');
  assert.equal(Auth.safeNext('/'), '');
  assert.equal(Auth.safeNext('/index.html'), '');

  assert.equal(
    Auth.callbackUrl('/claim?presence=acme&auto=1'),
    'https://pegasuscapitalnetwork.com/auth-callback.html?next=%2Fclaim%3Fpresence%3Dacme%26auto%3D1'
  );
  assert.equal(
    Auth.callbackUrl('//evil.com'),
    'https://pegasuscapitalnetwork.com/auth-callback.html'
  );
});

test('Growth 1: Claim, Realtor Claim, Signup, Signin, and Auth Callback conversion contracts', () => {
  const claim = assertInlineScriptsParse('claim.html');
  assert.ok(claim.includes('id="cl-google"') && claim.includes('id="cl-apple"'));
  assert.ok(claim.includes('get_presence_views'));
  assert.ok(claim.includes('PegAuth.callbackUrl(autoBack)'));
  assert.ok(claim.includes('id="cl-role-chips"'));
  assert.ok(claim.includes('isAuto && instant'));

  const realtor = assertInlineScriptsParse('claim-realtor.html');
  assert.ok(realtor.includes('id="cl-google"') && realtor.includes('id="cl-apple"'));
  assert.ok(realtor.includes('PegAuth.callbackUrl(autoBack)'));
  assert.ok(!realtor.includes('agent_claim_'), 'realtor claim must use valid site_events names');
  assert.ok(realtor.includes("track('claim_view')") && realtor.includes("track('claim_done')"));

  const signup = assertInlineScriptsParse('signup.html');
  assert.ok(signup.includes('su-oauth-pri'));
  assert.ok(signup.includes('doMagicSignup'));
  assert.ok(signup.includes('PegAuth.signInWithGoogle({next:_nextDest})'));
  assert.ok(signup.includes('PegAuth.signInWithApple({next:_nextDest})'));
  assert.ok(signup.includes('next:_nextDest'));
  assert.ok(signup.includes('location.replace(_nextDest)'));

  const signin = assertInlineScriptsParse('signin.html');
  assert.ok(signin.includes('PegAuth.signInWithGoogle({next:_nextDest})'));
  assert.ok(signin.includes('PegAuth.signInWithApple({next:_nextDest})'));
  assert.ok(signin.includes('location.replace(_nextDest)'));

  const cb = assertInlineScriptsParse('auth-callback.html');
  assert.ok(cb.includes("_qs.get('next')"));
  assert.ok(cb.includes("_qs.get('claim')"));
  assert.ok(cb.includes('safeNextPath'));
});

test('Growth 2: Loan calculator math engine (DSCR, Fix & Flip, Bridge, Construction)', () => {
  const code = fs.readFileSync(path.join(ROOT, 'js', 'loan-calculators.js'), 'utf8');
  const sandbox = { window: {}, URLSearchParams };
  vm.runInNewContext(code, sandbox);
  const C = sandbox.window.PegCalc;
  assert.ok(C && typeof C.calcDSCR === 'function' && typeof C.buildScenarioUrl === 'function');

  // DSCR Rental
  const dscr = C.calcDSCR({
    propertyValue: 500000,
    ltvPct: 75,
    ratePct: 7.25,
    amort: '30yr_fixed',
    monthlyRent: 4500,
    annualTaxes: 5400,
    annualInsurance: 1800,
    monthlyHoa: 0,
  });
  assert.equal(dscr.loanAmount, 375000);
  assert.equal(dscr.ltvPct, 75);
  assert.ok(dscr.dscr > 1.35 && dscr.dscr < 1.55, `unexpected DSCR ${dscr.dscr}`);
  assert.equal(dscr.tier, 'strong');
  assert.ok(dscr.maxLoan125 > 375000);

  const dscrUrl = C.buildScenarioUrl('dscr', dscr, { state: 'FL', asset: 'SFR' });
  assert.ok(dscrUrl.startsWith('/scenario-intake.html?'));
  assert.ok(dscrUrl.includes('type=dscr_rental'));
  assert.ok(dscrUrl.includes('amount=375000'));
  assert.ok(dscrUrl.includes('state=FL'));

  // Fix & Flip
  const flip = C.calcFixFlip({
    purchasePrice: 350000,
    rehabBudget: 95000,
    arv: 585000,
    purchaseLtcPct: 85,
    rehabFundPct: 100,
    ratePct: 10.5,
    pointsPct: 2,
    holdMonths: 6,
    sellCostPct: 7,
  });
  assert.equal(flip.purchaseAdvance, 297500);
  assert.equal(flip.rehabHoldback, 95000);
  assert.equal(flip.totalLoan, 392500);
  assert.ok(flip.ltarvPct > 65 && flip.ltarvPct < 70);
  assert.equal(flip.tier, 'strong');
  assert.ok(flip.netProfit > 50000);

  // Bridge
  const br = C.calcBridge({
    asIsValue: 2000000,
    stabilizedValue: 2650000,
    ltvPct: 75,
    ratePct: 10,
    pointsPct: 1.5,
    termMonths: 12,
    reserveMonths: 3,
  });
  assert.equal(br.loanAmount, 1500000);
  assert.equal(br.monthlyIO, 12500);
  assert.equal(br.interestReserve, 37500);
  assert.equal(br.originationFee, 22500);
  assert.equal(br.netProceeds, 1440000);

  // Ground-Up Construction
  const con = C.calcConstruction({
    landValue: 450000,
    buildBudget: 1350000,
    completedValue: 2450000,
    ltcPct: 80,
    ratePct: 10.25,
    pointsPct: 1.75,
    buildMonths: 14,
    avgDrawPct: 55,
  });
  assert.equal(con.totalCost, 1800000);
  assert.equal(con.loanAmount, 1440000);
  assert.equal(con.borrowerEquity, 360000);
  assert.ok(con.completedLtvPct < 60);
  assert.equal(con.tier, 'strong');
});

test('Growth 2: Calculators SEO page, Scenario Intake prefill, and Request Terms CTAs', () => {
  const calcHtml = assertInlineScriptsParse('calculators.html');
  assert.ok(calcHtml.includes('/js/loan-calculators.js?v='));
  assert.ok(calcHtml.includes('data-calc="dscr"'));
  assert.ok(calcHtml.includes('data-calc="fix-and-flip"'));
  assert.ok(calcHtml.includes('data-calc="bridge"'));
  assert.ok(calcHtml.includes('data-calc="construction"'));
  assert.ok(calcHtml.includes('"@type": "WebApplication"'));

  const siHtml = assertInlineScriptsParse('scenario-intake.html');
  assert.ok(siHtml.includes("initQs.get('lender_name')"));
  assert.ok(siHtml.includes("initQs.get('amount')"));
  assert.ok(siHtml.includes("initQs.get('source')"));
  assert.ok(siHtml.includes('si-prefill-banner'));
  assert.ok(siHtml.includes('showInlineAuthGate'));
  assert.ok(!siHtml.includes("prompt('Enter your email"));

  const ldSrc = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'lenders-directory.js'), 'utf8');
  assert.ok(ldSrc.includes('Request terms (+4 similar)'));
  assert.ok(ldSrc.includes('/calculators'));

  const seoSrc = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'presence-seo-page.js'), 'utf8');
  assert.ok(seoSrc.includes('borrowerTermsCta'));
  assert.ok(seoSrc.includes('Request terms (+4 similar)'));

  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  for (const r of ['/calculators', '/calculators/dscr', '/calculators/fix-and-flip', '/calculators/bridge', '/calculators/construction']) {
    assert.ok(toml.includes(`from = "${r}"`), `netlify.toml missing ${r}`);
  }
  const sm = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  assert.ok(sm.includes('https://pegasuscapitalnetwork.com/calculators/dscr'));
});

test('Growth 3: outreach-sender templates use real 30d views, 1-click Google claim, and Live Deals / Calculator hooks', async () => {
  const mod = await import('../netlify/functions/outreach-sender.js');
  const buildEmail = mod._buildEmail || (mod.default && mod.default._buildEmail);
  assert.equal(typeof buildEmail, 'function');

  // 1. Viewed lender (direct mailbox) gets real view count in subject & opener + direct /claim + /deals
  const lenderMail = buildEmail(
    {
      token: 'tok-123',
      email: 'alex@apexcapital.com',
      full_name: 'Alex Morgan',
      company: 'Apex Capital',
      state: 'United States',
      source: 'global_2026_10',
      metadata: {
        mailbox: 'direct',
        first_name: 'Alex',
        cat_label: 'Private Lender',
        presence_slug: 'apex-capital',
        source_domain: 'apexcapital.com',
      },
    },
    { views: 24, perkSpots: 42, liveDeals: 5 }
  );
  assert.match(lenderMail.subject, /24 views in the last 30 days/);
  assert.match(lenderMail.text, /viewed 24 times in the last 30 days/);
  assert.match(lenderMail.text, /\/claim\?presence=apex-capital/);
  assert.match(lenderMail.text, /1 click with Google/);
  assert.match(lenderMail.text, /\/deals\?/);
  assert.match(lenderMail.text, /42 spots left/);
  assert.match(lenderMail.text, /\/yes\?t=tok-123/);

  // 2. Developer / non-lender gets free calculators hook instead of lender deals hook
  const devMail = buildEmail(
    {
      token: 'tok-456',
      email: 'info@skylinebuild.com',
      full_name: 'Jordan Lee',
      company: 'Skyline Builders',
      state: 'United States',
      source: 'global_2026_10',
      metadata: {
        mailbox: 'shared',
        cat_label: 'Real Estate Developer',
        presence_slug: 'skyline-builders',
        source_domain: 'skylinebuild.com',
      },
    },
    { views: 0, perkSpots: 42 }
  );
  assert.match(devMail.text, /\/calculators\?/);
  assert.match(devMail.text, /\/claim\?presence=skyline-builders/);
  assert.ok(!devMail.text.includes('/yes?t='), 'shared mailbox never gets personal /yes link');

  // 3. HMDA 2025 Award honoree gets badge + 30d views + 1-click Google claim + Live Deals
  const awardMail = buildEmail(
    {
      token: 'tok-789',
      email: 'ceo@primebank.com',
      full_name: 'Sam Patel',
      company: 'Prime Bank',
      source: 'award_2026_10',
      metadata: {
        mailbox: 'direct',
        presence_slug: 'prime-bank',
        award: {
          rank: 18,
          volume_usd: 4200000000,
          count: 9100,
          labels: ['Top 100 U.S. Mortgage Lenders 2025 (#18)'],
          verify_domain: 'primebank.com',
        },
      },
    },
    { views: 15, perkSpots: 40 }
  );
  assert.match(awardMail.subject, /Top Lenders 2025 \(#18\)/);
  assert.match(awardMail.text, /viewed 15 times in the last 30 days/);
  assert.match(awardMail.text, /\/awards\/top-lenders-2025\/prime-bank/);
  assert.match(awardMail.text, /1 click with Google/);
  assert.match(awardMail.text, /\/deals\?/);

  // 4. Realtor gets 1-click Google/Apple claim + investor calculators link
  const realtorMail = buildEmail({
    token: 'tok-999',
    email: 'jane@realty.com',
    full_name: 'Jane Doe',
    source: 'realtor_2026_11',
    metadata: { kind: 'realtor', agent_slug: 'jane-doe' },
  });
  assert.match(realtorMail.text, /\/claim-realtor\?agent=jane-doe/);
  assert.match(realtorMail.text, /1-click Google, Apple/);
  assert.match(realtorMail.text, /\/calculators\?/);
});

test('Growth 3b: YouTube Pegasus News Atom parser, channel merge, /news page, and homepage pulse wiring', async () => {
  const {
    parseYouTubeFeed,
    parseChannelVideosHtml,
    mergeVideoSources,
    selectFeaturedVideo,
  } = await import('../netlify/functions/youtube-news.js');
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed>
    <entry>
      <yt:videoId>Q_t_FSFeIb4</yt:videoId>
      <title>Quick Short Promo</title>
      <link rel="alternate" href="https://www.youtube.com/shorts/Q_t_FSFeIb4"/>
      <published>2026-12-17T00:05:35+00:00</published>
    </entry>
    <entry>
      <yt:videoId>Vpek_I8oKKY</yt:videoId>
      <title>Can AI Tell What Was Actually Built? &amp; More | Pegasus News</title>
      <link rel="alternate" href="https://www.youtube.com/watch?v=Vpek_I8oKKY"/>
      <published>2026-12-08T20:14:48+00:00</published>
      <media:description>AI vs real estate verification briefing.</media:description>
    </entry>
    <entry>
      <yt:videoId>8AygdewhdvA</yt:videoId>
      <title>Why Data Centers Need Power Before They Need Servers</title>
      <link rel="alternate" href="https://www.youtube.com/shorts/8AygdewhdvA"/>
      <published>2026-12-07T21:00:02+00:00</published>
    </entry>
  </feed>`;
  const vids = parseYouTubeFeed(sampleXml, 10);
  assert.equal(vids.length, 3);
  assert.equal(vids[0].is_short, true);
  assert.equal(vids[1].id, 'Vpek_I8oKKY');
  assert.equal(vids[1].title, 'Can AI Tell What Was Actually Built? & More | Pegasus News');
  assert.equal(vids[1].is_news, true);
  assert.equal(vids[1].is_short, false);
  assert.equal(vids[1].thumb, 'https://i.ytimg.com/vi/Vpek_I8oKKY/hqdefault.jpg');
  assert.equal(vids[2].is_news, false);

  const sampleChannelHtml = `<script>var ytInitialData = ${JSON.stringify({
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                richGridRenderer: {
                  contents: [
                    {
                      richItemRenderer: {
                        content: {
                          lockupViewModel: {
                            contentId: 'Vpek_I8oKKY',
                            metadata: {
                              lockupMetadataViewModel: {
                                title: { content: 'Can AI Tell What Was Actually Built? & More | Pegasus News' },
                                metadata: {
                                  contentMetadataViewModel: {
                                    metadataRows: [{ metadataParts: [{ text: { content: '8d ago' } }] }],
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                    {
                      richItemRenderer: {
                        content: {
                          lockupViewModel: {
                            contentId: 'CB6uA4IAHH4',
                            metadata: {
                              lockupMetadataViewModel: {
                                title: { content: 'Jeff Bezos Says Build More Homes. Why Is It So Hard? | Pegasus News' },
                                metadata: {
                                  contentMetadataViewModel: {
                                    metadataRows: [{ metadataParts: [{ text: { content: '13d ago' } }] }],
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  })};</script>`;
  const chVids = parseChannelVideosHtml(sampleChannelHtml, 10);
  assert.equal(chVids.length, 2);
  assert.equal(chVids[1].id, 'CB6uA4IAHH4');
  assert.equal(chVids[1].published_text, '13d ago');
  assert.equal(chVids[1].is_news, true);

  const merged = mergeVideoSources(vids, chVids, 10);
  assert.equal(merged.length, 4, 'older full episode from channel /videos should be merged in');
  assert.equal(merged[1].published, '2026-12-08T20:14:48+00:00', 'RSS exact timestamp preserved on overlap');
  assert.equal(merged[3].id, 'CB6uA4IAHH4');

  const featured = selectFeaturedVideo(merged);
  assert.equal(featured.id, 'Vpek_I8oKKY', 'featured video prefers full Pegasus News briefing over newest Short');

  const newsHtml = assertInlineScriptsParse('news.html');
  assert.ok(newsHtml.includes('/.netlify/functions/youtube-news'));
  assert.ok(newsHtml.includes('https://www.youtube.com/embed/'));
  assert.ok(newsHtml.includes('pn-refresh-btn'));
  assert.ok(newsHtml.includes('data-filter="news"'));

  const homeHtml = assertInlineScriptsParse('index.html');
  assert.ok(homeHtml.includes('/.netlify/functions/youtube-news?limit=4'));
  assert.ok(homeHtml.includes('href="/news"'));

  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  assert.ok(toml.includes('from = "/news"'));
  const sm = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  assert.ok(sm.includes('https://pegasuscapitalnetwork.com/news'));
});

test('Construction Inspections & Draw Management: SQL security, API validation, and UI contracts', async () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase', '120_construction_inspections.sql'), 'utf8');
  assert.match(sql, /create or replace function public\.inspections_touch_updated_at/i);
  assert.match(sql, /alter table public\.construction_inspectors enable row level security/i);
  assert.match(sql, /alter table public\.inspection_requests enable row level security/i);
  assert.match(sql, /revoke all on public\.construction_inspectors from anon, authenticated/i);
  assert.match(sql, /revoke all on public\.inspection_requests from anon, authenticated/i);
  assert.match(sql, /create or replace function public\.search_construction_inspectors/i);
  const returnsBlock = sql.match(/create or replace function public\.search_construction_inspectors[\s\S]*?returns table\s*\(([\s\S]*?)\)/i);
  assert.ok(returnsBlock && !returnsBlock[1].includes('contact_email'), 'public search RPC must never return private contact_email');

  const api = await import('../netlify/functions/inspection-api.js');
  // Haversine sanity: Redondo Beach 90277 -> Beverly Hills 90210 is ~16 miles
  const dist = api.haversineMiles(33.83, -118.38, 34.09, -118.41);
  assert.ok(dist > 14 && dist < 22, `unexpected distance ${dist}`);

  // Honeypot rejection
  assert.equal(api.sanitizeInspectorInput({ website_hp: 'bot.com', full_name: 'Bot', contact_email: 'b@b.com', base_zip: '90277' }).error, 'spam_detected');
  assert.equal(api.sanitizeRequestInput({ website_hp: 'bot.com', requester_name: 'Bot', requester_email: 'b@b.com', property_zip: '90277' }).error, 'spam_detected');

  // Valid inspector profile (modeled after JR Roberts real use-case)
  const ins = api.sanitizeInspectorInput({
    full_name: 'JR Roberts',
    contact_email: 'jr@example.com',
    base_zip: '90277',
    service_area: 'South Bay & Greater Los Angeles',
    fee_per_draw_usd: '175',
    turnaround_hours: '24',
    available_7_days: true,
    independent_pledge: true,
    specialties: ['fix_flip_draws', 'rehab_progress'],
  });
  assert.ok(ins.data && !ins.error);
  assert.equal(ins.data.fee_per_draw_usd, 175);
  assert.equal(ins.data.turnaround_hours, 24);
  assert.equal(ins.data.available_7_days, true);
  assert.equal(ins.data.independent_pledge, true);

  // XSS escaping helper
  assert.equal(api.escHtml('<script>"x"</script>'), '&lt;script&gt;&quot;x&quot;&lt;/script&gt;');

  // Method not allowed on PUT
  const putRes = await api.default(new Request('https://pegasuscapitalnetwork.com/.netlify/functions/inspection-api', { method: 'PUT' }));
  assert.equal(putRes.status, 405);

  const html = assertInlineScriptsParse('inspections.html');
  assert.ok(html.includes('/.netlify/functions/inspection-api'));
  assert.ok(html.includes('Independent / Conflict-Free Pledge'));
  assert.ok(html.includes('id="ci-list-form"'));
  assert.ok(html.includes('id="ci-req-form"'));

  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  assert.ok(toml.includes('from = "/inspections"'));
  const sm = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  assert.ok(sm.includes('https://pegasuscapitalnetwork.com/inspections'));

  // Inspector outreach template test
  const outMod = await import('../netlify/functions/outreach-sender.js');
  const buildEmail = outMod._buildEmail || (outMod.default && outMod.default._buildEmail);
  const insMail = buildEmail(
    {
      token: 'tok-ins-1',
      email: 'service@uniteddrawinspections.com',
      company: 'United Draw Inspections',
      state: 'CA',
      source: 'inspector_2026_12',
      metadata: { kind: 'inspector', source_domain: 'uniteddrawinspections.com' },
    },
    { inspectorSpots: 49 }
  );
  assert.match(insMail.subject, /United Draw Inspections — Founding Inspector listing/);
  assert.match(insMail.text, /49 of 50 Founding spots remaining/);
  assert.match(insMail.text, /\/inspections\?.*#list/);
  assert.match(insMail.text, /Unsubscribe:/);
});

test('Infrastructure Deal Monitor: schema security, provenance separation, API & UI contracts', async () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase', '121_infrastructure_deal_monitor.sql'), 'utf8');
  assert.ok(sql.includes('create table if not exists public.infra_deal_monitor'));
  assert.ok(sql.includes('create table if not exists public.infra_deal_inquiries'));
  assert.ok(sql.includes('enable row level security'));
  assert.ok(sql.includes('infra_dm_touch_updated_at'), 'must define dedicated updated_at trigger');
  assert.ok(!/execute\s+(function|procedure)\s+public\.touch_updated_at/i.test(sql), 'must not depend on missing public.touch_updated_at()');
  assert.ok(sql.includes("'equipment_for_sale'"));
  assert.ok(sql.includes("'equipment_wanted'"));
  assert.ok(sql.includes("'powered_land'"));
  assert.ok(sql.includes("'projects_opportunities'"));
  assert.ok(sql.includes("'owner_verified', 'public_finding'"));
  assert.ok(sql.includes('create or replace view public.infra_deal_monitor_public'));
  // Ensure view does not expose private contact_email
  const viewSql = sql.slice(sql.indexOf('create or replace view public.infra_deal_monitor_public'));
  const viewSelect = viewSql.slice(0, viewSql.indexOf('from public.infra_deal_monitor'));
  assert.ok(!viewSelect.includes('contact_email'), 'public view must not select contact_email');

  const api = await import('../netlify/functions/infrastructure-monitor.js');

  // Strict PII stripping & provenance disclaimer
  const pubCard = api.stripPrivateDealFields({
    id: '11111111-1111-1111-1111-111111111111',
    slug: 'use-004',
    deal_track: 'equipment_for_sale',
    origin_type: 'public_finding',
    verification_status: 'verified_public',
    title: '(3) New 5 MVA Transformers',
    source_name: 'Utility Surplus Exchange',
    source_url: 'https://utilitysurplusexchange.com/buyers-list/15-mva-substation-transformer-6/',
    contact_email: 'secret@example.com',
    created_by_user_id: 'uid-secret',
  });
  assert.equal('contact_email' in pubCard, false, 'contact_email must be stripped');
  assert.equal('created_by_user_id' in pubCard, false, 'created_by_user_id must be stripped');
  assert.match(pubCard.ownership_disclaimer, /NOT Pegasus-owned inventory/i);
  assert.match(pubCard.ownership_disclaimer, /Utility Surplus Exchange/);

  const ownerCard = api.mapLegacyListingToMonitorDeal({
    id: '22222222-2222-2222-2222-222222222222',
    slug: 'owner-powered-land',
    category: 'powered_land',
    title: '40 MW Powered Land',
    mw_capacity: 40,
    contact_email: 'owner@example.com',
    created_at: '2026-12-07T01:53:41Z',
  });
  assert.equal(ownerCard.origin_type, 'owner_verified');
  assert.equal(ownerCard.verification_status, 'owner_verified');
  assert.equal(ownerCard.deal_track, 'powered_land');
  assert.equal('contact_email' in ownerCard, false);
  assert.match(ownerCard.ownership_disclaimer, /Owner-verified/i);

  // Sanitization & anti-spam & no auto-publish
  assert.equal(api.sanitizeInquiryInput({ website_hp: 'bot' }).error, 'spam_detected');
  assert.ok(api.sanitizeInquiryInput({ deal_title: 'X', requester_name: 'A', requester_email: 'bad' }).error);
  const okInq = api.sanitizeInquiryInput({
    deal_title: 'Grand Tower Energy Center',
    requester_name: 'Anatoliy',
    requester_email: 'buyer@example.com',
    inquiry_type: 'request_verification',
    message: 'Need utility reservation confirmation.',
  });
  assert.ok(okInq.data && !okInq.error);
  assert.equal(okInq.data.inquiry_type, 'request_verification');

  const okSub = api.sanitizeOwnerDealInput({
    deal_track: 'equipment_wanted',
    origin_type: 'owner_verified',
    title: 'Seeking 2x 25 MVA 138kV Transformers for Texas Site',
    model_specs: '138kV/13.8kV ONAN/ONAF',
    quantity: '2 units',
    price_label: '$2.4M budget',
    contact_name: 'Jordan Lee',
    contact_email: 'jordan@example.com',
  });
  assert.ok(okSub.data && !okSub.error);
  assert.equal(okSub.data.is_active, false, 'submissions must never auto-publish');
  assert.equal(okSub.data.verification_status, 'needs_verification');

  const putRes = await api.default(new Request('https://pegasuscapitalnetwork.com/api/infrastructure-monitor', { method: 'PUT' }));
  assert.equal(putRes.status, 405);

  // UI inline script syntax & key Deal Monitor contracts
  const infHtml = assertInlineScriptsParse('infrastructure.html');
  assert.ok(infHtml.includes('/api/infrastructure-monitor'));
  assert.ok(infHtml.includes('id="dmTiles"'));
  assert.ok(infHtml.includes('id="dmTableWrap"'));
  assert.ok(infHtml.includes('id="dmDrawerBg"'));
  assert.ok(infHtml.includes('function openDrawer'));
  assert.ok(infHtml.includes('Equipment for Sale'));
  assert.ok(infHtml.includes('Equipment Wanted'));
  assert.ok(infHtml.includes('Powered Land'));
  assert.ok(infHtml.includes('Projects & Opportunities'));
  assert.ok(infHtml.includes('Public Market Finding'));
  assert.ok(infHtml.includes('Owner-Verified'));
  assert.ok(infHtml.includes('Not Pegasus Inventory'));
  assert.ok(infHtml.includes('/u/jimmy-hayes'));
  assert.ok(!infHtml.includes('console.log('));

  // Featured house placements must NOT leak into unrelated sections (e.g. M&A / Energy)
  const pdSrc = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'public-directory.js'), 'utf8');
  assert.ok(pdSrc.includes('if(p.section_slug) return p.section_slug===activeSection;'), 'featured house listings must be scoped to their matching section');

  // Streamlined 7-group top navigation (Media leads with Feed/News/Events/Media Kit; Capital owns Lenders)
  const navGroups = JSON.parse(fs.readFileSync(path.join(ROOT, 'js', 'nav-groups.json'), 'utf8'));
  const topNames = navGroups.map((g) => g[0]);
  assert.deepEqual(topNames, ['Media', 'Capital', 'Directory', 'Infrastructure', 'AI', 'Private', 'Learn']);
  const mediaLinks = navGroups[0][1].map((x) => x[1]);
  assert.ok(mediaLinks.includes('/feed') && mediaLinks.includes('/news') && mediaLinks.includes('/media-kit'));
  const capitalLinks = navGroups[1][1].map((x) => x[1]);
  assert.ok(capitalLinks.includes('/lenders') && capitalLinks.includes('/find-a-lender') && capitalLinks.includes('/calculators'));

  const subHtml = assertInlineScriptsParse('infrastructure-submit.html');
  assert.ok(subHtml.includes('/api/infrastructure-monitor'));
  assert.ok(subHtml.includes('equipment_for_sale'));
  assert.ok(subHtml.includes('equipment_wanted'));
  assert.ok(subHtml.includes('powered_land'));
  assert.ok(subHtml.includes('projects_opportunities'));
  assert.ok(!subHtml.includes('console.log('));

  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  assert.ok(toml.includes('from = "/api/infrastructure-monitor"'));
});

test('Daily Feed Curator: RSS parsing, AI startup scoring, dedup key preservation, and attribution formatting', async () => {
  const cur = await import('../netlify/functions/daily-feed-curator.js');

  assert.notEqual(
    cur.normalizeKey('https://pegasuscapitalnetwork.com/infrastructure/deal/deal-a'),
    cur.normalizeKey('https://pegasuscapitalnetwork.com/infrastructure/deal/deal-b')
  );
  assert.notEqual(
    cur.normalizeKey('https://pegasuscapitalnetwork.com/infrastructure#deal=deal-a'),
    cur.normalizeKey('https://pegasuscapitalnetwork.com/infrastructure#deal=deal-b')
  );

  const xml = `
    <rss><channel>
      <item>
        <title><![CDATA[Former X product chief launches AI startup Foil with $12M seed]]></title>
        <link>https://techcrunch.com/2026/12/09/foil-ai-startup/</link>
        <description><![CDATA[<p>Foil builds <b>trust infrastructure</b> for enterprise AI &amp; agents.</p>]]></description>
        <pubDate>Wed, 09 Dec 2026 15:00:00 +0000</pubDate>
      </item>
      <item>
        <title>Podcast: Casual chat about phones</title>
        <link>https://techcrunch.com/2026/12/09/podcast-phones/</link>
        <description>General podcast episode.</description>
        <pubDate>Wed, 09 Dec 2026 14:00:00 +0000</pubDate>
      </item>
    </channel></rss>`;
  const items = cur.parseRssItems(xml, 'TechCrunch AI');
  assert.equal(items.length, 2);
  assert.equal(items[0].published_at, '2026-12-09');
  assert.ok(!items[0].summary.includes('<b>'));
  assert.ok(items[0].summary.includes('AI & agents'));

  const picked = cur.pickFreshAiStartup(items, new Set(), new Set());
  assert.equal(picked.link, 'https://techcrunch.com/2026/12/09/foil-ai-startup/');

  const pickedAgain = cur.pickFreshAiStartup(items, new Set([cur.normalizeKey(picked.link)]), new Set());
  assert.equal(pickedAgain, null);

  const dealPost = cur.formatInfraDealPost({
    slug: 'svdisposition-auction-905-evapco-dynapower-ny',
    deal_track: 'equipment_for_sale',
    origin_type: 'public_finding',
    title: 'Live Auction #905: Evapco + Dynapower',
    location: 'Guilderland, NY',
    quantity: '6 towers + 49 inverters',
    deadline_at: '2026-12-10 10:00 PT',
    source_name: 'Silicon Valley Disposition',
    last_verified_at: '2026-12-09T19:00:00-08:00',
  });
  assert.equal(dealPost.signal_type, 'deal');
  assert.equal(dealPost.link_url, 'https://pegasuscapitalnetwork.com/infrastructure/deal/svdisposition-auction-905-evapco-dynapower-ny');
  assert.match(dealPost.content, /NOT Pegasus-owned inventory/i);
  assert.match(dealPost.content, /Silicon Valley Disposition/);

  const aiPost = cur.formatAiStartupPost(picked);
  assert.equal(aiPost.signal_type, 'market_view');
  assert.match(aiPost.title, /^AI Startup Watch:/);
  assert.ok(aiPost.content.includes('/ai-directory.html'));

  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  assert.ok(toml.includes('[functions."daily-feed-curator"]'));
  assert.ok(toml.includes('schedule = "0 17 * * *"'));
});

test('Growth Power Pack: styled Meta consent, live Media Kit, Deal Alerts, Reverse Matcher & PDF Deal Brief', () => {
  // 1. Styled Meta consent banner with Accept/Decline + localStorage persistence + cache bust
  const metaJs = fs.readFileSync(path.join(ROOT, 'js', 'meta-homepage.js'), 'utf8');
  new Function(metaJs);
  assert.ok(metaJs.includes("makeBtn('Accept', true"));
  assert.ok(metaJs.includes("makeBtn('Decline', false"));
  assert.ok(metaJs.includes('pegasus.meta_consent'));
  assert.ok(!metaJs.includes('console.log('));
  const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(idxHtml.includes('/js/meta-homepage.js?v=20261209b'));

  // 2. Live Media & Conference Partner Kit (/media-kit)
  const mkHtml = assertInlineScriptsParse('partner-media-kit.html');
  assert.ok(mkHtml.includes('Media &amp; Conference Partnerships'));
  assert.ok(mkHtml.includes("action: 'partner_inquiry'"));
  assert.ok(mkHtml.includes('id="mkPrintBtn"'));
  assert.ok(!mkHtml.includes('console.log('));
  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  assert.ok(toml.includes('from = "/media-kit"'));

  // 3. Infrastructure Deal Monitor upgrades: Weekly Deal Alert, Reverse Matcher, PDF Deal Brief
  const infHtml = assertInlineScriptsParse('infrastructure.html');
  assert.ok(infHtml.includes('id="dmAlertForm"'));
  assert.ok(infHtml.includes("action: 'subscribe_alerts'"));
  assert.ok(infHtml.includes('id="dmMatcher"'));
  assert.ok(infHtml.includes('id="rmRunBtn"'));
  assert.ok(infHtml.includes('function exportDealBriefPdf'));
  assert.ok(infHtml.includes('Export Deal Brief (PDF)'));

  // 4. API handles subscribe_alerts & partner_inquiry cleanly
  const apiSrc = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'infrastructure-monitor.js'), 'utf8');
  assert.ok(apiSrc.includes("action === 'subscribe_alerts'"));
  assert.ok(apiSrc.includes("action === 'partner_inquiry'"));

  // 5. Standalone visual Events & Expos Showcase (/events)
  const evHtml = assertInlineScriptsParse('events.html');
  assert.ok(evHtml.includes('Events &amp; Expos'));
  assert.ok(evHtml.includes('function downloadIcs'));
  assert.ok(evHtml.includes('/media-kit'));
  assert.ok(!evHtml.includes('console.log('));
  assert.ok(toml.includes('to = "/events.html"'));
});
