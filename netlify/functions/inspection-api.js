// ============================================================================
// PEGASUS — Construction Inspections & Draw Management API
// netlify/functions/inspection-api.js
//
// Endpoints (GET / POST /.netlify/functions/inspection-api):
//   - GET ?zip=90277&radius=50&state=CA&specialty=fix_flip_draws&turnaround=24
//       Resolves ZIP -> lat/lng/state, searches active inspectors by distance,
//       automatically falls back to state-wide coverage if 0 local matches,
//       and returns founding_spots_left. NEVER exposes private contact_email.
//   - POST { action: "list_inspector", ... }
//       Validates & publishes an independent inspector profile (assigning
//       Founding Inspector #1..#50 while available) and sends confirmation +
//       admin alert via Resend.
//   - POST { action: "request_inspection", ... }
//       Saves a lender/developer draw inspection request, emails the selected
//       inspector (or top 3 nearest active inspectors) with Reply-To set to
//       the requester, and confirms receipt to the requester.
// ============================================================================

const ORIGIN = 'https://pegasuscapitalnetwork.com';
const FROM = 'Pegasus Capital Network <invites@pegasuscapitalnetwork.com>';
const ADMIN_EMAIL = 'westccmortgage@gmail.com';

const VALID_STATES = new Set(
  'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')
);
const VALID_SPECIALTIES = new Set([
  'fix_flip_draws',
  'ground_up',
  'rehab_progress',
  'commercial_multifamily',
  'plan_cost_review',
  'feasibility',
]);
const VALID_ROLES = new Set(['lender', 'developer', 'broker', 'investor', 'borrower', 'other']);
const VALID_TURNAROUNDS = new Set([24, 48, 72, 120]);

const SPECIALTY_LABELS = {
  fix_flip_draws: 'Fix & Flip Draws',
  ground_up: 'Ground-Up Construction',
  rehab_progress: 'Rehab & Progress Photos',
  commercial_multifamily: 'Commercial / Multifamily',
  plan_cost_review: 'Plan & Cost Review',
  feasibility: 'Feasibility & Budget Audit',
};

function env(name) {
  return (globalThis.Netlify && globalThis.Netlify.env && globalThis.Netlify.env.get(name)) || process.env[name] || '';
}

export function escHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function haversineMiles(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

function cleanStr(v, max = 200) {
  return String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanUrl(v) {
  const s = cleanStr(v, 300);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(s)) return 'https://' + s;
  return null;
}

function cleanZip(v) {
  const m = String(v || '').trim().match(/^(\d{5})/);
  return m ? m[1] : '';
}

function cleanEmail(v) {
  const s = cleanStr(v, 160).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : '';
}

function slugify(parts) {
  const base = parts
    .filter(Boolean)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  const rnd = Math.random().toString(36).slice(2, 6);
  return (base || 'inspector') + '-' + rnd;
}

export function sanitizeInspectorInput(raw) {
  const b = raw && typeof raw === 'object' ? raw : {};
  if (cleanStr(b.website_hp, 40)) return { error: 'spam_detected' };

  const full_name = cleanStr(b.full_name, 100);
  const contact_email = cleanEmail(b.contact_email);
  const base_zip = cleanZip(b.base_zip);
  if (full_name.length < 2) return { error: 'Enter your full name.' };
  if (!contact_email) return { error: 'Enter a valid email address.' };
  if (!base_zip) return { error: 'Enter a valid 5-digit U.S. ZIP code.' };

  const state = cleanStr(b.state, 2).toUpperCase();
  const city = cleanStr(b.city, 80);
  const rawStates = Array.isArray(b.service_states)
    ? b.service_states
    : String(b.service_states || '').split(/[,\s]+/);
  const service_states = [...new Set(rawStates.map((s) => String(s || '').trim().toUpperCase()).filter((s) => VALID_STATES.has(s)))];
  if (VALID_STATES.has(state) && !service_states.includes(state)) service_states.unshift(state);

  const rawSpecs = Array.isArray(b.specialties) ? b.specialties : [];
  const specialties = [...new Set(rawSpecs.map((s) => String(s || '').trim()).filter((s) => VALID_SPECIALTIES.has(s)))];
  if (!specialties.length) specialties.push('fix_flip_draws', 'rehab_progress');

  const fee = parseInt(String(b.fee_per_draw_usd || '').replace(/[^0-9]/g, ''), 10);
  const radius = parseInt(String(b.radius_miles || '35'), 10);
  const turnaround = parseInt(String(b.turnaround_hours || '24'), 10);
  const years = parseInt(String(b.years_experience || ''), 10);
  const completed = parseInt(String(b.inspections_completed || ''), 10);

  return {
    data: {
      full_name,
      company_name: cleanStr(b.company_name, 120) || null,
      headline: cleanStr(b.headline, 360) || null,
      base_zip,
      city: city || 'Local Metro',
      state: VALID_STATES.has(state) ? state : 'CA',
      service_area: cleanStr(b.service_area, 160) || null,
      service_states,
      radius_miles: Number.isFinite(radius) ? Math.min(500, Math.max(5, radius)) : 35,
      fee_per_draw_usd: Number.isFinite(fee) && fee >= 25 && fee <= 25000 ? fee : null,
      fee_notes: cleanStr(b.fee_notes, 180) || null,
      turnaround_hours: VALID_TURNAROUNDS.has(turnaround) ? turnaround : 24,
      available_7_days: Boolean(b.available_7_days),
      specialties,
      years_experience: Number.isFinite(years) && years >= 0 && years <= 70 ? years : null,
      inspections_completed: Number.isFinite(completed) && completed >= 0 ? completed : null,
      credentials: cleanStr(b.credentials, 180) || null,
      eo_insured: Boolean(b.eo_insured),
      independent_pledge: b.independent_pledge !== false,
      sample_report_url: cleanUrl(b.sample_report_url),
      website_url: cleanUrl(b.website_url),
      contact_email,
      contact_phone: cleanStr(b.contact_phone, 32) || null,
      show_phone_publicly: Boolean(b.show_phone_publicly),
    },
  };
}

export function sanitizeRequestInput(raw) {
  const b = raw && typeof raw === 'object' ? raw : {};
  if (cleanStr(b.website_hp, 40)) return { error: 'spam_detected' };

  const requester_name = cleanStr(b.requester_name, 100);
  const requester_email = cleanEmail(b.requester_email);
  const property_zip = cleanZip(b.property_zip);
  if (requester_name.length < 2) return { error: 'Enter your name.' };
  if (!requester_email) return { error: 'Enter a valid email address.' };
  if (!property_zip) return { error: 'Enter a valid 5-digit property ZIP code.' };

  const role = cleanStr(b.requester_role, 30).toLowerCase();
  const inspType = cleanStr(b.inspection_type, 40);
  const inspector_id = /^[0-9a-f-]{36}$/i.test(String(b.inspector_id || '')) ? String(b.inspector_id) : null;
  const deal_room_id = /^[0-9a-f-]{36}$/i.test(String(b.deal_room_id || '')) ? String(b.deal_room_id) : null;
  const rawDate = cleanStr(b.target_date, 20);
  const target_date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
  const st = cleanStr(b.property_state, 2).toUpperCase();

  return {
    data: {
      inspector_id,
      requester_name,
      requester_email,
      requester_phone: cleanStr(b.requester_phone, 32) || null,
      requester_company: cleanStr(b.requester_company, 120) || null,
      requester_role: VALID_ROLES.has(role) ? role : 'lender',
      property_zip,
      property_city: cleanStr(b.property_city, 80) || null,
      property_state: VALID_STATES.has(st) ? st : null,
      property_address: cleanStr(b.property_address, 200) || null,
      inspection_type: VALID_SPECIALTIES.has(inspType) ? inspType : 'fix_flip_draws',
      draw_number: cleanStr(b.draw_number, 60) || null,
      target_date,
      deal_room_id,
      notes: cleanStr(b.notes, 1000) || null,
    },
  };
}

async function lookupZip(zip) {
  if (!zip) return null;
  try {
    const res = await fetch('https://api.zippopotam.us/us/' + encodeURIComponent(zip), {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const j = await res.json();
    const pl = Array.isArray(j.places) && j.places[0];
    if (!pl) return null;
    const lat = parseFloat(pl.latitude);
    const lng = parseFloat(pl.longitude);
    const state = String(pl['state abbreviation'] || '').toUpperCase();
    const city = String(pl['place name'] || '');
    return {
      zip,
      city,
      state: VALID_STATES.has(state) ? state : '',
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
    };
  } catch (_) {
    return null;
  }
}

async function sbRest(path, opts = {}, useService = false) {
  const url = env('SUPABASE_URL').replace(/\/$/, '');
  const key = useService
    ? env('SUPABASE_SERVICE_ROLE_KEY')
    : env('SUPABASE_PUBLISHABLE_KEY') || env('SUPABASE_ANON_KEY') || env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Supabase configuration missing');
  const headers = {
    apikey: key,
    Authorization: 'Bearer ' + key,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(opts.headers || {}),
  };
  const res = await fetch(url + path, {
    ...opts,
    headers,
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error('SB ' + res.status + ' ' + text.slice(0, 180));
  return text ? JSON.parse(text) : null;
}

async function sendResend({ to, replyTo, subject, html, text }) {
  const key = env('PEGASUS_RESEND_API_KEY') || env('RESEND_API_KEY');
  if (!key || !to) return false;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: FROM,
        to: Array.isArray(to) ? to : [to],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(6000),
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

function jsonResp(body, status = 200, cacheControl = 'no-store') {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
}

async function handleSearch(u) {
  const zip = cleanZip(u.searchParams.get('zip') || '');
  const stateParam = cleanStr(u.searchParams.get('state') || '', 2).toUpperCase();
  const specialty = cleanStr(u.searchParams.get('specialty') || '', 40);
  const turnaround = parseInt(u.searchParams.get('turnaround') || '', 10);
  const radius = parseInt(u.searchParams.get('radius') || '50', 10);

  const geo = zip ? await lookupZip(zip) : null;
  const searchState = VALID_STATES.has(stateParam) ? stateParam : (geo && geo.state) || null;
  const cleanRadius = Number.isFinite(radius) ? Math.min(250, Math.max(10, radius)) : 50;

  const rpcBody = {
    p_zip: zip || null,
    p_lat: geo ? geo.lat : null,
    p_lng: geo ? geo.lng : null,
    p_radius_miles: cleanRadius,
    p_state: zip ? null : searchState,
    p_specialty: VALID_SPECIALTIES.has(specialty) ? specialty : null,
    p_max_turnaround: VALID_TURNAROUNDS.has(turnaround) ? turnaround : null,
    p_limit: 50,
  };

  const [rows, spots] = await Promise.all([
    sbRest('/rest/v1/rpc/search_construction_inspectors', { method: 'POST', body: JSON.stringify(rpcBody) }, false),
    sbRest('/rest/v1/rpc/founding_inspector_spots_left', { method: 'POST', body: '{}' }, false).catch(() => 50),
  ]);

  let inspectors = Array.isArray(rows) ? rows : [];
  let fallbackUsed = false;

  // Automatic state fallback when ZIP radius returns 0 matches so lenders never hit a dead end
  if (!inspectors.length && zip && searchState) {
    const fb = await sbRest(
      '/rest/v1/rpc/search_construction_inspectors',
      {
        method: 'POST',
        body: JSON.stringify({
          p_zip: null,
          p_lat: null,
          p_lng: null,
          p_radius_miles: 250,
          p_state: searchState,
          p_specialty: VALID_SPECIALTIES.has(specialty) ? specialty : null,
          p_max_turnaround: VALID_TURNAROUNDS.has(turnaround) ? turnaround : null,
          p_limit: 20,
        }),
      },
      false
    ).catch(() => []);
    if (Array.isArray(fb) && fb.length) {
      inspectors = fb;
      fallbackUsed = true;
    }
  }

  return jsonResp(
    {
      ok: true,
      query: { zip: zip || null, city: geo ? geo.city : null, state: searchState, radius: cleanRadius },
      fallback_used: fallbackUsed,
      founding_spots_left: Number(spots) || 0,
      inspectors,
    },
    200,
    'public, max-age=30, s-maxage=60'
  );
}

async function handleListInspector(body, authHeader) {
  const parsed = sanitizeInspectorInput(body);
  if (parsed.error === 'spam_detected') return jsonResp({ ok: true, status: 'received' }, 200);
  if (parsed.error) return jsonResp({ ok: false, error: parsed.error }, 400);

  const d = parsed.data;
  const geo = await lookupZip(d.base_zip);
  if (geo) {
    if (!d.city || d.city === 'Local Metro') d.city = geo.city || d.city;
    if (geo.state && VALID_STATES.has(geo.state)) {
      d.state = geo.state;
      if (!d.service_states.includes(geo.state)) d.service_states.unshift(geo.state);
    }
    d.base_lat = geo.lat;
    d.base_lng = geo.lng;
  }

  // Optional: attach authenticated user_id if Bearer token is valid
  let userId = null;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const uRes = await fetch(env('SUPABASE_URL').replace(/\/$/, '') + '/auth/v1/user', {
        headers: { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: authHeader },
        signal: AbortSignal.timeout(4000),
      });
      if (uRes.ok) {
        const uj = await uRes.json();
        if (uj && uj.id) userId = uj.id;
      }
    } catch (_) {}
  }

  // Check if this email already has an active listing (idempotent update instead of duplicate)
  const existing = await sbRest(
    '/rest/v1/construction_inspectors?select=id,slug,founding_no&contact_email=eq.' + encodeURIComponent(d.contact_email) + '&limit=1',
    { method: 'GET' },
    true
  ).catch(() => []);

  let saved;
  if (Array.isArray(existing) && existing[0]) {
    const row = existing[0];
    const patch = { ...d, ...(userId ? { user_id: userId } : {}), status: 'active' };
    const updated = await sbRest(
      '/rest/v1/construction_inspectors?id=eq.' + row.id,
      { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(patch) },
      true
    );
    saved = (Array.isArray(updated) && updated[0]) || { id: row.id, slug: row.slug, founding_no: row.founding_no };
  } else {
    let founding_no = null;
    try {
      founding_no = await sbRest('/rest/v1/rpc/next_founding_inspector_no', { method: 'POST', body: '{}' }, true);
    } catch (_) {}
    const slug = slugify([d.full_name, d.city, d.state]);
    const inserted = await sbRest(
      '/rest/v1/construction_inspectors',
      {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          ...d,
          slug,
          user_id: userId,
          founding_no: Number.isFinite(Number(founding_no)) ? Number(founding_no) : null,
          status: 'active',
        }),
      },
      true
    );
    saved = Array.isArray(inserted) ? inserted[0] : inserted;
  }

  const fLabel = saved.founding_no ? `Founding Inspector #${String(saved.founding_no).padStart(2, '0')}` : 'Listed Inspector';
  const dirUrl = `${ORIGIN}/inspections?zip=${encodeURIComponent(d.base_zip)}`;

  // Send welcome confirmation to the inspector + FYI to admin
  await Promise.all([
    sendResend({
      to: d.contact_email,
      replyTo: ADMIN_EMAIL,
      subject: `Welcome to Pegasus Construction Inspections (${fLabel})`,
      html: `<p>Hi ${escHtml(d.full_name)},</p>
        <p>Your independent inspector profile is now <strong>live</strong> on Pegasus Capital Network as <strong>${escHtml(fLabel)}</strong>.</p>
        <p><strong>Coverage:</strong> ${escHtml(d.service_area || `${d.city}, ${d.state}`)} (${d.radius_miles} mi from ${escHtml(d.base_zip)})<br>
        <strong>Fee:</strong> ${d.fee_per_draw_usd ? '$' + d.fee_per_draw_usd + ' / draw' : 'Per quote'} · <strong>Turnaround:</strong> ${d.turnaround_hours}h</p>
        <p>Lenders and developers searching your ZIP code can now send draw inspection requests straight to this email — zero referral fees.</p>
        <p><a href="${escHtml(dirUrl)}">View your live listing →</a></p>`,
      text: `Hi ${d.full_name},\n\nYour independent inspector profile is now live on Pegasus Capital Network as ${fLabel}.\nCoverage: ${d.service_area || `${d.city}, ${d.state}`} (${d.radius_miles} mi from ${d.base_zip})\nView live directory: ${dirUrl}\n\nPegasus Capital Network`,
    }),
    sendResend({
      to: ADMIN_EMAIL,
      replyTo: d.contact_email,
      subject: `[Pegasus Inspections] New ${fLabel}: ${d.full_name} (${d.city}, ${d.state})`,
      html: `<p>New inspector listed on <strong>/inspections</strong>:</p>
        <ul>
          <li><strong>Name:</strong> ${escHtml(d.full_name)}${d.company_name ? ' (' + escHtml(d.company_name) + ')' : ''}</li>
          <li><strong>Status:</strong> ${escHtml(fLabel)}</li>
          <li><strong>Area:</strong> ${escHtml(d.service_area || `${d.city}, ${d.state}`)} · ZIP ${escHtml(d.base_zip)} (${d.radius_miles} mi)</li>
          <li><strong>Fee / Turnaround:</strong> ${d.fee_per_draw_usd ? '$' + d.fee_per_draw_usd : 'Quote'} · ${d.turnaround_hours}h${d.available_7_days ? ' · 7 days/wk' : ''}</li>
          <li><strong>Contact:</strong> ${escHtml(d.contact_email)}${d.contact_phone ? ' · ' + escHtml(d.contact_phone) : ''}</li>
        </ul>`,
      text: `New ${fLabel}: ${d.full_name} (${d.city}, ${d.state}, ZIP ${d.base_zip}) — ${d.contact_email}`,
    }),
  ]);

  return jsonResp({
    ok: true,
    id: saved.id,
    slug: saved.slug,
    founding_no: saved.founding_no || null,
    directory_url: dirUrl,
  });
}

async function handleRequestInspection(body, authHeader) {
  const parsed = sanitizeRequestInput(body);
  if (parsed.error === 'spam_detected') return jsonResp({ ok: true, status: 'received' }, 200);
  if (parsed.error) return jsonResp({ ok: false, error: parsed.error }, 400);

  const d = parsed.data;
  const geo = await lookupZip(d.property_zip);
  if (geo) {
    if (!d.property_city && geo.city) d.property_city = geo.city;
    if (!d.property_state && geo.state) d.property_state = geo.state;
  }

  let requesterUserId = null;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const uRes = await fetch(env('SUPABASE_URL').replace(/\/$/, '') + '/auth/v1/user', {
        headers: { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: authHeader },
        signal: AbortSignal.timeout(4000),
      });
      if (uRes.ok) {
        const uj = await uRes.json();
        if (uj && uj.id) requesterUserId = uj.id;
      }
    } catch (_) {}
  }

  // Resolve target inspector(s) to email
  let targets = [];
  if (d.inspector_id) {
    const got = await sbRest(
      '/rest/v1/construction_inspectors?select=id,full_name,company_name,contact_email,fee_per_draw_usd&id=eq.' + d.inspector_id + '&status=eq.active&limit=1',
      { method: 'GET' },
      true
    ).catch(() => []);
    if (Array.isArray(got) && got[0]) targets = got;
  } else {
    // Open request: match up to 3 nearest active inspectors by ZIP / state
    const matched = await sbRest(
      '/rest/v1/rpc/search_construction_inspectors',
      {
        method: 'POST',
        body: JSON.stringify({
          p_zip: d.property_zip,
          p_lat: geo ? geo.lat : null,
          p_lng: geo ? geo.lng : null,
          p_radius_miles: 75,
          p_state: null,
          p_specialty: d.inspection_type,
          p_limit: 3,
        }),
      },
      false
    ).catch(() => []);
    const ids = (Array.isArray(matched) ? matched : []).map((x) => x.id).filter(Boolean);
    if (ids.length) {
      const got = await sbRest(
        '/rest/v1/construction_inspectors?select=id,full_name,company_name,contact_email&id=in.(' + ids.join(',') + ')&status=eq.active',
        { method: 'GET' },
        true
      ).catch(() => []);
      if (Array.isArray(got)) targets = got;
    }
  }

  const inserted = await sbRest(
    '/rest/v1/inspection_requests',
    {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        ...d,
        requester_user_id: requesterUserId,
        status: targets.length ? 'sent' : 'new',
      }),
    },
    true
  );
  const reqRow = Array.isArray(inserted) ? inserted[0] : inserted;
  const typeLabel = SPECIALTY_LABELS[d.inspection_type] || d.inspection_type;
  const locStr = [d.property_city, d.property_state, d.property_zip].filter(Boolean).join(', ');

  const emailJobs = targets.map((t) =>
    sendResend({
      to: t.contact_email,
      replyTo: d.requester_email,
      subject: `New Draw Inspection Request in ${d.property_zip} (${typeLabel}) — Pegasus`,
      html: `<p>Hi ${escHtml(t.full_name)},</p>
        <p>A ${escHtml(d.requester_role)} on Pegasus Capital Network requested an inspection in <strong>${escHtml(locStr)}</strong>:</p>
        <ul>
          <li><strong>Type:</strong> ${escHtml(typeLabel)}${d.draw_number ? ' · ' + escHtml(d.draw_number) : ''}</li>
          <li><strong>Location:</strong> ${escHtml(locStr)}${d.property_address ? ' (' + escHtml(d.property_address) + ')' : ''}</li>
          ${d.target_date ? '<li><strong>Target date:</strong> ' + escHtml(d.target_date) + '</li>' : ''}
          <li><strong>Requester:</strong> ${escHtml(d.requester_name)}${d.requester_company ? ' — ' + escHtml(d.requester_company) : ''} (${escHtml(d.requester_email)}${d.requester_phone ? ' · ' + escHtml(d.requester_phone) : ''})</li>
          ${d.notes ? '<li><strong>Notes:</strong> ' + escHtml(d.notes) + '</li>' : ''}
        </ul>
        <p><strong>Reply directly to this email</strong> to confirm availability, fee, and turnaround directly with ${escHtml(d.requester_name)}. Pegasus charges zero referral fees.</p>`,
      text: `Hi ${t.full_name},\n\nNew inspection request in ${locStr} (${typeLabel}).\nRequester: ${d.requester_name} (${d.requester_email}${d.requester_phone ? ', ' + d.requester_phone : ''})\n${d.notes ? 'Notes: ' + d.notes + '\n' : ''}\nReply directly to this email to confirm availability and fee.\nPegasus Capital Network`,
    })
  );

  // Notify admin + confirm to requester
  emailJobs.push(
    sendResend({
      to: ADMIN_EMAIL,
      replyTo: d.requester_email,
      subject: `[Pegasus Inspection Request] ${locStr} — ${targets.length} inspector(s) notified`,
      html: `<p><strong>${escHtml(d.requester_name)}</strong> (${escHtml(d.requester_email)}) requested a <strong>${escHtml(typeLabel)}</strong> inspection in <strong>${escHtml(locStr)}</strong>. Notified ${targets.length} inspector(s): ${escHtml(targets.map((x) => x.full_name).join(', ') || 'None yet — open coverage request')}.</p>`,
      text: `${d.requester_name} (${d.requester_email}) requested ${typeLabel} in ${locStr}. Notified ${targets.length} inspector(s).`,
    }),
    sendResend({
      to: d.requester_email,
      replyTo: ADMIN_EMAIL,
      subject: `Inspection request received for ${d.property_zip} — Pegasus Capital Network`,
      html: `<p>Hi ${escHtml(d.requester_name)},</p>
        <p>Your <strong>${escHtml(typeLabel)}</strong> inspection request for <strong>${escHtml(locStr)}</strong> has been received${
          targets.length
            ? ` and sent directly to <strong>${escHtml(targets.map((x) => x.full_name).join(', '))}</strong>`
            : ' — our team is matching independent local inspectors covering your ZIP code'
        }.</p>
        <p>Inspectors reply directly to your email with confirmation and exact turnaround. Pegasus charges zero brokerage or draw fees.</p>`,
      text: `Hi ${d.requester_name},\n\nYour ${typeLabel} inspection request for ${locStr} has been received. Inspectors reply directly to your email.\nPegasus Capital Network`,
    })
  );

  await Promise.all(emailJobs);

  return jsonResp({
    ok: true,
    id: reqRow && reqRow.id,
    notified_count: targets.length,
    notified_names: targets.map((t) => t.full_name),
  });
}

export default async function handler(request) {
  const method = request.method;
  if (method !== 'GET' && method !== 'POST' && method !== 'HEAD') {
    return jsonResp({ ok: false, error: 'Method not allowed' }, 405);
  }
  try {
    if (method === 'GET' || method === 'HEAD') {
      const resp = await handleSearch(new URL(request.url));
      return method === 'HEAD' ? new Response(null, { status: resp.status, headers: resp.headers }) : resp;
    }
    let body;
    try {
      body = await request.json();
    } catch (_) {
      return jsonResp({ ok: false, error: 'Invalid JSON payload' }, 400);
    }
    const authHeader = request.headers.get('authorization') || '';
    const action = String((body && body.action) || '');
    if (action === 'list_inspector') return await handleListInspector(body, authHeader);
    if (action === 'request_inspection') return await handleRequestInspection(body, authHeader);
    return jsonResp({ ok: false, error: 'Unknown action' }, 400);
  } catch (err) {
    console.error('[inspection-api]', err && err.message);
    return jsonResp({ ok: false, error: 'Service temporarily unavailable. Please try again.' }, 503);
  }
}
