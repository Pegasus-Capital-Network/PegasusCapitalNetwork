// PEGASUS NETWORK — "I can quote this" on a Live Deal (POST from /deals)
// Stores the lender's interest in pn_deal_interest and emails the Pegasus admin inbox
// (reply-to = the lender). The borrower's identity and address are never sent to the lender here.
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PEGASUS_RESEND_API_KEY, optional PRODUCT_LEADS_ADMIN

const ORIGIN = "https://pegasuscapitalnetwork.com";
function need(n){ const v = process.env[n]; if(!v) throw new Error("Missing env "+n); return v; }
async function sb(path, opts){
  const url = need("SUPABASE_URL").replace(/\/$/,""), key = need("SUPABASE_SERVICE_ROLE_KEY");
  const h = Object.assign({ apikey:key, Authorization:"Bearer "+key, "Content-Type":"application/json", Accept:"application/json" }, (opts&&opts.headers)||{});
  const res = await fetch(url+path, Object.assign({}, opts, { headers:h, signal:AbortSignal.timeout(8000) }));
  if(!res.ok){ const t=await res.text().catch(()=> ""); throw new Error(path.split("?")[0]+" "+res.status+" "+t.slice(0,160)); }
  if(res.status===204) return null; const txt = await res.text(); return txt ? JSON.parse(txt) : null;
}
function clean(v,n){ return String(v||"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"").trim().slice(0,n); }
function esc(s){ return String(s??"").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function json(s,o){ return new Response(JSON.stringify(o),{status:s,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}}); }

export default async (request) => {
  if(request.method !== "POST") return json(405,{error:"Method not allowed"});
  let b; try{ b = await request.json(); }catch(_){ return json(400,{error:"Invalid request"}); }
  if(clean(b.website2,200)) return json(200,{ok:true});
  const ref = clean(b.ref,8).toLowerCase();
  const lead = { full_name:clean(b.full_name,120), email:clean(b.email,160).toLowerCase(), company:clean(b.company,160),
    phone:clean(b.phone,40)||null, nmls:clean(b.nmls,40)||null, message:clean(b.message,2000)||null, source_url:clean(b.source_url,300)||null };
  if(!/^[0-9a-f]{8}$/.test(ref)) return json(400,{error:"Invalid request"});
  if(lead.full_name.length<2 || lead.company.length<2) return json(400,{error:"Please add your name and company."});
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(lead.email)) return json(400,{error:"Please enter a valid email."});
  try{
    const deals = await sb("/rest/v1/public_live_deals?select=ref,public_title,amount,ltv&ref=eq."+ref+"&limit=1");
    const d = deals && deals[0]; if(!d) return json(404,{error:"This deal is no longer open."});
    const reqs = await sb("/rest/v1/financing_requests?select=id&share_scope=eq.public&status=eq.open&id=gte."+ref+"-0000-0000-0000-000000000000&id=lte."+ref+"-ffff-ffff-ffff-ffffffffffff&limit=1");
    const rid = reqs && reqs[0] && reqs[0].id; if(!rid) return json(404,{error:"This deal is no longer open."});
    const since = new Date(Date.now()-3600e3).toISOString();
    const recent = await sb("/rest/v1/pn_deal_interest?select=id&email=eq."+encodeURIComponent(lead.email)+"&created_at=gt."+encodeURIComponent(since));
    if(recent && recent.length>=5) return json(429,{error:"Too many requests. Please try again later."});
    const ins = await sb("/rest/v1/pn_deal_interest",{method:"POST",headers:{Prefer:"return=representation"},body:JSON.stringify(Object.assign({request_id:rid},lead))});
    const id = ins && ins[0] && ins[0].id;
    const key = process.env.PEGASUS_RESEND_API_KEY || process.env.RESEND_API_KEY;
    const admin = process.env.PRODUCT_LEADS_ADMIN || "pegasuslendersgroup@gmail.com";
    if(key){
      const rows=[["Deal",d.public_title],["Lender",lead.full_name],["Company",lead.company],["Email",lead.email],["Phone",lead.phone],["NMLS",lead.nmls],["Request id",rid]].filter(x=>x[1]);
      try{
        const r = await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},signal:AbortSignal.timeout(10000),
          body:JSON.stringify({from:"Pegasus Live Deals <hello@pegasuscapitalnetwork.com>",to:[admin],reply_to:lead.email,
            subject:"Lender wants to quote: "+d.public_title+" ("+lead.company+")",
            html:'<div style="font-family:Inter,Arial,sans-serif;font-size:14px;color:#16202e"><p><b>'+esc(lead.full_name)+' ('+esc(lead.company)+') can quote this deal.</b> Reply to this email to answer them.</p><table>'+rows.map(x=>'<tr><td style="color:#737e8b;padding:3px 12px 3px 0">'+esc(x[0])+'</td><td>'+esc(x[1])+'</td></tr>').join("")+'</table>'+(lead.message?'<p style="white-space:pre-wrap;background:#f5f6f8;padding:12px;border-radius:8px">'+esc(lead.message)+'</p>':'')+'<p style="color:#8a929b;font-size:12px">'+ORIGIN+'/deals/'+ref+'</p></div>'})});
        if(!r.ok) throw new Error("Resend "+r.status);
        if(id) await sb("/rest/v1/pn_deal_interest?id=eq."+id,{method:"PATCH",body:JSON.stringify({notified_at:new Date().toISOString()})});
      }catch(e){ if(id) await sb("/rest/v1/pn_deal_interest?id=eq."+id,{method:"PATCH",body:JSON.stringify({notify_error:String(e.message||e).slice(0,300)})}).catch(()=>{}); }
    }
    return json(200,{ok:true});
  }catch(e){ console.error("[deal-interest]",e); return json(500,{error:"Could not send right now. Please try again."}); }
};
