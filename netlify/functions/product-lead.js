// PEGASUS NETWORK — Product lead (POST from /products/:slug)
//
// A visitor asks to book a call, join a pilot, become a partner, meet as an
// investor, or discuss an acquisition. The request is stored in
// pn_product_leads and emailed straight to the company (reply-to = visitor),
// with a copy to the Pegasus admin inbox. Pegasus takes no fee on any of it.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PEGASUS_RESEND_API_KEY
//      optional PRODUCT_LEADS_ADMIN (default pegasuslendersgroup@gmail.com)

const FROM = "Pegasus Products <hello@pegasuscapitalnetwork.com>";
const ORIGIN = "https://pegasuscapitalnetwork.com";
const INTENTS = { call:"Book a call", customers:"Get started", pilots:"Pilot partner", investment:"Investor introduction", partners:"Partner / reseller", acquisition:"Acquisition conversation" };

function need(n){ const v = process.env[n]; if(!v) throw new Error("Missing env "+n); return v; }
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
function esc(s){ return String(s??"").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function clean(v, n){ return String(v||"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"").trim().slice(0,n); }
function json(status, obj){ return new Response(JSON.stringify(obj), { status, headers:{ "Content-Type":"application/json", "Cache-Control":"no-store" } }); }

async function sendMail(to, bcc, replyTo, subject, html, text){
  const key = process.env.PEGASUS_RESEND_API_KEY || process.env.RESEND_API_KEY;
  if(!key) throw new Error("Missing PEGASUS_RESEND_API_KEY");
  const body = { from:FROM, to:[to], reply_to:replyTo, subject, html, text };
  if(bcc && bcc.toLowerCase() !== to.toLowerCase()) body.bcc = [bcc];
  const r = await fetch("https://api.resend.com/emails", { method:"POST", headers:{ Authorization:"Bearer "+key, "Content-Type":"application/json" }, body:JSON.stringify(body), signal:AbortSignal.timeout(10000) });
  if(!r.ok) throw new Error("Resend "+r.status+" "+(await r.text().catch(()=> "")).slice(0,200));
}

export default async (request) => {
  if(request.method !== "POST") return json(405, { error:"Method not allowed" });
  let b; try{ b = await request.json(); }catch(_){ return json(400, { error:"Invalid request" }); }
  if(clean(b.website2, 200)) return json(200, { ok:true });           // honeypot: pretend success

  const slug = clean(b.slug, 64).toLowerCase();
  const intent = clean(b.intent, 20);
  const lead = {
    full_name: clean(b.full_name, 120), email: clean(b.email, 160).toLowerCase(),
    phone: clean(b.phone, 40) || null, company: clean(b.company, 160) || null,
    title: clean(b.title, 120) || null, message: clean(b.message, 2000) || null,
    source_url: clean(b.source_url, 300) || null,
  };
  if(!/^[a-z0-9][a-z0-9-]{1,60}$/.test(slug) || !INTENTS[intent]) return json(400, { error:"Invalid request" });
  if(lead.full_name.length < 2) return json(400, { error:"Please enter your name." });
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(lead.email)) return json(400, { error:"Please enter a valid email." });

  try{
    const rows = await sb("/rest/v1/pn_products?select=id,name,company_name,contact_email,contact_name,intents&status=eq.active&slug=eq."+encodeURIComponent(slug)+"&limit=1");
    const p = rows && rows[0];
    if(!p) return json(404, { error:"This product is not listed." });

    // Simple abuse guard: at most 5 requests per email per hour.
    const since = new Date(Date.now() - 3600e3).toISOString();
    const recent = await sb("/rest/v1/pn_product_leads?select=id&email=eq."+encodeURIComponent(lead.email)+"&created_at=gt."+encodeURIComponent(since), { headers:{ Range:"0-9" } });
    if(recent && recent.length >= 5) return json(429, { error:"Too many requests. Please try again later." });

    const ins = await sb("/rest/v1/pn_product_leads", { method:"POST", headers:{ Prefer:"return=representation" }, body:JSON.stringify(Object.assign({ product_id:p.id, intent }, lead)) });
    const leadId = ins && ins[0] && ins[0].id;

    const admin = process.env.PRODUCT_LEADS_ADMIN || "pegasuslendersgroup@gmail.com";
    const to = (p.contact_email && /@/.test(p.contact_email)) ? p.contact_email : admin;
    const label = INTENTS[intent];
    const subject = "Pegasus: " + label + " request for " + p.name + " from " + lead.full_name;
    const rowsHtml = [["Request", label], ["Name", lead.full_name], ["Email", lead.email], ["Phone", lead.phone], ["Company", lead.company], ["Role", lead.title]]
      .filter(x=>x[1]).map(x=>'<tr><td style="padding:4px 14px 4px 0;color:#737e8b;font-size:13px">'+esc(x[0])+'</td><td style="padding:4px 0;font-size:14px;color:#16202e">'+esc(x[1])+'</td></tr>').join("");
    const html = '<div style="font-family:Inter,Arial,sans-serif;max-width:560px;color:#16202e">'+
      '<p style="font-size:12px;letter-spacing:.12em;font-weight:700;color:#1b3a5b;margin:0 0 14px">PEGASUS PRODUCTS</p>'+
      '<h1 style="font-size:20px;margin:0 0 6px">'+esc(lead.full_name)+' sent a request for '+esc(p.name)+'</h1>'+
      '<p style="font-size:14px;color:#46525f;margin:0 0 16px">Reply to this email to answer them directly.</p>'+
      '<table style="border-collapse:collapse;margin:0 0 14px">'+rowsHtml+'</table>'+
      (lead.message?'<div style="background:#f5f6f8;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.55;white-space:pre-wrap">'+esc(lead.message)+'</div>':'')+
      '<p style="font-size:12px;color:#8a929b;margin:20px 0 0">Sent from your product page: <a href="'+ORIGIN+'/products/'+esc(slug)+'" style="color:#1b3a5b">'+ORIGIN+'/products/'+esc(slug)+'</a>. Pegasus takes no commission on anything that comes from this request.</p></div>';
    const text = lead.full_name+" sent a "+label+" request for "+p.name+".\n\nEmail: "+lead.email+(lead.phone?"\nPhone: "+lead.phone:"")+(lead.company?"\nCompany: "+lead.company:"")+(lead.title?"\nRole: "+lead.title:"")+(lead.message?"\n\n"+lead.message:"")+"\n\nReply to this email to answer them directly.\n"+ORIGIN+"/products/"+slug;

    try{
      await sendMail(to, admin, lead.email, subject, html, text);
      if(leadId) await sb("/rest/v1/pn_product_leads?id=eq."+leadId, { method:"PATCH", body:JSON.stringify({ notified_at:new Date().toISOString() }) });
    }catch(e){
      console.error("[product-lead] email", e);
      if(leadId) await sb("/rest/v1/pn_product_leads?id=eq."+leadId, { method:"PATCH", body:JSON.stringify({ notify_error:String(e.message||e).slice(0,300) }) }).catch(()=>{});
    }
    return json(200, { ok:true });
  }catch(e){
    console.error("[product-lead]", e);
    return json(500, { error:"Could not send right now. Please try again." });
  }
};
