import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import franchisesHandler, {
  calculateSbaEstimate,
  sanitizePublicListing,
  validateListingSubmission,
  validateInquiry,
  _resetRateLimiterForTest,
} from '../netlify/functions/franchises-api.js';
import { renderFranchiseDealHtml, cleanSlug } from '../netlify/functions/franchise-deal-seo-page.js';

const ROOT = path.resolve(import.meta.dirname, '..');

test('calculateSbaEstimate computes down payment, loan amount, monthly payment, and DSCR accurately', () => {
  const est = calculateSbaEstimate(500000, {
    downPct: 15,
    annualRatePct: 9.75,
    termYears: 10,
    cashFlowSdeUsd: 165000,
  });
  assert.equal(est.down_payment_usd, 75000);
  assert.equal(est.loan_amount_usd, 425000);
  assert.ok(est.monthly_payment_usd > 5000 && est.monthly_payment_usd < 6000);
  assert.ok(est.dscr > 2.0 && est.dscr < 3.0);
  assert.equal(calculateSbaEstimate(0), null);
});

test('sanitizePublicListing strips private PII and masks franchise_brand when confidential', () => {
  const blind = sanitizePublicListing({
    id: 'abc',
    slug: 'blind-qsr-ca',
    listing_track: 'franchise_resale',
    origin_type: 'owner_or_broker_direct',
    is_confidential: true,
    title: 'Established QSR Franchise — Orange County, CA',
    franchise_brand: 'Secret Burger Co',
    state: 'ca',
    asking_price_usd: 450000,
    contact_email: 'owner@secret.com',
    contact_phone: '555-111-2222',
    private_address_notes: '123 Main St',
    created_by_user_id: 'user-999',
  });
  assert.equal(blind.franchise_brand, null);
  assert.equal(blind.state, 'CA');
  assert.equal('contact_email' in blind, false);
  assert.equal('contact_phone' in blind, false);
  assert.equal('private_address_notes' in blind, false);
  assert.equal('created_by_user_id' in blind, false);
  assert.ok(blind.sba_estimate && blind.sba_estimate.loan_amount_usd > 0);
});

test('validateListingSubmission enforces required fields and queues direct listings as pending review', () => {
  assert.equal(validateListingSubmission({ title: 'Hi' }).ok, false);
  const ok = validateListingSubmission({
    title: 'Profitable Home Services Franchise — Miami, FL',
    listing_track: 'franchise_resale',
    poster_role: 'business_broker',
    state: 'fl',
    asking_price_usd: 320000,
    contact_name: 'Jane Broker',
    contact_email: 'jane@broker.example',
    is_confidential: true,
    co_broker_open: true,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.record.is_active, false);
  assert.equal(ok.record.origin_type, 'owner_or_broker_direct');
  assert.equal(ok.record.verification_status, 'needs_verification');
  assert.equal(ok.record.state, 'FL');
  assert.equal(ok.record.co_broker_open, true);
});

test('validateInquiry accepts financing pre-qual and buyer alert subscriptions cleanly', () => {
  const alert = validateInquiry({
    inquiry_type: 'alert_subscribe',
    email: 'buyer@example.com',
    target_states: 'CA, FL, TX',
  });
  assert.equal(alert.ok, true);
  assert.equal(alert.record.listing_slug, 'weekly-franchise-alert');

  const bad = validateInquiry({ inquiry_type: 'financing_prequal', full_name: 'Bob', email: 'not-an-email' });
  assert.equal(bad.ok, false);
});

test('franchises-api honeypot returns 200 without hitting Supabase and rate limits excessive POSTs', async () => {
  _resetRateLimiterForTest();
  const hpReq = new Request('https://pegasuscapitalnetwork.com/api/franchises-for-sale', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.7' },
    body: JSON.stringify({ action: 'inquire', website_hp: 'spam-bot' }),
  });
  const hpRes = await franchisesHandler(hpReq);
  assert.equal(hpRes.status, 200);

  let lastStatus = 200;
  for (let i = 0; i < 16; i++) {
    const r = await franchisesHandler(new Request('https://pegasuscapitalnetwork.com/api/franchises-for-sale', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.99' },
      body: JSON.stringify({ action: 'inquire', email: 'bad' }),
    }));
    lastStatus = r.status;
  }
  assert.equal(lastStatus, 429);
  _resetRateLimiterForTest();
});

test('franchise-deal-seo-page renders clean canonical, JSON-LD, XSS escaping, and zero-commission notice', () => {
  assert.equal(cleanSlug('music-go-round-stockton-ca-69122'), 'music-go-round-stockton-ca-69122');
  assert.equal(cleanSlug('../etc/passwd'), '');
  const html = renderFranchiseDealHtml({
    slug: 'music-go-round-stockton-ca-69122',
    listing_track: 'franchise_resale',
    origin_type: 'public_finding',
    is_confidential: false,
    title: 'Music Go Round <script>alert(1)</script> — Stockton, CA',
    summary: 'Established musical instrument franchise.',
    franchise_brand: 'Music Go Round',
    city: 'Stockton',
    state: 'CA',
    asking_price_usd: 150000,
    gross_revenue_usd: 1170431,
    source_name: 'FranchiseRESALES.com',
    source_url: 'https://www.franchiseresales.com/listing/music-go-round-stockton-69122/',
  });
  assert.ok(html.includes('rel="canonical" href="https://pegasuscapitalnetwork.com/franchises-for-sale/deal/music-go-round-stockton-ca-69122"'));
  assert.ok(html.includes('application/ld+json'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(/does not charge brokerage or success fees/i.test(html));
});

test('franchises-for-sale.html and routing enforce zero-commission disclosure and nav wiring', () => {
  const html = fs.readFileSync(path.join(ROOT, 'franchises-for-sale.html'), 'utf8');
  assert.ok(/Zero Platform Commissions/i.test(html));
  assert.ok(/zero brokerage or success fees/i.test(html));
  assert.ok(!/console\.log\(/.test(html));
  assert.ok(html.includes('/api/franchises-for-sale'));

  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  assert.ok(toml.includes('from = "/franchises-for-sale"'));
  assert.ok(toml.includes('from = "/franchises-for-sale/deal/*"'));
  assert.ok(toml.includes('from = "/api/franchises-for-sale"'));

  const nav = fs.readFileSync(path.join(ROOT, 'js/nav-groups.json'), 'utf8');
  assert.ok(nav.includes('/franchises-for-sale'));
  assert.ok(!nav.includes('Invest in Loans'));
});

test('outreach-sender builds compliant franchise_broker and franchise_consultant templates', async () => {
  const mod = await import('../netlify/functions/outreach-sender.js');
  const buildEmail = mod.default?._buildEmail || mod._buildEmail;
  assert.equal(typeof buildEmail, 'function');

  const brokerMail = buildEmail({
    email: 'saba.safiari@fcbb.com',
    full_name: 'Saba Safiari',
    company: 'First Choice Business Brokers',
    state: 'CA',
    source: 'franchise_broker_2026_12',
    token: 'tok123',
    metadata: {
      kind: 'franchise_broker',
      mailbox: 'direct',
      first_name: 'Saba',
      state_code: 'CA',
      source_domain: 'fcbb.com',
    },
  });
  assert.ok(brokerMail.subject.includes('CA'));
  assert.ok(brokerMail.text.startsWith('Hi Saba,'));
  assert.ok(brokerMail.text.includes('zero platform brokerage or success fees'));
  assert.ok(brokerMail.text.includes('/franchises-for-sale?utm_source=email'));
  assert.ok(brokerMail.text.includes('Unsubscribe: https://pegasuscapitalnetwork.com/unsubscribe?t=tok123'));

  const consMail = buildEmail({
    email: 'todd@launchpointfc.com',
    full_name: 'Todd',
    company: 'LaunchPoint Franchise Consulting',
    state: 'TX',
    source: 'franchise_broker_2026_12',
    token: 'tok456',
    metadata: {
      kind: 'franchise_consultant',
      mailbox: 'direct',
      first_name: 'Todd',
      state_code: 'TX',
      source_domain: 'launchpointfc.com',
    },
  });
  assert.ok(consMail.subject.includes('SBA financing'));
  assert.ok(consMail.text.startsWith('Hi Todd,'));
  assert.ok(consMail.text.includes('NDA Deal Rooms'));
  assert.ok(consMail.text.includes('Unsubscribe: https://pegasuscapitalnetwork.com/unsubscribe?t=tok456'));
});
