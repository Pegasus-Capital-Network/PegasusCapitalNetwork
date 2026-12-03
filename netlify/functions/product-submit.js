// PEGASUS NETWORK — Product submission (POST from /list-your-product)
//
// Stores the product as status "pending" in pn_products and emails the
// Pegasus admin inbox to review it. Nothing is public until an admin sets
// status = 'active'; the announcement then follows only with public_consent.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PEGASUS_RESEND_API_KEY
//      optional PRODUCT_LEADS_ADMIN (default pegasuslendersgroup@gmail.com)

const INTENTS = ["customers","pilots","investment","partners","acquisition"];
const STAGES = ["concept","pilot","beta","live"];

function need(n){ const v = process.env[n]; if(!v) throw new Error("Missing env "+n); return v; }
async function sb(path, opts){
  const url = need("SUPABASE_URL").replace(/\/$/,"");
  const key = need("SUPABASE_SERVICE_ROLE_KEY");
  const h = Object.assign({ apikey:key, Authorization:"Bearer "+key, "Content-Type":"application/json", Accept:"application/json" }, (opts&&opts.headers)||{});
  const res = await fetch(url+path, Object.assign({}, opts, { headers:h, signal:AbortSignal.timeout(8000) }));
  if(!res.ok){ const t=await res.text().catch(()=> ""); throw new Error(path.split("?")[0]+" "+res.status+" "+t.slice(0,200)); }
  if(res.status===204) return null;
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}
function clean(v, n){ return String(v||"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"").trim().slice(0,n); }
function url(v){ v = clean(v, 300); return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : ""; }
function esc(s){ return String(s??"").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function json(status, obj){ return new Response(JSON.stringify(obj), { status, headers:{ "Content-Type":"application/json", "Cache-Control":"no-store" } }); }
function slugify(s){ return String(s||"").toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g,"").replace(/[\s_]+/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"").slice(0,50); }

export default async (request) => {
  if(request.method !== "POST") return json(405, { error:"Method not allowed" });
  let b; try{ b = await request.json(); }catch(_){ return json(400, { error:"Invalid request" }); }
  if(clean(b.website2, 200)) return json(200, { ok:true });

  const p = {
    name: clean(b.name, 80), company_name: clean(b.company_name, 120), tagline: clean(b.tagline, 140),
    description: clean(b.description, 1500) || null, category: clean(b.category, 60) || null,
    stage: STAGES.includes(b.stage) ? b.stage : "live", audience: clean(b.audience, 200) || null,
    offer: clean(b.offer, 60) || null, primary_label: clean(b.primary_label, 40) || null, pricing_text: clean(b.pricing_text, 300) || null,
    signup_url: url(b.signup_url) || null, website_url: url(b.website_url) || null,
    contact_name: clean(b.contact_name, 120), contact_email: clean(b.contact_email, 160).toLowerCase(),
    public_consent: b.public_consent === true,
    intents: Array.from(new Set((Array.isArray(b.intents)?b.intents:[]).filter(i=>INTENTS.includes(i)))),
  };
  const video = url(b.video_url);
  p.videos = video ? [{ url:video, label:"" }] : [];
  p.image_urls = String(b.images||"").split(/[\s,]+/).map(url).filter(Boolean).slice(0,6);

  if(p.name.length < 2 || p.company_name.length < 2 || p.tagline.length < 8) return json(400, { error:"Please fill in the product name, company and one-line description." });
  if(!p.website_url) return json(400, { error:"Please add the website (https://…)." });
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(p.contact_email) || p.contact_name.length < 2) return json(400, { error:"Please add your name and a valid email." });
  if(!p.intents.length) return json(400, { error:"Choose at least one thing you need." });

  try{
    // Unique slug: product name, then -2, -3 … if taken.
    let base = slugify(p.name) || "product", slug = base;
    for(let i = 2; i < 30; i++){
      const hit = await sb("/rest/v1/pn_products?select=id&slug=eq."+encodeURIComponent(slug)+"&limit=1");
      if(!hit || !hit.length) break;
      slug = base.slice(0,46) + "-" + i;
    }
    // At most 3 pending submissions per email per day.
    const since = new Date(Date.now() - 86400e3).toISOString();
    const recent = await sb("/rest/v1/pn_products?select=id&contact_email=eq."+encodeURIComponent(p.contact_email)+"&created_at=gt."+encodeURIComponent(since));
    if(recent && recent.length >= 3) return json(429, { error:"You have sent several products today. We will review them first." });

    await sb("/rest/v1/pn_products", { method:"POST", headers:{ Prefer:"return=minimal" }, body:JSON.stringify(Object.assign({ slug, status:"pending", submitter_email:p.contact_email }, p)) });

    const key = process.env.PEGASUS_RESEND_API_KEY || process.env.RESEND_API_KEY;
    const admin = process.env.PRODUCT_LEADS_ADMIN || "pegasuslendersgroup@gmail.com";
    if(key){
      const lines = [["Product",p.name],["Company",p.company_name],["Tagline",p.tagline],["Website",p.website_url],["Signup",p.signup_url],["Offer",p.offer],["Needs",p.intents.join(", ")],["Announce",p.public_consent?"Yes":"No"],["Contact",p.contact_name+" <"+p.contact_email+">"]].filter(x=>x[1]);
      await fetch("https://api.resend.com/emails", { method:"POST", headers:{ Authorization:"Bearer "+key, "Content-Type":"application/json" }, signal:AbortSignal.timeout(10000),
        body:JSON.stringify({ from:"Pegasus Products <hello@pegasuscapitalnetwork.com>", to:[admin], reply_to:p.contact_email,
          subject:"New product to review: "+p.name+" ("+p.company_name+")",
          html:'<div style="font-family:Inter,Arial,sans-serif;font-size:14px;color:#16202e"><p><b>New product submitted to Pegasus Products.</b> It is pending until you set status = active (pn_products, slug '+esc(slug)+').</p><table>'+lines.map(x=>'<tr><td style="color:#737e8b;padding:3px 12px 3px 0">'+esc(x[0])+'</td><td>'+esc(x[1])+'</td></tr>').join("")+'</table>'+(p.description?'<p style="white-space:pre-wrap;background:#f5f6f8;padding:12px;border-radius:8px">'+esc(p.description)+'</p>':'')+'</div>' }) }).catch(e=>console.error("[product-submit] email", e));
    }
    return json(200, { ok:true });
  }catch(e){
    console.error("[product-submit]", e);
    return json(500, { error:"Could not send right now. Please try again." });
  }
};
