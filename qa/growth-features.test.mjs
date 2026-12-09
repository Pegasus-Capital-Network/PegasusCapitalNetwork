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
