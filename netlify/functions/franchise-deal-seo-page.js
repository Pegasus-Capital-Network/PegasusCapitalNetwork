// ============================================================================
// PEGASUS CAPITAL NETWORK — Crawlable SSR Franchise & Business Deal Pages
// netlify/functions/franchise-deal-seo-page.js
//
// Serves indexable SSR HTML for /franchises-for-sale/deal/:slug
// backed strictly by public.business_sale_listings_public (zero private PII).
// ============================================================================

import { sanitizePublicListing, escHtml } from './franchises-api.js';

const ORIGIN = 'https://pegasuscapitalnetwork.com';

const TRACK_LABELS = {
  franchise_resale: 'Franchise Resale',
  operating_business: 'Operating Business for Sale',
  buyer_mandate: 'Buyer Acquisition Mandate',
};

const RE_LABELS = {
  leased: 'Leased Premises',
  included: 'Real Estate Included',
  optional_purchase: 'Real Estate Optional Purchase',
  home_based: 'Home-Based / Mobile Territory',
  none: 'Asset / Territory Transfer',
};

function env(name) {
  return (globalThis.Netlify && globalThis.Netlify.env && globalThis.Netlify.env.get(name)) || process.env[name] || '';
}

export function cleanSlug(v) {
  const s = String(v || '').trim().replace(/^\/+|\/+$/g, '');
  return /^[a-z0-9][a-z0-9-]{1,120}$/i.test(s) ? s : '';
}

function fmtUsd(n) {
  const num = Number(n);
  return Number.isFinite(num) && num > 0 ? `$${Math.round(num).toLocaleString('en-US')}` : null;
}

export function renderFranchiseDealHtml(listing) {
  const d = sanitizePublicListing(listing);
  if (!d) return '';
  const canonical = `${ORIGIN}/franchises-for-sale/deal/${encodeURIComponent(d.slug)}`;
  const interactiveUrl = `${ORIGIN}/franchises-for-sale#deal=${encodeURIComponent(d.slug)}`;
  const trackLabel = TRACK_LABELS[d.listing_track] || 'Business for Sale';
  const originLabel = d.origin_type === 'owner_or_broker_direct'
    ? 'Direct Owner / Broker Listing'
    : `Public Third-Party Finding · ${d.source_name || 'External Source'}`;
  const loc = [d.city, d.state].filter(Boolean).join(', ') || d.market || 'United States';
  const titleText = `${d.title} | Franchises & Businesses for Sale — Pegasus Capital Network`;
  const descText = (d.summary || `${trackLabel} in ${loc} (${d.price_label}). Explore SBA / acquisition financing and request financials under NDA on Pegasus Capital Network.`).slice(0, 158);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Offer',
        name: d.title,
        description: descText,
        url: canonical,
        priceCurrency: 'USD',
        ...(d.asking_price_usd ? { price: d.asking_price_usd } : {}),
        availability: 'https://schema.org/InStock',
        category: d.brand_or_sector || trackLabel,
        areaServed: loc,
        seller: {
          '@type': 'Organization',
          name: d.source_name || 'Verified Listing Source',
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: 'Franchises & Businesses for Sale', item: ORIGIN + '/franchises-for-sale' },
          { '@type': 'ListItem', position: 3, name: d.title, item: canonical },
        ],
      },
    ],
  };

  const sba = d.sba_estimate;
  const specs = [
    ['Track', trackLabel],
    ['Sector / Category', d.brand_or_sector || '—'],
    ['Location / Market', loc],
    ['Asking Price', d.price_label],
    ['Gross Sales', d.revenue_label],
    ['Cash Flow / SDE', d.cash_flow_label],
    ['Real Estate', RE_LABELS[d.real_estate_status] || 'See NDA Package'],
    ['SBA Pre-Qualified', d.sba_prequalified ? 'Yes (Stated)' : 'Evaluate via Financing Desk'],
    ['Founded / Units', `${d.founded_year || '—'} · ${d.units_count || 1} unit(s)`],
    ['Employees', d.employees_count || 'Disclosed under NDA'],
    ['Confidentiality', d.is_confidential ? 'Blind Listing — Exact name & address under NDA' : (d.franchise_brand || 'Disclosed by Source')],
    ['Source Attribution', `${d.source_name || 'Public Source'}${d.published_at ? ' (' + d.published_at + ')' : ''}`],
  ];

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>${escHtml(titleText)}</title>
<meta name="description" content="${escHtml(descText)}">
<link rel="canonical" href="${escHtml(canonical)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Pegasus Capital Network">
<meta property="og:title" content="${escHtml(d.title)}">
<meta property="og:description" content="${escHtml(descText)}">
<meta property="og:url" content="${escHtml(canonical)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escHtml(d.title)}">
<meta name="twitter:description" content="${escHtml(descText)}">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="stylesheet" href="/css/pegasus.css?v=20261216a">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
  body{background:#eef2f7;color:#0b1726;font-family:Inter,system-ui,-apple-system,sans-serif;margin:0}
  .wrap{max-width:960px;margin:0 auto;padding:28px 20px 64px}
  .crumb{font-size:13px;color:#64748b;margin-bottom:14px}
  .crumb a{color:#1e3a5f;text-decoration:none}
  .card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:28px;box-shadow:0 2px 10px rgba(15,23,42,.04);margin-bottom:18px}
  .badges{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}
  .badge{font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;padding:4px 10px;border-radius:999px;background:#eef2ff;color:#1e3a5f}
  .badge.pub{background:#fef3c7;color:#92400e}
  .badge.direct{background:#dcfce7;color:#166534}
  h1{font-size:28px;line-height:1.2;margin:0 0 12px;color:#0f172a}
  .summary{font-size:15px;line-height:1.65;color:#334155;margin:0 0 20px}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin:18px 0}
  .kv{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px 14px}
  .kv .k{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#64748b;font-weight:600}
  .kv .v{font-size:15px;font-weight:700;color:#0f172a;margin-top:4px}
  .sba{background:#f0f6ff;border:1px solid #bfdbfe;border-radius:12px;padding:18px 20px;margin:20px 0}
  .sba h2{font-size:16px;margin:0 0 8px;color:#0f294a}
  .ctas{display:flex;flex-wrap:wrap;gap:12px;margin-top:20px}
  .btn{display:inline-flex;align-items:center;gap:8px;padding:11px 18px;border-radius:10px;font-weight:600;font-size:14px;text-decoration:none}
  .btn-primary{background:#0f294a;color:#fff}
  .btn-secondary{background:#fff;color:#0f294a;border:1px solid #cbd5e1}
  .note{font-size:12.5px;color:#475569;line-height:1.6;border-top:1px solid #e2e8f0;padding-top:14px;margin-top:18px}
</style>
</head>
<body>
<div class="wrap">
  <div class="crumb">
    <a href="/">Pegasus Capital Network</a> / <a href="/franchises-for-sale">Franchises &amp; Businesses for Sale</a> / ${escHtml(loc)}
  </div>
  <div class="card">
    <div class="badges">
      <span class="badge">${escHtml(trackLabel)}</span>
      <span class="badge ${d.origin_type === 'owner_or_broker_direct' ? 'direct' : 'pub'}">${escHtml(originLabel)}</span>
      ${d.state ? `<span class="badge">${escHtml(d.state)}</span>` : ''}
      ${d.sba_prequalified ? '<span class="badge direct">SBA Pre-Qualified</span>' : ''}
    </div>
    <h1>${escHtml(d.title)}</h1>
    <p class="summary">${escHtml(d.summary || descText)}</p>

    <div class="grid">
      ${specs.map(([k, v]) => `<div class="kv"><div class="k">${escHtml(k)}</div><div class="v">${escHtml(v)}</div></div>`).join('')}
    </div>

    ${sba ? `
    <div class="sba">
      <h2>Illustrative SBA 7(a) / Acquisition Financing Estimate</h2>
      <p style="margin:0 0 8px;font-size:13.5px;color:#1e3a5f">
        Asking Price <strong>${escHtml(fmtUsd(sba.asking_price_usd))}</strong> · Est. Down Payment (${sba.down_payment_pct}%): <strong>${escHtml(fmtUsd(sba.down_payment_usd))}</strong> · Est. Loan: <strong>${escHtml(fmtUsd(sba.loan_amount_usd))}</strong> · Est. Payment (${sba.term_years} yr @ ${sba.annual_rate_pct}%): <strong>${escHtml(fmtUsd(sba.monthly_payment_usd))}/mo</strong>${sba.dscr ? ` · Est. DSCR: <strong>${sba.dscr}x</strong>` : ''}
      </p>
      <div style="font-size:12px;color:#475569">Illustrative estimate only — not a loan commitment. Explore SBA, acquisition, and commercial real estate financing options across CA, FL, TX, and nationwide.</div>
    </div>` : ''}

    <div class="ctas">
      <a class="btn btn-primary" href="${escHtml(interactiveUrl)}">Open Interactive Dossier &amp; Financing Calculator →</a>
      <a class="btn btn-secondary" href="/franchises-for-sale#prequal=${encodeURIComponent(d.slug)}">Get Pre-Qualified to Buy</a>
      ${d.source_url ? `<a class="btn btn-secondary" href="${escHtml(d.source_url)}" target="_blank" rel="noopener noreferrer">View Original Source Listing ↗</a>` : ''}
    </div>

    <div class="note">
      <strong>Zero-Commission Platform &amp; Source Attribution:</strong> Pegasus Capital Network does not charge brokerage or success fees on business sales. ${escHtml(d.verification_notes || 'Always verify financials, FDD disclosures, and lease terms directly under NDA with the authorized seller or listing broker.')}
    </div>
  </div>
</div>
<script src="/js/site-nav.js?v=20261216a" defer></script>
</body>
</html>`;
}

export default async function handler(req) {
  const u = new URL(req.url);
  const rawSlug = u.searchParams.get('slug') || u.pathname.split('/').pop() || '';
  const slug = cleanSlug(rawSlug);
  if (!slug) {
    return new Response('Invalid listing slug', { status: 400, headers: { 'Content-Type': 'text/plain' } });
  }
  try {
    const url = env('SUPABASE_URL').replace(/\/$/, '');
    const key = env('SUPABASE_PUBLISHABLE_KEY') || env('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !key) {
      return new Response('Service temporarily unavailable', { status: 503 });
    }
    const res = await fetch(
      `${url}/rest/v1/business_sale_listings_public?slug=eq.${encodeURIComponent(slug)}&select=*&limit=1`,
      {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(5000),
      }
    );
    const rows = res.ok ? await res.json() : [];
    const listing = Array.isArray(rows) ? rows[0] : null;
    if (!listing) {
      return new Response(
        `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Listing Not Found | Pegasus Capital Network</title></head><body style="font-family:system-ui;padding:48px;text-align:center"><h1>Listing Closed or Not Found</h1><p>This business or franchise listing is no longer active.</p><p><a href="/franchises-for-sale">Browse active Franchises &amp; Businesses for Sale →</a></p></body></html>`,
        { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
    return new Response(renderFranchiseDealHtml(listing), {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    });
  } catch {
    return new Response('Unable to load listing', { status: 500 });
  }
}
