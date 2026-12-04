// PEGASUS NETWORK — Announce funding raises on LinkedIn + Facebook (scheduled)
//
// Picks funding requests the founder agreed to announce (public_consent) that
// the database trigger already posted to the Network Feed (migration 112), and
// schedules one post per raise on the Pegasus Capital Network brand in
// Metricool (LinkedIn + Facebook), linking to the feed post.
// social_status: null (waiting) → "scheduled" | "error" (social_error says why).
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//      METRICOOL_TOKEN (Metricool → Settings → API; without it nothing is sent),
//      optional METRICOOL_USER_ID (default 4952877), METRICOOL_BLOG_ID (default
//      6769820 = "Pegasus Capital Network" brand), METRICOOL_NETWORKS
//      (default "linkedin,facebook").
// Schedule: netlify.toml [functions."announce-social"]

const ORIGIN = "https://pegasuscapitalnetwork.com";
const MAX_PER_RUN = 5;

function need(name){ const v = process.env[name]; if(!v) throw new Error("Missing env "+name); return v; }
async function sb(path, opts){
  const url = need("SUPABASE_URL").replace(/\/$/,"");
  const key = need("SUPABASE_SERVICE_ROLE_KEY");
  const h = Object.assign({ apikey:key, Authorization:"Bearer "+key, "Content-Type":"application/json", Accept:"application/json" }, (opts&&opts.headers)||{});
  const res = await fetch(url+path, Object.assign({}, opts, { headers:h, signal:AbortSignal.timeout(8000) }));
  if(!res.ok){ const t=await res.text().catch(()=> ""); throw new Error(path.split("?")[0]+" "+res.status+" "+t.slice(0,160)); }
  if(res.status===204) return null;
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}
function clean(s, n){ return String(s||"").replace(/\s+/g," ").trim().slice(0,n); }
// Long text: never cut mid-word or mid-sentence. If over n, end at the last
// full sentence inside n; with no sentence end, at the last word plus "…".
function clip(s, n){
  const t = String(s||"").replace(/\s+/g," ").trim();
  if(t.length <= n) return t;
  const head = t.slice(0, n);
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  if(end > n*0.5) return head.slice(0, end+1);
  return head.slice(0, head.lastIndexOf(" ")).replace(/[,;:]$/,"") + "…";
}

function postText(r){
  const company = clean(r.company_name, 120);
  const stage = clean(r.stage, 30);
  const head = company + " is raising" + (stage ? " a " + stage + " round" : "") + ".";
  const meta = [stage, r.raising_amount ? "Raising " + clean(r.raising_amount, 40) : "", clean(r.sector, 90), clean(r.location, 60)].filter(Boolean).join(" · ");
  const parts = [head, clip(r.one_liner, 300)];
  if(meta) parts.push(meta);
  if(r.traction) parts.push("Traction: " + clip(r.traction, 600));
  parts.push("Meet the company on Pegasus AI: " + ORIGIN + "/feed/post/" + r.announce_signal_id);
  parts.push("Published at the company's request. Pegasus makes introductions only. Not an offer of securities.");
  parts.push("#startups #venturecapital #fundraising #PegasusAI");
  return parts.join("\n\n");
}

function laLocal(date){
  // "YYYY-MM-DDTHH:mm:ss" in America/Los_Angeles for Metricool publicationDate.
  const f = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
  const p = Object.fromEntries(f.formatToParts(date).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day+"T"+(p.hour==="24"?"00":p.hour)+":"+p.minute+":"+p.second;
}

function productText(r){
  const needs = { customers:"customers", pilots:"pilot partners", investment:"investors", partners:"resellers and partners", acquisition:"a strategic buyer" };
  const want = (r.intents||[]).map(i=>needs[i]).filter(Boolean).join(", ");
  const parts = [clean(r.name, 80) + " is on Pegasus Products.", clean(r.tagline, 160)];
  if(r.description) parts.push(clip(r.description, 1500)); // LinkedIn post limit is 3000
  if(r.audience) parts.push("Built for: " + clean(r.audience, 160));
  if(r.offer) parts.push("Offer: " + clean(r.offer, 60));
  if(want) parts.push("Looking for " + want + ".");
  const hasVideo = Array.isArray(r.videos) && r.videos.length > 0;
  parts.push("See the product" + (hasVideo ? ", the video" : "") + " and how to try it: " + ORIGIN + "/products/" + r.slug);
  parts.push((r.intents||[]).includes("investment")
    ? "Published at the company's request. Pegasus makes introductions only. Not an offer of securities."
    : "Published at the company's request.");
  parts.push("#software #startups #B2B #PegasusProducts");
  return parts.join("\n\n");
}

async function schedule(r, text){
  const token = process.env.METRICOOL_TOKEN;
  const userId = process.env.METRICOOL_USER_ID || "4952877";
  const blogId = process.env.METRICOOL_BLOG_ID || "6769820";
  const networks = (process.env.METRICOOL_NETWORKS || "linkedin,facebook").split(",").map(s=>s.trim()).filter(Boolean);
  const body = {
    text: text || postText(r),
    publicationDate: { dateTime: laLocal(new Date(Date.now() + 10*60*1000)), timezone: "America/Los_Angeles" },
    providers: networks.map(n=>({ network:n })),
    autoPublish: true, draft: false, shortener: false, media: [], descendants: [], firstCommentText: "",
    smartLinkData: { ids: [] }
  };
  if(networks.includes("linkedin")) body.linkedinData = { type:"post", previewIncluded:true, publishImagesAsPDF:false };
  if(networks.includes("facebook")) body.facebookData = { type:"POST" };
  const url = "https://app.metricool.com/api/v2/scheduler/posts?blogId="+encodeURIComponent(blogId)+"&userId="+encodeURIComponent(userId)+"&integrationSource=PegasusAnnounce";
  const res = await fetch(url, { method:"POST", headers:{ "X-Mc-Auth":token, "Content-Type":"application/json" }, body:JSON.stringify(body), signal:AbortSignal.timeout(15000) });
  const txt = await res.text().catch(()=> "");
  if(!res.ok) throw new Error("Metricool "+res.status+" "+txt.slice(0,200));
  return txt;
}

export default async () => {
  if(!process.env.METRICOOL_TOKEN){
    console.log("[announce-social] METRICOOL_TOKEN not set; nothing sent");
    return new Response(JSON.stringify({ ok:true, skipped:"no METRICOOL_TOKEN" }), { headers:{ "Content-Type":"application/json" } });
  }
  const rows = await sb("/rest/v1/funding_requests?select=id,company_name,stage,raising_amount,sector,location,one_liner,traction,announce_signal_id&public_consent=eq.true&announce_signal_id=not.is.null&social_status=is.null&order=announced_at.asc&limit="+MAX_PER_RUN);
  const out = [];
  for(const r of rows||[]){
    // claim the row first so two runs never post it twice
    const claimed = await sb("/rest/v1/funding_requests?id=eq."+r.id+"&social_status=is.null", { method:"PATCH", headers:{ Prefer:"return=representation" }, body:JSON.stringify({ social_status:"sending" }) });
    if(!claimed || !claimed.length) continue;
    try{
      await schedule(r);
      await sb("/rest/v1/funding_requests?id=eq."+r.id, { method:"PATCH", body:JSON.stringify({ social_status:"scheduled", social_error:null }) });
      out.push({ id:r.id, status:"scheduled" });
    }catch(e){
      await sb("/rest/v1/funding_requests?id=eq."+r.id, { method:"PATCH", body:JSON.stringify({ social_status:"error", social_error:String(e.message||e).slice(0,300) }) }).catch(()=>{});
      out.push({ id:r.id, status:"error", error:String(e.message||e) });
    }
  }
  // Products (migration 113): post at most one due product to the feed, then
  // schedule any feed-posted product that has not gone to social yet.
  try{ await sb("/rest/v1/rpc/pn_product_announce_due", { method:"POST", body:"{}" }); }
  catch(e){ out.push({ product:"announce_due", status:"error", error:String(e.message||e) }); }
  const prods = await sb("/rest/v1/pn_products?select=id,slug,name,tagline,description,audience,offer,intents,videos&status=eq.active&public_consent=eq.true&announce_signal_id=not.is.null&social_status=is.null&order=announced_at.asc&limit=2").catch(()=>[]);
  for(const r of prods||[]){
    const claimed = await sb("/rest/v1/pn_products?id=eq."+r.id+"&social_status=is.null", { method:"PATCH", headers:{ Prefer:"return=representation" }, body:JSON.stringify({ social_status:"sending" }) });
    if(!claimed || !claimed.length) continue;
    try{
      await schedule(r, productText(r));
      await sb("/rest/v1/pn_products?id=eq."+r.id, { method:"PATCH", body:JSON.stringify({ social_status:"scheduled", social_error:null }) });
      out.push({ product:r.slug, status:"scheduled" });
    }catch(e){
      await sb("/rest/v1/pn_products?id=eq."+r.id, { method:"PATCH", body:JSON.stringify({ social_status:"error", social_error:String(e.message||e).slice(0,300) }) }).catch(()=>{});
      out.push({ product:r.slug, status:"error", error:String(e.message||e) });
    }
  }
  console.log("[announce-social]", JSON.stringify(out));
  return new Response(JSON.stringify({ ok:true, results:out }), { headers:{ "Content-Type":"application/json" } });
};
