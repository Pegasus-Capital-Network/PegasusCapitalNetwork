// Pegasus Live Deals — public, anonymized board of real financing requests (Dec 2026).
//   /deals         every open request whose owner chose to publish it (share_scope = 'public')
//   /deals/:ref    one deal (ref = first 8 characters of the request id)
// No address, borrower name or entity name is ever shown: the view public_live_deals
// exposes only the published title/summary and the numbers lenders need to decide.
// Lenders answer with "I can quote this" -> /.netlify/functions/deal-interest.

const fetch=(u,o={})=>globalThis.fetch(u,o.signal?o:{...o,signal:AbortSignal.timeout(4000)});
const ORIGIN="https://pegasuscapitalnetwork.com";
function env(n){return globalThis.Netlify?.env?.get(n)||"";}
function cfg(){const url=env("SUPABASE_URL"),key=env("SUPABASE_PUBLISHABLE_KEY");if(!url||!key)throw new Error("Missing SUPABASE env");return {url:url.replace(/\/$/,""),key};}
function esc(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
function usd(n){const v=Number(n);if(!Number.isFinite(v)||v<=0)return "";if(v>=1e6)return "$"+(v/1e6).toFixed(v>=1e7?1:2).replace(/\.?0+$/,"")+"M";if(v>=1e3)return "$"+Math.round(v/1e3)+"K";return "$"+v;}
const LOAN={dscr_rental:"Investor refinance (DSCR)",residential_refi:"Residential refinance",residential_purchase:"Purchase",construction:"Construction",bridge:"Bridge",fix_flip:"Fix & flip",commercial:"Commercial",multifamily:"Multifamily",DSCR:"DSCR"};
const OCC={non_owner:"Investment property",owner:"Owner-occupied",second_home:"Second home"};

async function load(){
  const {url,key}=cfg();
  const r=await fetch(url+"/rest/v1/public_live_deals?select=*&order=published_at.desc&limit=100",{headers:{apikey:key,Authorization:"Bearer "+key}});
  if(!r.ok) throw new Error("public_live_deals "+r.status);
  return r.json();
}

const CSS=`.ld-wrap{max-width:1080px;margin:auto;padding:24px 32px 80px}
.ld-head{padding:34px 36px;border-radius:18px;background:radial-gradient(640px 280px at 90% -10%,rgba(230,195,96,0.20),transparent 62%),linear-gradient(135deg,#08172b 0%,#0f294a 54%,#173d6c 100%);border:1px solid rgba(230,195,96,0.26);box-shadow:0 12px 30px rgba(8,23,43,.16);color:#fff}
.ld-k{font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--text3)}
.ld-head .ld-k{color:#f2d98c}
.ld-head h1{font-size:clamp(30px,4.4vw,46px);font-weight:800;letter-spacing:-.03em;line-height:1.08;margin:10px 0 12px;color:#fff}
.ld-head p{color:#dbeafe;font-size:16px;line-height:1.6;margin:0;max-width:720px}
.ld-btns{display:flex;gap:10px;flex-wrap:wrap;margin-top:22px}
.ld-btn{display:inline-flex;align-items:center;padding:11px 18px;border-radius:10px;font-weight:700;font-size:14px;text-decoration:none;border:1px solid var(--border2);color:var(--blue);background:var(--bg1);cursor:pointer;font-family:inherit}
.ld-btn.pri{background:var(--blue);border-color:var(--blue);color:#fff}
.ld-head .ld-btn{background:rgba(255,255,255,.10);border-color:rgba(255,255,255,.28);color:#fff}
.ld-head .ld-btn.pri{background:linear-gradient(135deg,#e6c360 0%,#c79835 100%);border-color:#f2d98c;color:#08172b;font-weight:800}
.ld-list{display:flex;flex-direction:column;gap:16px;margin-top:26px}
.ld-card{border:1px solid #cfdceb;border-top:3px solid #0c2340;border-radius:16px;background:#fff;box-shadow:var(--sh-card);padding:24px 26px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:18px 28px;align-items:start}
.ld-card h2{margin:6px 0 8px;font-size:21px;font-weight:800;letter-spacing:-.02em;color:var(--text)}
.ld-card h2 a{color:inherit;text-decoration:none}
.ld-sum{margin:0;color:var(--text2);font-size:14.5px;line-height:1.55}
.ld-facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:16px;grid-column:1/-1}
.ld-fact{background:var(--bg2);border-radius:12px;padding:12px 14px}
.ld-fact b{display:block;font-size:19px;font-weight:800;color:var(--text);letter-spacing:-.01em}
.ld-fact span{font-size:12px;color:var(--text3)}
.ld-side{display:flex;flex-direction:column;gap:8px;align-items:flex-end;min-width:180px}
.ld-live{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#0C8F5C}
.ld-live i{width:7px;height:7px;border-radius:50%;background:#0C8F5C;display:inline-block}
.ld-meta{font-size:12px;color:var(--text3);text-align:right}
.ld-empty{padding:40px;text-align:center;color:var(--text3);border:1px dashed var(--border2);border-radius:18px;margin-top:30px}
.ld-how{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:52px}
.ld-how div{border-top:2px solid var(--blue);padding-top:14px}
.ld-how strong{display:block;font-size:15px;color:var(--text);margin-bottom:6px}
.ld-how span{font-size:14px;color:var(--text2);line-height:1.55}
.ld-fine{margin-top:44px;padding-top:16px;border-top:1px solid var(--border);font-size:12.5px;line-height:1.6;color:var(--text3)}
dialog.ld-dlg{border:0;border-radius:18px;padding:0;margin:auto;position:fixed;inset:0;height:fit-content;max-height:92vh;overflow:auto;width:min(520px,94vw);box-shadow:0 20px 60px rgba(0,0,0,.25);background:var(--bg1);color:var(--text)}
dialog.ld-dlg::backdrop{background:rgba(9,20,32,.55)}
.ld-dlg form{padding:26px;display:flex;flex-direction:column;gap:10px}
.ld-dlg h3{margin:0;font-size:20px;font-weight:800}
.ld-dlg p{margin:0 0 4px;color:var(--text2);font-size:14px;line-height:1.5}
.ld-dlg label{font-size:12px;font-weight:600;color:var(--text2);display:flex;flex-direction:column;gap:4px}
.ld-dlg input,.ld-dlg textarea{box-sizing:border-box;width:100%;font:inherit;font-size:14px;padding:10px 12px;border:1px solid var(--border2);border-radius:10px;background:var(--bg1);color:var(--text)}
.ld-dlg textarea{min-height:84px;resize:vertical}
.ld-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.ld-hp{position:absolute;left:-9999px}
.ld-acts{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:6px}
.ld-x{background:none;border:0;color:var(--text3);font:inherit;font-size:13px;cursor:pointer}
@media(max-width:820px){.ld-wrap{padding:30px 18px 60px}.ld-card{grid-template-columns:1fr}.ld-side{align-items:flex-start}.ld-meta{text-align:left}.ld-facts{grid-template-columns:repeat(2,minmax(0,1fr))}.ld-how{grid-template-columns:1fr}.ld-row{grid-template-columns:1fr}}`;

function page(title,desc,canonical,body){
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+esc(title)+'</title><meta name="description" content="'+esc(desc)+'"><link rel="canonical" href="'+esc(canonical)+'">'+
    '<meta property="og:type" content="website"><meta property="og:site_name" content="Pegasus Capital Network"><meta property="og:title" content="'+esc(title)+'"><meta property="og:description" content="'+esc(desc)+'"><meta property="og:url" content="'+esc(canonical)+'">'+
    '<script src="/js/site-nav.js?v=20261216a" defer></script><link rel="stylesheet" href="/css/pegasus.css?v=20261216a"><link rel="icon" href="/assets/brand/favicon.ico"><style>'+CSS+'</style></head><body>'+
    '<div id="pegSiteNav"></div>'+body+
    '<footer style="text-align:center;padding:28px;color:var(--text3);border-top:1px solid var(--border);font-size:13px"><a href="/" style="color:inherit">Pegasus Capital Network</a> · <a href="/deals" style="color:inherit">Live deals</a> · <a href="/find-a-lender" style="color:inherit">Find a lender</a> · <a href="/feed" style="color:inherit">Network feed</a></footer>'+
    dialog()+'</body></html>';
}

function card(d,single){
  const facts=[
    [usd(d.amount)+(d.amount_min&&Number(d.amount_min)<Number(d.amount)?"":""),"loan amount"+(d.amount_min&&Number(d.amount_min)<Number(d.amount)?" (from "+usd(d.amount_min)+")":"")],
    [d.ltv?d.ltv+"%":"","LTV"],
    [usd(d.as_is_value||d.arv),d.arv&&!d.as_is_value?"after-repair value":"value"],
    [[d.metro,d.state].filter(Boolean).join(", "),"location"],
  ].filter(f=>f[0]);
  const meta=[LOAN[d.loan_type]||d.loan_type,d.asset_type,OCC[d.occupancy]||"",d.vesting?"Held in "+(d.vesting==="LLC"?"an LLC":d.vesting):""].filter(Boolean).join(" · ");
  const when=new Date(d.published_at).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"});
  return '<article class="ld-card" id="d-'+esc(d.ref)+'"><div><div class="ld-k">'+esc(meta)+'</div>'+
    (single?'<h1 style="font-size:clamp(28px,4vw,40px);font-weight:800;letter-spacing:-.03em;line-height:1.1;margin:8px 0 10px;color:var(--text)">'+esc(d.public_title)+'</h1>':'<h2><a href="/deals/'+esc(d.ref)+'">'+esc(d.public_title)+'</a></h2>')+
    '<p class="ld-sum">'+esc(d.public_summary||"")+'</p></div>'+
    '<div class="ld-side"><span class="ld-live"><i></i>Open</span><button type="button" class="ld-btn pri" data-deal="'+esc(d.ref)+'" data-title="'+esc(d.public_title)+'">I can quote this</button><div class="ld-meta">Posted '+esc(when)+(d.matched_programs?'<br>'+esc(d.matched_programs)+' lender programs matched':'')+'</div></div>'+
    '<div class="ld-facts">'+facts.map(f=>'<div class="ld-fact"><b>'+esc(f[0])+'</b><span>'+esc(f[1])+'</span></div>').join("")+'</div></article>';
}

const FINE='Deals are posted at the borrower\'s request and shown without the property address or the borrower\'s name, which are shared only with a lender the borrower agrees to work with. Pegasus Capital Network is not a lender or a mortgage broker on these requests and charges no referral or success fees. Figures are as stated by the borrower and are not verified by Pegasus.';

function renderList(rows){
  const body='<main class="ld-wrap"><header class="ld-head"><div class="ld-k">Pegasus Live Deals</div><h1>Real deals looking for a lender right now.</h1>'+
    '<p>Financing requests from borrowers and brokers on Pegasus. Lenders see the numbers here; the address and the borrower\'s name go only to the lender the borrower chooses.</p>'+
    '<div class="ld-btns"><a class="ld-btn pri" href="/scenario-intake.html">Post your deal</a><a class="ld-btn" href="/lending-programs.html">Publish your lending program</a></div></header>'+
    (rows.length?'<section class="ld-list">'+rows.map(d=>card(d,false)).join("")+'</section>':'<div class="ld-empty">No open deals right now. <a href="/scenario-intake.html">Post the first one</a>.</div>')+
    '<section class="ld-how" aria-label="How Live Deals works"><div><strong>1. A borrower posts a deal</strong><span>Loan, value, property type and location. The address stays private.</span></div>'+
    '<div><strong>2. Lenders see it here</strong><span>Matching lenders on Pegasus are also notified directly, based on the programs they publish.</span></div>'+
    '<div><strong>3. Lenders say "I can quote this"</strong><span>Pegasus passes the request to the borrower, who decides who gets the full file.</span></div></section>'+
    '<div class="ld-fine">'+FINE+'</div></main>';
  return page("Live Deals: real financing requests on Pegasus","Open financing requests from borrowers on Pegasus Capital Network: refinance, bridge, DSCR, construction. Lenders can quote directly.",ORIGIN+"/deals",body);
}
function renderOne(d){
  const body='<main class="ld-wrap"><a href="/deals" style="font-size:13px;color:var(--text3);text-decoration:none">← All live deals</a><div class="ld-list" style="margin-top:16px">'+card(d,true)+'</div>'+
    '<div class="ld-btns" style="margin-top:22px"><a class="ld-btn" href="/scenario-intake.html">Post your own deal</a><a class="ld-btn" href="/lending-programs.html">Publish your lending program</a></div>'+
    '<div class="ld-fine">'+FINE+'</div></main>';
  return page(d.public_title+" | Pegasus Live Deals",(d.public_summary||d.public_title).slice(0,280),ORIGIN+"/deals/"+d.ref,body);
}
function dialog(){
  return '<dialog class="ld-dlg" id="ldDlg"><form id="ldForm" novalidate><h3>I can quote this</h3><p id="ldDeal"></p>'+
  '<input type="hidden" name="ref" id="ldRef"><div class="ld-hp" aria-hidden="true"><label>Website<input name="website2" tabindex="-1" autocomplete="off"></label></div>'+
  '<div class="ld-row"><label>Full name *<input name="full_name" required maxlength="120" autocomplete="name"></label><label>Email *<input name="email" type="email" required maxlength="160" autocomplete="email"></label></div>'+
  '<div class="ld-row"><label>Company *<input name="company" required maxlength="160" autocomplete="organization"></label><label>Phone<input name="phone" maxlength="40" autocomplete="tel"></label></div>'+
  '<label>NMLS or license # (if any)<input name="nmls" maxlength="40"></label>'+
  '<label>Your terms or questions<textarea name="message" maxlength="2000" placeholder="Rate range, max LTV, term, what you need to see"></textarea></label>'+
  '<div class="ld-acts"><button type="button" class="ld-x" id="ldClose">Cancel</button><span id="ldMsg" style="font-size:13.5px;color:var(--text2)" role="status"></span><button type="submit" class="ld-btn pri" id="ldGo">Send</button></div></form></dialog>'+
  '<script>(function(){var d=document.getElementById("ldDlg"),f=document.getElementById("ldForm"),m=document.getElementById("ldMsg"),g=document.getElementById("ldGo");'+
  'document.querySelectorAll("[data-deal]").forEach(function(b){b.addEventListener("click",function(){document.getElementById("ldRef").value=b.getAttribute("data-deal");document.getElementById("ldDeal").textContent=b.getAttribute("data-title");m.textContent="";g.disabled=false;if(d.showModal)d.showModal();else d.setAttribute("open","");});});'+
  'document.getElementById("ldClose").onclick=function(){d.close?d.close():d.removeAttribute("open");};'+
  'f.addEventListener("submit",function(e){e.preventDefault();var o={source_url:location.href};new FormData(f).forEach(function(v,k){o[k]=String(v).trim();});'+
  'if(!o.full_name||!o.company||!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(o.email)){m.textContent="Name, company and a valid email, please.";return;}g.disabled=true;m.textContent="Sending…";'+
  'fetch("/.netlify/functions/deal-interest",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(o)}).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});}).then(function(x){'+
  'if(x.ok){f.reset();m.textContent="Sent. The borrower side will reply to "+o.email+".";setTimeout(function(){d.close?d.close():d.removeAttribute("open");},2800);}else{g.disabled=false;m.textContent=(x.j&&x.j.error)||"Could not send.";}}).catch(function(){g.disabled=false;m.textContent="Could not send.";});});})();</script>';
}

export default async (request)=>{
  const u=new URL(request.url);
  const m=u.pathname.match(/^\/deals(?:\/([0-9a-f]{8}))?\/?$/i);
  const ref=((m&&m[1])||u.searchParams.get("ref")||"").toLowerCase();
  try{
    const rows=await load();
    const H={"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=0, s-maxage=120, stale-while-revalidate=300"};
    if(!ref) return new Response(renderList(rows),{status:200,headers:H});
    const d=rows.find(r=>r.ref===ref);
    if(!d) return new Response(renderList(rows),{status:404,headers:{...H,"X-Robots-Tag":"noindex"}});
    return new Response(renderOne(d),{status:200,headers:H});
  }catch(e){
    console.error("[public-deals]",e);
    return new Response('<!doctype html><title>Live deals unavailable</title><p>Live deals are temporarily unavailable. <a href="/">Pegasus</a></p>',{status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
  }
};
