// ============================================================================
// PEGASUS INFRASTRUCTURE — Crawlable SSR Infrastructure Deal Pages
// netlify/functions/infra-deal-seo-page.js
//
// Serves full, fast, indexable SSR HTML for /infrastructure/deal/:slug
// backed strictly by public.infra_deal_monitor_public (anon-safe view that
// excludes private contact_email and created_by_user_id).
//
// Features:
//   - Clean <title>, meta description, canonical URL, OpenGraph & Twitter cards
//   - Structured JSON-LD: RealEstateListing for powered_land, Product/Offer for
//     equipment & projects, plus BreadcrumbList
//   - Strict provenance badge (Owner-Verified vs Public Finding — Third-Party
//     Source; never presents third-party inventory as Pegasus-owned)
//   - Full technical specs, due-diligence caveats, verified source link
//   - Primary CTA back to interactive Deal Monitor Dossier
//     (/infrastructure#deal=<slug>)
// ============================================================================

const timedFetch = (u, o = {}) =>
  globalThis.fetch(u, o.signal ? o : { ...o, signal: AbortSignal.timeout(4000) });

const ORIGIN = 'https://pegasuscapitalnetwork.com';

const TRACK_LABELS = {
  equipment_for_sale: 'Equipment for Sale',
  equipment_wanted: 'Equipment Wanted',
  powered_land: 'Powered Land',
  projects_opportunities: 'Projects & Opportunities',
};

const CONDITION_LABELS = {
  new: 'New',
  new_uninstalled: 'New (Uninstalled)',
  refurbished: 'Refurbished',
  surplus: 'Surplus',
  used: 'Used',
};

const POWER_STATUS_LABELS = {
  energized: 'Energized',
  reserved: 'Reserved Utility Capacity',
  contracted: 'Contracted',
  study_complete: 'Utility Study Complete',
  headroom_unconfirmed: 'Grid Headroom (Unconfirmed)',
  requested: 'Requested / Mandate',
};

const STAGE_LABELS = {
  operating: 'Operating',
  development: 'Development',
  lease: 'For Lease',
  cancelled: 'Cancelled / Closure',
  distressed: 'Distressed / Liquidation',
  call_for_sites: 'Call for Sites / RFP',
  capital_jv: 'Capital / JV',
};

const VERIF_LABELS = {
  owner_verified: 'Owner-Verified',
  verified_public: 'Verified Public Source',
  needs_verification: 'Needs Due Diligence',
};

function env(name) {
  return (globalThis.Netlify && globalThis.Netlify.env && globalThis.Netlify.env.get(name)) || process.env[name] || '';
}

function cfg() {
  const url = env('SUPABASE_URL');
  const key = env('SUPABASE_PUBLISHABLE_KEY');
  if (!url || !key) throw new Error('Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY');
  return { url: url.replace(/\/$/, ''), key };
}

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function txt(v) {
  return String(v || '').replace(/\s+/g, ' ').trim();
}

function trunc(v, n) {
  const s = txt(v);
  return s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…';
}

function safeHttp(v) {
  const s = txt(v);
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
}

export function cleanSlug(v) {
  const s = String(v || '').trim().replace(/^\/+|\/+$/g, '');
  return /^[a-z0-9][a-z0-9-]{1,120}$/i.test(s) ? s : '';
}

// Defensive allowlist — NEVER permits contact_email or created_by_user_id.
export function sanitizePublicDeal(row) {
  if (!row || typeof row !== 'object') return null;
  const slug = cleanSlug(row.slug);
  const title = txt(row.title);
  if (!slug || !title) return null;
  const origin_type = row.origin_type === 'owner_verified' ? 'owner_verified' : 'public_finding';
  const deal_track = Object.prototype.hasOwnProperty.call(TRACK_LABELS, row.deal_track)
    ? row.deal_track
    : 'projects_opportunities';
  return {
    id: row.id ? String(row.id) : null,
    slug,
    deal_track,
    origin_type,
    verification_status: Object.prototype.hasOwnProperty.call(VERIF_LABELS, row.verification_status)
      ? row.verification_status
      : 'needs_verification',
    title,
    summary: txt(row.summary) || null,
    location: txt(row.location) || null,
    market: txt(row.market) || null,
    equipment_condition: Object.prototype.hasOwnProperty.call(CONDITION_LABELS, row.equipment_condition)
      ? row.equipment_condition
      : null,
    model_specs: txt(row.model_specs) || null,
    quantity: txt(row.quantity) || null,
    price_label: txt(row.price_label) || null,
    warehouse_location: txt(row.warehouse_location) || null,
    delivery_timeline: txt(row.delivery_timeline) || null,
    acreage: row.acreage != null && Number.isFinite(Number(row.acreage)) ? Number(row.acreage) : null,
    zoning: txt(row.zoning) || null,
    power_capacity_label: txt(row.power_capacity_label) || null,
    mw_capacity: row.mw_capacity != null && Number.isFinite(Number(row.mw_capacity)) ? Number(row.mw_capacity) : null,
    power_status: Object.prototype.hasOwnProperty.call(POWER_STATUS_LABELS, row.power_status)
      ? row.power_status
      : null,
    utility_provider: txt(row.utility_provider) || null,
    gas_availability: txt(row.gas_availability) || null,
    fiber_availability: txt(row.fiber_availability) || null,
    water_availability: txt(row.water_availability) || null,
    project_stage: Object.prototype.hasOwnProperty.call(STAGE_LABELS, row.project_stage)
      ? row.project_stage
      : null,
    capital_or_supplier_need: txt(row.capital_or_supplier_need) || null,
    deadline_at: txt(row.deadline_at) || null,
    source_name: txt(row.source_name) || (origin_type === 'owner_verified' ? 'Owner / Principal on Pegasus' : 'Public Market Source'),
    source_url: safeHttp(row.source_url) || null,
    source_channel: txt(row.source_channel) || null,
    published_at: row.published_at ? String(row.published_at).slice(0, 10) : null,
    last_verified_at: row.last_verified_at ? String(row.last_verified_at).slice(0, 10) : null,
    verification_notes: txt(row.verification_notes) || null,
    contact_name: txt(row.contact_name) || null,
    contact_org: txt(row.contact_org) || null,
    contact_phone: txt(row.contact_phone) || null,
    contact_url: safeHttp(row.contact_url) || null,
    supporting_company_slug: cleanSlug(row.supporting_company_slug) || null,
  };
}

const PUBLIC_SELECT = [
  'id', 'slug', 'deal_track', 'origin_type', 'verification_status',
  'title', 'summary', 'location', 'market',
  'equipment_condition', 'model_specs', 'quantity', 'price_label', 'warehouse_location', 'delivery_timeline',
  'acreage', 'zoning', 'power_capacity_label', 'mw_capacity', 'power_status',
  'utility_provider', 'gas_availability', 'fiber_availability', 'water_availability',
  'project_stage', 'capital_or_supplier_need', 'deadline_at',
  'source_name', 'source_url', 'source_channel', 'published_at', 'last_verified_at', 'verification_notes',
  'contact_name', 'contact_org', 'contact_phone', 'contact_url', 'supporting_company_slug',
].join(',');

async function fetchPublicDeal(slug) {
  const { url, key } = cfg();
  const params = new URLSearchParams({
    select: PUBLIC_SELECT,
    slug: `eq.${slug}`,
    limit: '1',
  });
  const res = await timedFetch(`${url}/rest/v1/infra_deal_monitor_public?${params.toString()}`, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`infra_deal_monitor_public ${res.status} ${body.slice(0, 200)}`);
  }
  const rows = await res.json();
  if (!Array.isArray(rows) || !rows.length) return null;
  return sanitizePublicDeal(rows[0]);
}

export function buildDealJsonLd(deal) {
  const canonical = `${ORIGIN}/infrastructure/deal/${encodeURIComponent(deal.slug)}`;
  const trackLabel = TRACK_LABELS[deal.deal_track] || 'Infrastructure Deal';
  const desc = trunc(
    deal.summary ||
      [trackLabel, deal.location, deal.power_capacity_label, deal.model_specs, deal.price_label].filter(Boolean).join(' · ') ||
      deal.title,
    240
  );

  const isLand = deal.deal_track === 'powered_land';
  let mainSchema;
  if (isLand) {
    mainSchema = {
      '@context': 'https://schema.org',
      '@type': 'RealEstateListing',
      name: deal.title,
      description: desc,
      url: canonical,
      datePosted: deal.published_at || deal.last_verified_at || undefined,
      offers: {
        '@type': 'Offer',
        url: canonical,
        availability: 'https://schema.org/InStock',
        seller: {
          '@type': 'Organization',
          name: deal.origin_type === 'owner_verified' ? (deal.contact_org || 'Owner / Principal on Pegasus') : deal.source_name,
        },
      },
    };
    if (deal.location) {
      mainSchema.spatialCoverage = { '@type': 'Place', name: deal.location };
    }
    if (deal.acreage) {
      mainSchema.additionalProperty = [
        { '@type': 'PropertyValue', name: 'Acreage', value: deal.acreage, unitText: 'acres' },
      ];
    }
    if (deal.power_capacity_label) {
      mainSchema.additionalProperty = (mainSchema.additionalProperty || []).concat([
        { '@type': 'PropertyValue', name: 'Power Capacity', value: deal.power_capacity_label },
      ]);
    }
  } else {
    mainSchema = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: deal.title,
      category: trackLabel,
      description: desc,
      url: canonical,
      offers: {
        '@type': 'Offer',
        url: canonical,
        availability: 'https://schema.org/InStock',
        seller: {
          '@type': 'Organization',
          name: deal.origin_type === 'owner_verified' ? (deal.contact_org || 'Owner / Principal on Pegasus') : deal.source_name,
        },
      },
    };
    if (deal.equipment_condition === 'new' || deal.equipment_condition === 'new_uninstalled') {
      mainSchema.offers.itemCondition = 'https://schema.org/NewCondition';
    } else if (deal.equipment_condition === 'refurbished') {
      mainSchema.offers.itemCondition = 'https://schema.org/RefurbishedCondition';
    } else if (deal.equipment_condition === 'used' || deal.equipment_condition === 'surplus') {
      mainSchema.offers.itemCondition = 'https://schema.org/UsedCondition';
    }
  }

  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Pegasus Capital Network', item: ORIGIN + '/' },
      { '@type': 'ListItem', position: 2, name: 'Infrastructure Deal Monitor', item: ORIGIN + '/infrastructure' },
      { '@type': 'ListItem', position: 3, name: trackLabel, item: `${ORIGIN}/infrastructure?track=${encodeURIComponent(deal.deal_track)}` },
      { '@type': 'ListItem', position: 4, name: deal.title, item: canonical },
    ],
  };

  return { mainSchema, breadcrumbs };
}

const CSS = `
.id-wrap{max-width:980px;margin:0 auto;padding:34px 28px 80px}
.id-crumbs{font-size:12.5px;color:var(--text3);margin-bottom:14px;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.id-crumbs a{color:var(--blue);text-decoration:none}
.id-prov{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:11px 16px;border-radius:12px;font-size:12.5px;font-weight:600;margin-bottom:18px}
.id-prov.owner{background:#edf8f2;border:1px solid #b5e3cc;color:#0a7a4f}
.id-prov.public{background:#fef5e7;border:1px solid #f4d39c;color:#9a5b08}
.id-badges{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.id-badge{font-size:11px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;padding:4px 10px;border-radius:999px;border:1px solid var(--border2);background:var(--bg1);color:var(--text2)}
.id-badge.urgent{background:#fff1f0;border-color:#f5b7b1;color:#b42318}
.id-h1{font-size:clamp(26px,3.8vw,40px);font-weight:800;letter-spacing:-.025em;line-height:1.12;margin:6px 0 10px;color:var(--text)}
.id-loc{font-size:15px;color:var(--text2);margin:0 0 18px}
.id-cta-row{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0 26px}
.id-btn{display:inline-flex;align-items:center;gap:8px;padding:12px 18px;border-radius:10px;font-weight:700;font-size:14px;text-decoration:none;border:1px solid var(--border2);color:var(--blue);background:var(--bg1)}
.id-btn.pri{background:var(--blue);border-color:var(--blue);color:#fff}
.id-btn:hover{border-color:var(--blue)}
.id-specs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;background:var(--border);border:1px solid var(--border);border-radius:14px;overflow:hidden;margin:0 0 24px}
.id-spec{background:var(--bg1);padding:14px 16px}
.id-spec .k{font-size:11px;font-weight:600;letter-spacing:.07em;text-transform:uppercase;color:var(--text3);margin-bottom:4px}
.id-spec .v{font-size:14.5px;color:var(--text);font-weight:600;line-height:1.45}
.id-card{border:1px solid var(--border);border-radius:16px;background:var(--bg1);padding:20px 22px;margin-bottom:18px;box-shadow:var(--sh-card)}
.id-card h2{margin:0 0 8px;font-size:16px;font-weight:700;color:var(--text)}
.id-card p{margin:0;font-size:14.5px;line-height:1.65;color:var(--text2);white-space:pre-wrap}
.id-note{border-left:4px solid #d99018;background:#fffaf0}
.id-source{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap}
.id-fine{margin-top:28px;padding-top:16px;border-top:1px solid var(--border);font-size:12px;line-height:1.65;color:var(--text3)}
@media(max-width:680px){.id-wrap{padding:22px 16px 60px}.id-specs{grid-template-columns:1fr}}
`;

export function renderDealPage(deal) {
  const canonical = `${ORIGIN}/infrastructure/deal/${encodeURIComponent(deal.slug)}`;
  const interactiveHref = `/infrastructure#deal=${encodeURIComponent(deal.slug)}`;
  const trackLabel = TRACK_LABELS[deal.deal_track] || 'Infrastructure Deal';
  const isOwner = deal.origin_type === 'owner_verified';

  const pageTitle = `${deal.title} — ${trackLabel} | Pegasus Infrastructure`;
  const rawDesc =
    deal.summary ||
    [trackLabel, deal.location, deal.power_capacity_label, deal.model_specs, deal.price_label].filter(Boolean).join(' · ') ||
    deal.title;
  const metaDesc = trunc(rawDesc, 160);
  const ogImage = `${ORIGIN}/assets/brand/pegasus-mark.png`;

  const provClass = isOwner ? 'owner' : 'public';
  const provBadge = isOwner
    ? 'Owner-Verified · Submitted Directly on Pegasus Capital Network'
    : `Public Finding — Third-Party Source (${deal.source_name}) · NOT Pegasus-Owned Inventory`;

  const specs = [];
  if (deal.location) specs.push(['Location', deal.location]);
  if (deal.market) specs.push(['Market / Grid', deal.market]);
  if (deal.power_capacity_label) specs.push(['Power Capacity', deal.power_capacity_label]);
  if (deal.power_status) specs.push(['Power Status', POWER_STATUS_LABELS[deal.power_status] || deal.power_status]);
  if (deal.utility_provider) specs.push(['Utility Provider', deal.utility_provider]);
  if (deal.acreage != null) specs.push(['Land Area', `${deal.acreage.toLocaleString('en-US')} acres`]);
  if (deal.zoning) specs.push(['Zoning / Entitlements', deal.zoning]);
  if (deal.equipment_condition) specs.push(['Condition', CONDITION_LABELS[deal.equipment_condition] || deal.equipment_condition]);
  if (deal.model_specs) specs.push(['Equipment / Model Specs', deal.model_specs]);
  if (deal.quantity) specs.push(['Quantity', deal.quantity]);
  if (deal.price_label) specs.push(['Price / Terms', deal.price_label]);
  if (deal.warehouse_location) specs.push(['Warehouse / Yard', deal.warehouse_location]);
  if (deal.delivery_timeline) specs.push(['Delivery / Schedule', deal.delivery_timeline]);
  if (deal.project_stage) specs.push(['Project Stage', STAGE_LABELS[deal.project_stage] || deal.project_stage]);
  if (deal.capital_or_supplier_need) specs.push(['Capital / Supplier Need', deal.capital_or_supplier_need]);
  if (deal.gas_availability) specs.push(['Gas Availability', deal.gas_availability]);
  if (deal.fiber_availability) specs.push(['Fiber Connectivity', deal.fiber_availability]);
  if (deal.water_availability) specs.push(['Water Availability', deal.water_availability]);
  if (deal.deadline_at) specs.push(['Submission / Auction Deadline', deal.deadline_at]);
  if (deal.published_at) specs.push(['Published', deal.published_at]);
  if (deal.last_verified_at) specs.push(['Last Verified', deal.last_verified_at]);

  const { mainSchema, breadcrumbs } = buildDealJsonLd(deal);
  const jsonLd =
    `<script type="application/ld+json">${JSON.stringify(mainSchema).replace(/</g, '\\u003c')}</script>\n` +
    `<script type="application/ld+json">${JSON.stringify(breadcrumbs).replace(/</g, '\\u003c')}</script>`;

  const locLine = [deal.location, deal.market].filter(Boolean).join(' · ');

  return (
    '<!doctype html><html lang="en"><head>' +
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>${esc(pageTitle)}</title>` +
    `<meta name="description" content="${esc(metaDesc)}">` +
    `<meta name="robots" content="index,follow,max-image-preview:large">` +
    `<link rel="canonical" href="${esc(canonical)}">` +
    '<meta property="og:type" content="website">' +
    '<meta property="og:site_name" content="Pegasus Capital Network">' +
    `<meta property="og:title" content="${esc(pageTitle)}">` +
    `<meta property="og:description" content="${esc(metaDesc)}">` +
    `<meta property="og:url" content="${esc(canonical)}">` +
    `<meta property="og:image" content="${esc(ogImage)}">` +
    '<meta name="twitter:card" content="summary_large_image">' +
    `<meta name="twitter:title" content="${esc(pageTitle)}">` +
    `<meta name="twitter:description" content="${esc(metaDesc)}">` +
    `<meta name="twitter:image" content="${esc(ogImage)}">` +
    '<script src="/js/site-nav.js?v=20261216a" defer></script>' +
    '<link rel="stylesheet" href="/css/pegasus.css?v=20261216a">' +
    '<link rel="icon" href="/assets/brand/favicon.ico">' +
    `<style>${CSS}</style>` +
    `${jsonLd}</head><body>` +
    '<div id="pegSiteNav"></div>' +
    '<main class="id-wrap">' +
      `<nav class="id-crumbs" aria-label="Breadcrumb">` +
        `<a href="/">Pegasus</a><span>›</span>` +
        `<a href="/infrastructure">Infrastructure Deal Monitor</a><span>›</span>` +
        `<a href="/infrastructure?track=${esc(encodeURIComponent(deal.deal_track))}">${esc(trackLabel)}</a>` +
      `</nav>` +
      `<div class="id-prov ${provClass}"><span>${esc(provBadge)}</span>` +
        `<span>${esc(VERIF_LABELS[deal.verification_status] || 'Needs Due Diligence')}</span>` +
      `</div>` +
      `<div class="id-badges">` +
        `<span class="id-badge">${esc(trackLabel)}</span>` +
        (deal.deadline_at ? `<span class="id-badge urgent">Deadline: ${esc(deal.deadline_at)}</span>` : '') +
        (deal.source_channel ? `<span class="id-badge">${esc(deal.source_channel)}</span>` : '') +
      `</div>` +
      `<h1 class="id-h1">${esc(deal.title)}</h1>` +
      (locLine ? `<p class="id-loc">${esc(locLine)}</p>` : '') +
      `<div class="id-cta-row">` +
        `<a class="id-btn pri" href="${esc(interactiveHref)}">Open Interactive Deal Dossier &amp; Inquire →</a>` +
        (deal.source_url ? `<a class="id-btn" href="${esc(deal.source_url)}" target="_blank" rel="noopener nofollow">View Original Source (${esc(deal.source_name)}) ↗</a>` : '') +
        `<a class="id-btn" href="/infrastructure">All Infrastructure Deals</a>` +
      `</div>` +
      (specs.length
        ? `<section class="id-specs" aria-label="Technical specifications">` +
            specs.map(([k, v]) => `<div class="id-spec"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join('') +
          `</section>`
        : '') +
      (deal.summary
        ? `<section class="id-card"><h2>Overview</h2><p>${esc(deal.summary)}</p></section>`
        : '') +
      (deal.verification_notes
        ? `<section class="id-card id-note"><h2>Verification &amp; Due-Diligence Notes</h2><p>${esc(deal.verification_notes)}</p></section>`
        : '') +
      `<section class="id-card"><div class="id-source"><div>` +
        `<h2>Source &amp; Contact Attribution</h2>` +
        `<p>${esc(deal.source_name)}${deal.contact_org && deal.contact_org !== deal.source_name ? ' · ' + esc(deal.contact_org) : ''}${deal.contact_name ? ' · ' + esc(deal.contact_name) : ''}${deal.contact_phone ? ' · ' + esc(deal.contact_phone) : ''}</p>` +
      `</div><div style="display:flex;gap:8px;flex-wrap:wrap">` +
        `<a class="id-btn pri" href="${esc(interactiveHref)}">Inquire / Request Verification →</a>` +
        (deal.supporting_company_slug ? `<a class="id-btn" href="/business/${esc(encodeURIComponent(deal.supporting_company_slug))}">Company Profile</a>` : '') +
        `<a class="id-btn" href="/featured">Founding Spotlight (Free)</a>` +
      `</div></div></section>` +
      `<div class="id-fine"><b>Provenance, attribution &amp; compliance.</b> ` +
        (isOwner
          ? 'This listing was submitted directly by an asset owner or principal on Pegasus Capital Network. Private contact details remain protected until parties connect.'
          : `Public Market Finding sourced from ${esc(deal.source_name)} — third-party opportunity, NOT Pegasus-owned inventory.`) +
        ` Specifications, megawatt capacity, reserves, zoning entitlements, and schedules must be independently verified prior to commitment. Pegasus Capital Network is an information and connection platform — not a broker-dealer, auctioneer, real-estate broker, or lender.` +
      `</div>` +
    '</main>' +
    '<footer style="text-align:center;padding:28px;color:var(--text3);border-top:1px solid var(--border);font-size:13px">' +
      '<a href="/" style="color:inherit">Pegasus Capital Network</a> · ' +
      '<a href="/infrastructure" style="color:inherit">Infrastructure Deal Monitor</a> · ' +
      '<a href="/businesses/energy" style="color:inherit">Energy &amp; Power Directory</a> · ' +
      '<a href="/featured" style="color:inherit">Founding Spotlight</a>' +
    '</footer>' +
    '</body></html>'
  );
}

function simpleResponse(status, title, message) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><title>${esc(title)} — Pegasus Infrastructure</title></head>` +
    `<body><main style="max-width:680px;margin:60px auto;padding:0 20px;font-family:Arial,sans-serif"><h1>${esc(title)}</h1><p>${esc(message)}</p><p><a href="/infrastructure">Browse Infrastructure Deal Monitor →</a> · <a href="/">Pegasus Capital Network</a></p></main></body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': status === 404 ? 'public, max-age=60' : 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        ...(status === 503 ? { 'Retry-After': '120' } : {}),
      },
    }
  );
}

export default async (request) => {
  const u = new URL(request.url);
  const pathMatch = u.pathname.match(/^\/infrastructure\/deal\/([^/?#]+)\/?$/i);
  const rawSlug = pathMatch ? decodeURIComponent(pathMatch[1]) : (u.searchParams.get('slug') || '');
  const slug = cleanSlug(rawSlug);
  if (!slug) {
    return simpleResponse(404, 'Deal not found', 'This infrastructure deal link is invalid or no longer available.');
  }
  try {
    const deal = await fetchPublicDeal(slug);
    if (!deal) {
      return simpleResponse(404, 'Deal not found', 'This opportunity may have closed, expired, or been removed from the active Deal Monitor.');
    }
    const canonical = `${ORIGIN}/infrastructure/deal/${encodeURIComponent(deal.slug)}`;
    return new Response(renderDealPage(deal), {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600',
        'X-Robots-Tag': 'index, follow, max-image-preview:large',
        Link: `<${canonical}>; rel="canonical"`,
      },
    });
  } catch (err) {
    console.error('[infra-deal-seo-page]', err && err.message);
    return simpleResponse(503, 'Deal temporarily unavailable', 'Please try again shortly or browse the live Infrastructure Deal Monitor.');
  }
};
