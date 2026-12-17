// ============================================================================
// PEGASUS NETWORK — Global outreach sender (scheduled, hourly)
// netlify/functions/outreach-sender.js
//
// Sends ONE personalized, plain-text invitation per queued inbox in
// pn_invite_consent (source from pn_settings 'outreach_global'), at a ramped
// daily cap inside a UTC send window. Server-side only (service_role + Resend
// REST) — no per-email approvals.
//
// Safety:
//   * Before each run it checks the delivery status of recently sent emails in
//     Resend (GET /emails/:id) and records bounced/complained. If the bounce
//     rate exceeds max_bounce_rate (after min_sample sends) or complaints exceed
//     max_complaints, it sets paused=true in pn_settings and stops.
//   * Only rows with status='invited' and never sent; opt-outs are never mailed.
//   * Direct inboxes get a /yes?t= consent link (POST-confirmed, scanner-proof);
//     shared/general inboxes never get a consent link (no account for info@).
//
//   * Rows carrying metadata.award (ranked lenders, written at queue time only
//     when the inbox's domain matches the lender's own website) get the ranking
//     / Top Lenders 2025 email with their place instead of the general invite.
//
// Settings (pn_settings.key='outreach_global', jsonb):
//   { source, priority_sources:[...], paused, start_date:'YYYY-MM-DD',
//     ramp:[{from_day,cap}], send_hours_utc:[start,end), max_bounce_rate,
//     max_complaints, min_sample, company_spacing_days }
//   priority_sources are sent before source; the daily cap, health checks and
//   company spacing cover all of them together.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PEGASUS_RESEND_API_KEY
// ============================================================================
"use strict";

const ORIGIN = "https://pegasuscapitalnetwork.com";
const FROM = "Pegasus Capital Network <invites@pegasuscapitalnetwork.com>";
const REPLY_TO = "info@pegasuscapitalnetwork.com";
const ADDRESS = "Pegasus Capital Network · 150 E Olive Ave, Unit 112, Burbank, CA 91502";
const SETTINGS_KEY = "outreach_global";
const MAX_STATUS_CHECKS = 40;   // per run (Resend rate limit 10 req/s)
const MAX_SENDS_PER_RUN = 20;   // keeps a run well inside the 30 s limit

function need(name){ const v = process.env[name]; if(!v) throw new Error("Missing env "+name); return v; }
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));

async function sb(path, opts){
  const url = need("SUPABASE_URL").replace(/\/$/,"");
  const key = need("SUPABASE_SERVICE_ROLE_KEY");
  const h = Object.assign({ apikey:key, Authorization:"Bearer "+key, "Content-Type":"application/json", Accept:"application/json" }, (opts&&opts.headers)||{});
  const res = await fetch(url+path, Object.assign({}, opts, { headers:h }));
  if(!res.ok){ const t=await res.text().catch(()=> ""); throw new Error(path.split("?")[0]+" "+res.status+" "+t.slice(0,160)); }
  if(res.status===204) return null;
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}
async function count(path){
  const url = need("SUPABASE_URL").replace(/\/$/,""), key = need("SUPABASE_SERVICE_ROLE_KEY");
  const res = await fetch(url+path, { method:"HEAD", headers:{ apikey:key, Authorization:"Bearer "+key, Prefer:"count=exact" } });
  const m = String(res.headers.get("content-range")||"").match(/\/(\d+)$/);
  return m ? parseInt(m[1],10) : 0;
}
function resendKey(){ const k = process.env.PEGASUS_RESEND_API_KEY || process.env.RESEND_API_KEY; if(!k) throw new Error("Missing PEGASUS_RESEND_API_KEY"); return k; }

async function loadSettings(){
  const rows = await sb("/rest/v1/pn_settings?select=value&key=eq."+SETTINGS_KEY+"&limit=1");
  return (rows && rows[0] && rows[0].value) || null;
}
async function saveSettings(s){
  await sb("/rest/v1/pn_settings?key=eq."+SETTINGS_KEY, { method:"PATCH", headers:{ Prefer:"return=minimal" }, body: JSON.stringify({ value:s, updated_at:new Date().toISOString() }) });
}
function capFor(s, now){
  const start = new Date((s.start_date||"2100-01-01")+"T00:00:00Z");
  if(now < start) return 0;
  const day = Math.floor((now - start)/864e5);
  let cap = 0;
  for(const r of (s.ramp||[])){ if(day >= (r.from_day||0)) cap = r.cap||0; }
  return cap;
}

// ── Delivery feedback: record bounced/complained for recent sends ──────────
function srcFilter(sources){ return "source=in.("+sources.map(encodeURIComponent).join(",")+")"; }
async function checkDeliveries(sources){
  const since = new Date(Date.now()-72*3600e3).toISOString();
  const rows = await sb("/rest/v1/pn_invite_consent?select=id,resend_id,delivery_status&"+srcFilter(sources)+
    "&resend_id=not.is.null&last_sent_at=gte."+encodeURIComponent(since)+
    "&or=(delivery_status.is.null,delivery_status.in.(queued,sent,delivery_delayed,scheduled))&order=delivery_checked_at.asc.nullsfirst&limit="+MAX_STATUS_CHECKS);
  let checked = 0;
  for(const r of (rows||[])){
    try{
      const res = await fetch("https://api.resend.com/emails/"+encodeURIComponent(r.resend_id), { headers:{ Authorization:"Bearer "+resendKey() } });
      if(!res.ok) continue;
      const j = await res.json();
      const ev = String(j.last_event||"").toLowerCase() || null;
      const patch = { delivery_status: ev, delivery_checked_at: new Date().toISOString() };
      // A bounce or complaint ends all contact with this address.
      if(ev==="bounced" || ev==="complained") patch.status = "opted_out", patch.opted_out_at = new Date().toISOString();
      await sb("/rest/v1/pn_invite_consent?id=eq."+r.id, { method:"PATCH", headers:{ Prefer:"return=minimal" }, body: JSON.stringify(patch) });
      checked++;
    }catch(_){}
    await sleep(120);
  }
  const src = srcFilter(sources);
  const [sent, bounced, complained] = await Promise.all([
    count("/rest/v1/pn_invite_consent?select=id&"+src+"&resend_id=not.is.null"),
    count("/rest/v1/pn_invite_consent?select=id&"+src+"&delivery_status=eq.bounced"),
    count("/rest/v1/pn_invite_consent?select=id&"+src+"&delivery_status=eq.complained")
  ]);
  return { checked, sent, bounced, complained };
}

// ── Message ────────────────────────────────────────────────────────────────
function firstName(r){ const m=r.metadata||{}; const f=String(m.first_name||"").trim(); return f || String(r.full_name||"").trim().split(/\s+/)[0] || ""; }
function whyLine(r){
  const m = r.metadata||{}, co = r.company||"your company", cat = String(m.cat_label||"").toLowerCase();
  const us = /united states/i.test(r.state||"") || /^[A-Z]{2}$/.test(String(m.state_code||""));
  const abroad = us ? "" : " The network is U.S.-based and is starting to welcome developers, lenders, and capital partners from outside the U.S.";
  if(/lender|credit|broker/.test(cat)) return "Lenders and credit funds like "+co+" sit at the center of the network — developers and sponsors here are looking for financing partners."+abroad;
  if(/invest/.test(cat)) return "Investment firms like "+co+" are exactly who our developers, lenders, and sponsors want to meet."+abroad;
  return "Developers like "+co+" are exactly who our lenders and capital partners want to meet."+abroad;
}
const fmtInt = (n)=>Math.round(Number(n)).toLocaleString("en-US");
function fmtUsdLong(n){
  const v = Number(n); if(!Number.isFinite(v) || v<=0) return "";
  if(v>=1e9) return "$"+(v/1e9).toFixed(1)+" billion";
  if(v>=1e6) return "$"+(v/1e6).toFixed(1)+" million";
  return "$"+fmtInt(v);
}
// Ranked lender: tell them their place. metadata.award =
//   { rank, volume_usd, count, labels:["Top 100 U.S. Mortgage Lenders 2025 (#46)", …],
//     verify_domain } — labels empty when ranked but not an award honoree.
// Campaign tag on links to public pages (never on /yes or /unsubscribe, which
// carry the token), so site analytics (migration 101) can attribute visits.
// Founding offer (migration 104) & live page views — refreshed once per run.
let PERK_SPOTS = 0;
let INSPECTOR_SPOTS = 50;
let VIEW_COUNTS = new Map();
let LIVE_DEALS_COUNT = 0;
function perkLine(spots){
  const n = spots == null ? PERK_SPOTS : Number(spots) || 0;
  return n > 0 ? " The first 50 companies to claim their page are Featured free for 60 days at the top of their directory and search results ("+n+" spots left)." : "";
}
function viewsFor(slug, opts){
  if(opts && opts.views != null) return Number(opts.views) || 0;
  return slug ? (VIEW_COUNTS.get(slug) || 0) : 0;
}
function liveDealsCount(opts){
  if(opts && opts.liveDeals != null) return Number(opts.liveDeals) || 0;
  return LIVE_DEALS_COUNT || 0;
}
function utm(url, r){ return url+(url.indexOf("?")>=0?"&":"?")+"utm_source=email&utm_medium=outreach&utm_campaign="+encodeURIComponent(r.source||"outreach"); }
function buildAwardEmail(r, footer, unsub, opts){
  const m = r.metadata||{}, a = m.award||{}, co = r.company||"your company";
  const slug = m.presence_slug, rank = fmtInt(a.rank);
  const labels = Array.isArray(a.labels) ? a.labels.filter(Boolean) : [];
  const vol = fmtUsdLong(a.volume_usd), cnt = Number(a.count)>0 ? fmtInt(a.count) : "";
  const views = viewsFor(slug, opts);
  const greet = m.mailbox==="direct" && firstName(r) ? "Hi "+firstName(r)+"," : "Hello,";
  const fact = "In 2025, "+co+" originated "+(vol||"its mortgage volume")+(cnt?" across "+cnt+" loans":"")+
    ", according to public Home Mortgage Disclosure Act (HMDA) data. That places it #"+rank+" among U.S. mortgage lenders by origination volume.";
  const viewLine = views >= 3 ? "\n\nYour company page on Pegasus was viewed "+fmtInt(views)+" times in the last 30 days by borrowers, brokers, and capital partners." : "";
  const claim = co+" also has a free page on Pegasus Capital Network: "+utm(ORIGIN+"/business/"+slug, r)+"\n"+
    "Claim it in 1 click with Google, Apple, or your work email (no password required)"+(a.verify_domain ? " — accounts on @"+a.verify_domain+" are verified instantly" : "")+"."+perkLine(opts&&opts.perkSpots)+" Claim it here:\n"+
    utm(ORIGIN+"/claim?presence="+encodeURIComponent(slug), r);
  const dealsLine = "You can also browse live anonymized borrower scenarios seeking quotes at "+utm(ORIGIN+"/deals", r)+" (zero referral or brokerage fees).";
  const about = "Pegasus Capital Network (pegasuscapitalnetwork.com) is a professional network for real estate developers, lenders, brokers, and capital partners. The ranking reflects 2025 origination volume reported under HMDA, aggregated by Pegasus; it is not a paid listing.";
  let subject, body;
  if(labels.length){
    subject = co+" named to Pegasus Top Lenders 2025 (#"+rank+")";
    body = greet+"\n\nCongratulations — "+co+" has been named to Pegasus Top Lenders 2025, our recognition of the largest U.S. mortgage lenders:\n"+
      labels.map(l=>"  • "+l).join("\n")+"\n\n"+fact+viewLine+"\n\n"+
      "Your honoree page has the official award badge for your website and a ready-to-use press release:\n"+utm(ORIGIN+"/awards/top-lenders-2025/"+encodeURIComponent(slug), r)+"\n"+
      "The badge and press materials are free to use. No membership or payment is required.\n\n"+claim+"\n\n"+dealsLine+"\n\n"+about+"\n\n"+footer;
  } else {
    subject = co+" ranked #"+rank+" among U.S. mortgage lenders (2025)";
    body = greet+"\n\n"+fact+viewLine+"\n\n"+
      "The full ranking and a free \"Ranked by Pegasus\" badge for your website are here:\n"+utm(ORIGIN+"/rankings/badge/"+encodeURIComponent(slug), r)+"\n\n"+claim+"\n\n"+dealsLine+"\n\n"+about+"\n\n"+footer;
  }
  return { subject, text: body, unsub };
}
// Scenario match: a borrower's file fits this (unclaimed) lender's stated
// appetite. We never reveal the borrower; the lender claims the page to see
// matching scenarios and respond. Minimal, one-time, opt-out in the footer.
function buildScenarioInvite(r, footer, unsub, opts){
  const m = r.metadata||{}, co = r.company||"your firm", slug = m.presence_slug;
  const claim = utm(ORIGIN+"/claim?presence="+encodeURIComponent(slug), r);
  const page = utm(ORIGIN+"/business/"+slug, r);
  const deals = utm(ORIGIN+"/deals", r);
  const subject = "A borrower on Pegasus matches "+co+"'s lending";
  const body = "Hello,\n\nA borrower on Pegasus Capital Network submitted a financing scenario that lines up with what "+co+" lends on, based on the public information on your website. We can't share the borrower's details until "+co+" is on the platform and both sides agree to connect.\n\n"+co+" has a free page here: "+page+"\nClaim it in 1 click with Google, Apple, or your work email (no password needed) to view matching scenarios and respond directly."+perkLine(opts&&opts.perkSpots)+" Claim it here:\n"+claim+"\n\nYou can also preview anonymized open borrower requests on Live Deals:\n"+deals+"\n\nPegasus is a professional network for lenders, borrowers and brokers. It charges no referral or success fees, and lenders quote each file directly. An appetite match is a signal, not an approval.\n\n"+footer;
  return { subject, text: body, unsub };
}
// Realtor invite (warm list from the WCCM CRM). Personal, one email each, with
// a direct link to claim and edit their own directory listing.
function buildRealtorEmail(r){
  const m=r.metadata||{}, f=firstName(r)||"there";
  const unsub = ORIGIN+"/unsubscribe?t="+r.token;
  const claim = utm(ORIGIN+"/claim-realtor?agent="+encodeURIComponent(m.agent_slug||""), r);
  const calcs = utm(ORIGIN+"/calculators", r);
  const subject = (firstName(r)?firstName(r)+", your":"Your")+" Pegasus agent profile is ready to claim";
  const text =
    "Hi "+f+",\n\n"+
    "You're listed in the Pegasus Capital Network real estate directory — we built a profile for you from public information, and it's live now.\n\n"+
    "Claiming it is free and takes 15 seconds with 1-click Google, Apple, or email sign-in (no password needed):\n"+
    "  - It already exists: nothing to set up from scratch.\n"+
    "  - You control it: add your photo and specialties, update your brokerage, and choose what contact details show publicly.\n"+
    "  - Investor tools included: share our free DSCR, Fix & Flip, Bridge, and Construction calculators with clients ("+calcs+") and connect deals directly to active lenders.\n\n"+
    "Claim your profile here:\n"+claim+"\n\n"+
    "Pegasus Capital Network (pegasuscapitalnetwork.com) is a professional network for real estate, lending and capital.\n\n"+
    "Best regards,\nPegasus Capital Network\n\n"+
    "You are receiving this one-time note because you're listed in the Pegasus real estate directory. We will not follow up unless you reply.\n"+ADDRESS+"\nUnsubscribe: "+unsub;
  return { subject, text, unsub };
}
// Independent Construction Draw Inspector invite (Founding Inspector #1–#50).
function buildInspectorEmail(r, opts){
  const m = r.metadata || {};
  const f = m.mailbox === "direct" && firstName(r) ? firstName(r) : "";
  const co = r.company || "your team";
  const st = String(r.state || m.state_code || "").trim();
  const area = st && st !== "US" ? " in " + st : "";
  const domain = m.source_domain || String(r.email.split("@")[1] || "");
  const unsub = ORIGIN + "/unsubscribe?t=" + r.token;
  const spots = opts && opts.inspectorSpots != null ? Number(opts.inspectorSpots) : INSPECTOR_SPOTS;
  const listUrl = utm(ORIGIN + "/inspections", r) + "#list";
  const spotTxt = spots > 0 ? " (" + spots + " of 50 Founding spots remaining)" : "";
  const subject = r.company
    ? r.company + " — Founding Inspector listing on Pegasus Capital Network"
    : "Founding Inspector listing on Pegasus Capital Network";
  const text =
    (f ? "Hi " + f + "," : "Hello,") + "\n\n" +
    "We just launched Construction Inspections & Draw Management on Pegasus Capital Network (pegasuscapitalnetwork.com) — a direct directory where private, fix-and-flip, and ground-up construction lenders find independent draw inspectors by ZIP code.\n\n" +
    "Because " + co + " handles construction draw and progress inspections" + area + ", we'd like to invite you to claim a free Founding Inspector listing" + spotTxt + ":\n" +
    "  - Priority placement when lenders and developers search your ZIP code and radius.\n" +
    "  - Zero referral fees or per-draw cuts — lenders send draw requests straight to your inbox.\n" +
    "  - Built for independent, conflict-free inspectors with transparent pricing and fast photo turnaround.\n\n" +
    "Publish your coverage ZIP, per-draw fee, and turnaround in 2 minutes:\n" + listUrl + "\n\n" +
    "Pegasus Capital Network connects 2,900+ lending, real estate, and construction firms across the U.S.\n\n" +
    "Best regards,\nPegasus Capital Network\n\n" +
    "You are receiving this one-time note because this address is published on " + domain + " as a business contact. We will not follow up unless you reply.\n" +
    ADDRESS + "\nUnsubscribe: " + unsub;
  return { subject, text, unsub };
}
// Business Broker & Franchise Consultant invite (Franchises & Businesses for Sale).
function buildFranchiseBrokerEmail(r){
  const m = r.metadata || {};
  const isConsultant = m.kind === "franchise_consultant";
  const f = m.mailbox === "direct" && firstName(r) ? firstName(r) : "";
  const co = r.company || "your firm";
  const st = String(r.state || m.state_code || "").trim();
  const area = st && st !== "US" ? " in " + st : "";
  const domain = m.source_domain || String(r.email.split("@")[1] || "");
  const unsub = ORIGIN + "/unsubscribe?t=" + r.token;
  const boardUrl = utm(ORIGIN + "/franchises-for-sale", r);
  const submitUrl = utm(ORIGIN + "/franchises-for-sale", r) + "#submit";
  const subject = isConsultant
    ? (r.company ? r.company + " — SBA financing & franchise resales on Pegasus" : "Franchise resales & SBA buyer financing on Pegasus")
    : (r.company ? r.company + " — list " + (st && st !== "US" ? st + " " : "") + "franchises & businesses free (0% fees)" : "List franchises & businesses for sale free on Pegasus");
  const body = isConsultant
    ? (f ? "Hi " + f + "," : "Hello,") + "\n\n" +
      "We just launched Franchises & Businesses for Sale on Pegasus Capital Network (" + boardUrl + ") — pairing active franchise resales and operating businesses with SBA 7(a), acquisition, and commercial real estate financing tools.\n\n" +
      "Because " + co + " works directly with franchise buyers and owners" + area + ", I wanted to share two ways this can help your clients:\n" +
      "  - Built-in SBA 7(a) & acquisition financing estimator on every deal dossier (with direct financing support across CA, FL, TX, and nationwide).\n" +
      "  - 100% free confidential listing board for franchise resales and buyer mandates — zero monthly listing fees and zero platform brokerage commissions.\n" +
      "  - Built-in NDA Deal Rooms so sellers and buyers can exchange P&Ls and FDD packages privately.\n\n" +
      "Explore the board or submit a buyer mandate / resale free here:\n" + submitUrl + "\n\n" +
      "Or simply reply if you'd like to introduce a buyer needing SBA / acquisition financing or share 1–2 blind summaries for our team to post with full credit to " + co + ".\n\n" +
      "Best regards,\nAnatoliy Kanevsky\nFounder, Pegasus Capital Network\n\n" +
      "You are receiving this one-time note because this address is published on " + domain + " as a business contact. We will not follow up unless you reply.\n" +
      ADDRESS + "\nUnsubscribe: " + unsub
    : (f ? "Hi " + f + "," : "Hello,") + "\n\n" +
      "We just launched Franchises & Businesses for Sale on Pegasus Capital Network (" + boardUrl + ") — built specifically to pair active franchise resales and operating businesses" + area + " with finance-ready buyers.\n\n" +
      "Because " + co + " represents business and franchise sellers" + area + ", you can add extra exposure for your active deals with zero portal fees:\n" +
      "  - 100% free to list — zero monthly listing fees and zero platform brokerage or success fees.\n" +
      "  - Blind / Confidential mode by default — exact brand names and addresses stay hidden until NDA execution inside our built-in NDA Deal Rooms.\n" +
      "  - Built-in SBA 7(a) & acquisition financing calculator right inside every listing dossier so buyers can get pre-qualified faster (active commercial/mortgage financing in CA, FL, and TX).\n\n" +
      "Post a confidential listing in 60 seconds here:\n" + submitUrl + "\n\n" +
      "Or simply reply with 1–2 blind summaries and our team will publish them with full credit and direct routing back to " + co + ".\n\n" +
      "Best regards,\nAnatoliy Kanevsky\nFounder, Pegasus Capital Network\n\n" +
      "You are receiving this one-time note because this address is published on " + domain + " as a business contact. We will not follow up unless you reply.\n" +
      ADDRESS + "\nUnsubscribe: " + unsub;
  return { subject, text: body, unsub };
}
function buildEmail(r, opts){
  const m = r.metadata||{};
  if(m.kind==="inspector") return buildInspectorEmail(r, opts);
  if(m.kind==="franchise_broker" || m.kind==="franchise_consultant") return buildFranchiseBrokerEmail(r);
  if(m.kind==="realtor" && m.agent_slug) return buildRealtorEmail(r);
  const slug = m.presence_slug || "";
  const page = slug ? utm(ORIGIN+"/business/"+slug, r) : null;
  const claimUrl = slug ? utm(ORIGIN+"/claim?presence="+encodeURIComponent(slug), r) : null;
  const unsub = ORIGIN+"/unsubscribe?t="+r.token;
  const domain = m.source_domain || String(r.email.split("@")[1]||"");
  const views = viewsFor(slug, opts);
  const cat = String(m.cat_label||"").toLowerCase();
  const isLender = /lender|credit|mortgage|bank|broker|capital/.test(cat);
  const dealsN = liveDealsCount(opts);
  const intro = "Pegasus Capital Network (pegasuscapitalnetwork.com) connects 2,900+ real estate lenders, developers, brokers, and capital partners — including U.S. mortgage lenders ranked by 2025 HMDA origination volume, live borrower financing requests, and instant lender matching (zero referral fees).";
  const viewsHook = views >= 3
    ? "Your company page for "+(r.company||"your team")+" on Pegasus was viewed "+fmtInt(views)+" times in the last 30 days by borrowers, brokers, and capital partners."
    : "";
  const pageLine = page
    ? (viewsHook ? viewsHook+"\n" : "We've built a free public profile for "+(r.company||"your company")+" from your website: ")+page+"\n"+
      "Claim it free in 1 click with Google, Apple, or your work email (no password needed) to update your programs and receive direct inquiries:"+perkLine(opts&&opts.perkSpots)+"\n"+claimUrl
    : "";
  const valueHook = isLender
    ? "Browse "+(dealsN>0 ? fmtInt(dealsN)+" open anonymized borrower deals" : "open anonymized borrower deals")+" seeking terms right now: "+utm(ORIGIN+"/deals", r)
    : "Run free DSCR, Fix & Flip, Bridge, or Construction deal numbers and match with active lenders in 60 seconds: "+utm(ORIGIN+"/calculators", r);
  const footer = "Best regards,\nPegasus Capital Network\n\nYou are receiving this one-time note because this address is published on "+domain+" as a business contact. We will not follow up unless you reply.\n"+ADDRESS+"\nUnsubscribe: "+unsub;
  if(m.scenario_match && slug) return buildScenarioInvite(r, footer, unsub, opts);
  if(m.award && Number(m.award.rank) >= 1 && slug) return buildAwardEmail(r, footer, unsub, opts);
  let subject, text;
  if(m.mailbox === "direct"){
    const f = firstName(r);
    subject = views >= 3 && r.company
      ? r.company+" on Pegasus ("+fmtInt(views)+" views in the last 30 days)"
      : (r.company ? r.company+" — free profile & deal flow on Pegasus" : "Pegasus Capital Network");
    text = "Hi "+(f||"there")+",\n\n"+(pageLine ? pageLine+"\n\n" : "")+whyLine(r)+"\n\n"+valueHook+"\n\n"+intro+"\n\n"+
      "Prefer a free personal profile as well? Confirm in one click here and we'll send a private preview link (nothing goes live until you approve it):\n"+ORIGIN+"/yes?t="+r.token+"\n\nNot interested? Simply ignore this email.\n\n"+footer;
  } else {
    const name = String(r.full_name||"").trim(), title = String(m.title||"").trim();
    subject = views >= 3 && r.company
      ? (name ? "For "+name+" — " : "")+r.company+" on Pegasus ("+fmtInt(views)+" views in 30 days)"
      : (name ? "For "+name+" — " : "")+(r.company||"Your company")+" on Pegasus Capital Network";
    text = "Hello,\n\n"+(name ? "Could you please pass this note to "+name+(title?", "+title:"")+"? Thank you.\n\n"+firstName(r)+" — " : "")+
      (pageLine ? pageLine+"\n\n" : "")+whyLine(r)+"\n\n"+valueHook+"\n\n"+intro+"\n\n"+
      "Prefer a personal profile? Create one free in 1 click: "+utm(ORIGIN+"/signup.html", r)+" — or simply reply to this email.\n\n"+footer;
  }
  return { subject, text, unsub };
}
async function send(r){
  const { subject, text, unsub } = buildEmail(r);
  const res = await fetch("https://api.resend.com/emails", {
    method:"POST",
    headers:{ Authorization:"Bearer "+resendKey(), "Content-Type":"application/json", "Idempotency-Key":"outreach-"+r.id },
    body: JSON.stringify({ from:FROM, to:[r.email], reply_to:REPLY_TO, subject, text,
      headers:{ "List-Unsubscribe":"<"+unsub+">", "List-Unsubscribe-Post":"List-Unsubscribe=One-Click" },
      tags:[{ name:"campaign", value:String(r.source||"outreach").replace(/[^a-zA-Z0-9_-]/g,"_") }] })
  });
  if(!res.ok){ const t=await res.text().catch(()=> ""); throw new Error("resend "+res.status+" "+t.slice(0,160)); }
  const j = await res.json();
  return j.id || null;
}

exports.handler = async () => {
  const out = { ran:false, reason:null, sent:0, failed:0, cap:0, sent_today:0, health:null, errors:[] };
  try{
    const s = await loadSettings();
    try{ const n = await sb("/rest/v1/rpc/founding_perk_spots_left", { method:"POST", body:"{}" }); PERK_SPOTS = Number(n)||0; }catch(_){ PERK_SPOTS = 0; }
    try{ const n = await sb("/rest/v1/rpc/founding_inspector_spots_left", { method:"POST", body:"{}" }); INSPECTOR_SPOTS = Number(n)||0; }catch(_){ INSPECTOR_SPOTS = 0; }
    try{ LIVE_DEALS_COUNT = await count("/rest/v1/financing_requests?select=id&status=eq.open"); }catch(_){ LIVE_DEALS_COUNT = 0; }
    VIEW_COUNTS = new Map();
    if(!s || !s.source){ out.reason="no settings"; return done(out); }
    const sources = [...new Set([].concat(s.priority_sources||[], s.source).filter(x=>/^[a-z0-9_-]+$/i.test(String(x||""))))];
    out.health = await checkDeliveries(sources);
    const h = out.health;
    const minSample = s.min_sample||40;
    if(!s.paused && h.sent >= minSample && h.bounced/h.sent > (s.max_bounce_rate||0.05)){
      s.paused = true; s.paused_reason = "bounce rate "+(100*h.bounced/h.sent).toFixed(1)+"% over "+h.sent+" sends"; s.paused_at = new Date().toISOString();
      await saveSettings(s);
    }
    if(!s.paused && h.complained > (s.max_complaints==null?1:s.max_complaints)){
      s.paused = true; s.paused_reason = h.complained+" spam complaints"; s.paused_at = new Date().toISOString();
      await saveSettings(s);
    }
    if(s.paused){ out.reason="paused: "+(s.paused_reason||"manual"); return done(out); }

    const now = new Date();
    const [hStart, hEnd] = s.send_hours_utc || [14,22];
    const hr = now.getUTCHours();
    if(hr < hStart || hr >= hEnd){ out.reason="outside send window"; return done(out); }
    out.cap = capFor(s, now);
    if(!out.cap){ out.reason="not started"; return done(out); }
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    out.sent_today = await count("/rest/v1/pn_invite_consent?select=id&"+srcFilter(sources)+"&last_sent_at=gte."+encodeURIComponent(dayStart));
    const remaining = Math.max(0, out.cap - out.sent_today);
    const runsLeft = Math.max(1, hEnd - hr);
    const quota = Math.min(MAX_SENDS_PER_RUN, Math.ceil(remaining / runsLeft));
    if(!quota){ out.reason="daily cap reached"; return done(out); }

    // Never mail several colleagues at one company close together — it reads as
    // a blast and invites complaints. At most one invitation per company per
    // company_spacing_days (default 3); later colleagues wait their turn.
    const spacingDays = s.company_spacing_days==null ? 3 : s.company_spacing_days;
    const coKey = (r)=>String(r.company||r.email.split("@")[1]||"").trim().toLowerCase();
    const recent = await sb("/rest/v1/pn_invite_consent?select=company,email&"+srcFilter(sources)+
      "&last_sent_at=gte."+encodeURIComponent(new Date(Date.now()-spacingDays*864e5).toISOString())+"&limit=2000");
    const busy = new Set((recent||[]).map(coKey));
    // Companies whose pages already get real visitors go first: they are the
    // warmest prospects (and see "viewed N times" on their page).
    let viewedFirst = [];
    try{
      const viewed = await sb("/rest/v1/rpc/outreach_viewed_slugs", { method:"POST", body: JSON.stringify({ p_days:30, p_limit:200 }) });
      const slugs = [];
      for(const v of (viewed||[])){
        const sl = String(v.slug||"");
        if(/^[a-z0-9][a-z0-9-]*$/.test(sl)){
          slugs.push(sl);
          if(Number(v.views) > 0) VIEW_COUNTS.set(sl, Number(v.views));
        }
      }
      if(slugs.length){
        viewedFirst = await sb("/rest/v1/pn_invite_consent?select=id,token,email,full_name,company,state,source,metadata&source=eq."+encodeURIComponent(s.source)+
          "&status=eq.invited&last_sent_at=is.null&metadata->>presence_slug=in.("+slugs.slice(0,150).join(",")+")&order=priority.asc.nullslast,created_at.asc&limit=200") || [];
        const rank = new Map(slugs.map((x,i)=>[x,i]));
        viewedFirst.sort((a,b)=>(rank.get((a.metadata||{}).presence_slug)??999)-(rank.get((b.metadata||{}).presence_slug)??999));
      }
    }catch(_){ viewedFirst = []; }
    out.viewed_candidates = viewedFirst.length;
    // Priority campaigns (e.g. Top Lenders award notices) go before everything else.
    let priority = [];
    for(const ps of sources.filter(x=>x!==s.source)){
      const got = await sb("/rest/v1/pn_invite_consent?select=id,token,email,full_name,company,state,source,metadata&source=eq."+encodeURIComponent(ps)+
        "&status=eq.invited&last_sent_at=is.null&order=priority.asc.nullslast,created_at.asc&limit=200");
      priority = priority.concat(got||[]);
    }
    out.priority_candidates = priority.length;
    const regular = await sb("/rest/v1/pn_invite_consent?select=id,token,email,full_name,company,state,source,metadata&source=eq."+encodeURIComponent(s.source)+
      "&status=eq.invited&last_sent_at=is.null&order=priority.asc.nullslast,created_at.asc&limit=500");
    const seenIds = new Set(priority.concat(viewedFirst).map(r=>r.id));
    const candidates = priority.concat(viewedFirst).concat((regular||[]).filter(r=>!seenIds.has(r.id)));
    const rows = [];
    for(const r of (candidates||[])){
      if(rows.length >= quota) break;
      const isIndividual = (r.metadata||{}).kind==="realtor";
      if(!isIndividual){ const k = coKey(r); if(busy.has(k)) continue; busy.add(k); }
      rows.push(r);
    }
    out.ran = true;
    for(const r of (rows||[])){
      try{
        const id = await send(r);
        await sb("/rest/v1/pn_invite_consent?id=eq."+r.id, { method:"PATCH", headers:{ Prefer:"return=minimal" },
          body: JSON.stringify({ last_sent_at:new Date().toISOString(), send_count:1, resend_id:id, delivery_status:"sent" }) });
        out.sent++;
      }catch(e){
        out.failed++; out.errors.push(String(r.email).replace(/(^.).*(@.*$)/,"$1***$2")+": "+(e&&e.message||String(e)));
        const msg = String(e&&e.message);
        // Rate-limited or auth/quota problem: stop this run, retry next hour.
        if(/resend (429|401|403)/.test(msg)) break;
        // Address rejected by Resend validation (422): never retry this row.
        if(/resend 422/.test(msg)){
          await sb("/rest/v1/pn_invite_consent?id=eq."+r.id, { method:"PATCH", headers:{ Prefer:"return=minimal" },
            body: JSON.stringify({ last_sent_at:new Date().toISOString(), delivery_status:"rejected" }) }).catch(()=>{});
        }
      }
      await sleep(200);
    }
  }catch(e){ out.errors.push("fatal: "+(e&&e.message||String(e))); }
  return done(out);
};
function done(out){
  console.log("[outreach-sender]", JSON.stringify(out));
  return { statusCode:200, headers:{ "Content-Type":"application/json" }, body: JSON.stringify(out) };
}

// Exposed for local template checks only.
exports._buildEmail = buildEmail;
