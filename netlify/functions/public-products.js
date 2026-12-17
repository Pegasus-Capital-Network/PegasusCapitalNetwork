// Pegasus Products — public, crawlable product showcase (Dec 2026).
//   /products         list of active products, filterable by what each company needs
//   /products/:slug   product page: video, screenshots, features, pricing, and one
//                     action per need (customers, pilots, investment, partners,
//                     acquisition). Leads go to /.netlify/functions/product-lead.
// Pegasus never takes payment: signup and billing happen on the company's site.
// Data: public_products view (migration 113) — private contact fields excluded.

const fetch=(u,o={})=>globalThis.fetch(u,o.signal?o:{...o,signal:AbortSignal.timeout(4000)});
const ORIGIN="https://pegasuscapitalnetwork.com";

function env(n){return globalThis.Netlify?.env?.get(n)||"";}
function cfg(){
  const url=env("SUPABASE_URL"),key=env("SUPABASE_PUBLISHABLE_KEY");
  if(!url||!key) throw new Error("Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY");
  return {url:url.replace(/\/$/,""),key};
}
function esc(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
function cleanSlug(v){const s=String(v||"").trim().toLowerCase();return /^[a-z0-9][a-z0-9-]{1,60}$/.test(s)?s:"";}
function abs(u){u=String(u||"");return u.startsWith("/")?ORIGIN+u:u;}
function safeUrl(u){u=String(u||"").trim();return /^https:\/\/[^\s"'<>]+$/i.test(u)||/^\/[^\s"'<>]*$/.test(u)?u:"";}
function utm(u,slug,content){
  u=safeUrl(u);if(!u||u.startsWith("/")) return u;
  try{const x=new URL(u);x.searchParams.set("utm_source","pegasus");x.searchParams.set("utm_medium","products");x.searchParams.set("utm_campaign",slug);if(content)x.searchParams.set("utm_content",content);return x.toString();}catch(_){return u;}
}
function arr(v){return Array.isArray(v)?v:[];}

const SELECT="slug,company_name,name,tagline,description,category,audience,stage,stage_label,offer,pricing_text,primary_label,signup_url,website_url,learn_url,videos,image_urls,features,intents,intent_notes,fine_print,featured,sort,created_at,company_slug";
async function loadAll(){
  const {url,key}=cfg();
  const r=await fetch(url+"/rest/v1/public_products?select="+SELECT+"&order=featured.desc,sort.asc,created_at.asc&limit=200",{headers:{apikey:key,Authorization:"Bearer "+key}});
  if(!r.ok) throw new Error("public_products "+r.status+" "+(await r.text().catch(()=>"")).slice(0,200));
  return r.json();
}

const NEED={
  customers:{label:"Customers",chip:"Free to try",verb:"Try it"},
  pilots:{label:"Pilot partners",chip:"Pilots",verb:"Request a pilot"},
  investment:{label:"Investors",chip:"Investment",verb:"Request an introduction"},
  partners:{label:"Partners & resellers",chip:"Partners",verb:"Become a partner"},
  acquisition:{label:"Strategic buyers",chip:"Acquisition",verb:"Start a private conversation"},
};
const NEED_DEFAULT={
  customers:"Start using the product on the company's own site.",
  pilots:"Teams that want to use it early and shape it. The company reviews each request.",
  investment:"The company is open to meeting investors. Introductions are made only when both sides agree.",
  partners:"Resellers, integrators and companies that serve the same customers.",
  acquisition:"Open to a conversation with a strategic buyer. Details are shared privately.",
};
const STAGE={concept:"Concept",pilot:"Pilot",beta:"Beta",live:"Live"};

const CSS=`
.pr-wrap{max-width:1140px;margin:auto;padding:24px 32px 80px}
.pr-k{font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#f2d98c}
.pr-head{max-width:none;padding:34px 36px;border-radius:18px;background:radial-gradient(640px 280px at 90% -10%,rgba(230,195,96,0.20),transparent 62%),linear-gradient(135deg,#08172b 0%,#0f294a 54%,#173d6c 100%);border:1px solid rgba(230,195,96,0.26);box-shadow:0 12px 30px rgba(8,23,43,.16);color:#fff}
.pr-head h1{font-size:clamp(30px,4.4vw,46px);font-weight:800;letter-spacing:-.03em;line-height:1.08;margin:10px 0 12px;color:#fff}
.pr-head p{color:#dbeafe;font-size:16px;line-height:1.6;margin:0;max-width:720px}
.pr-btns{display:flex;gap:10px;flex-wrap:wrap;margin-top:22px}
.pr-btn{display:inline-flex;align-items:center;gap:8px;padding:11px 18px;border-radius:10px;font-weight:700;font-size:14px;text-decoration:none;border:1px solid var(--border2);color:var(--blue);background:var(--bg1);cursor:pointer;font-family:inherit}
.pr-btn.pri{background:var(--blue);border-color:var(--blue);color:#fff}
.pr-head .pr-btn{background:rgba(255,255,255,.10);border-color:rgba(255,255,255,.28);color:#fff}
.pr-head .pr-btn.pri{background:linear-gradient(135deg,#e6c360 0%,#c79835 100%);border-color:#f2d98c;color:#08172b;font-weight:800}
.pr-btn:hover{border-color:var(--blue)}
.pr-filter{display:flex;gap:8px;flex-wrap:wrap;margin:30px 0 4px}
.pr-filter button{padding:8px 14px;border:1px solid var(--border2);border-radius:999px;background:var(--bg1);color:var(--text2);font-size:13px;font-weight:600;cursor:pointer;font-family:inherit}
.pr-filter button.on{background:var(--text);border-color:var(--text);color:var(--bg)}
.pr-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;margin-top:18px}
.pr-card{display:flex;flex-direction:column;border:1px solid var(--border);border-radius:18px;background:var(--bg1);box-shadow:var(--sh-card);overflow:hidden;text-decoration:none;color:inherit;transition:border-color .15s,transform .15s}
.pr-card:hover{border-color:var(--blue);transform:translateY(-2px)}
.pr-img{aspect-ratio:16/9;background:var(--bg2);overflow:hidden;position:relative}
.pr-img img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:top center;display:block}
.pr-play{position:absolute;left:14px;bottom:14px;display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:999px;background:rgba(14,24,36,.78);color:#fff;font-size:12px;font-weight:600}
.pr-body{padding:18px 20px 20px;display:flex;flex-direction:column;gap:8px;flex:1}
.pr-meta{font-size:12px;color:var(--text3)}
.pr-card h2{margin:0;font-size:21px;font-weight:800;letter-spacing:-.02em;color:var(--text)}
.pr-tag{margin:0;color:var(--text2);font-size:14.5px;line-height:1.5}
.pr-offer{align-self:flex-start;font-size:12.5px;font-weight:700;color:var(--blue);background:var(--blue-dim);border-radius:999px;padding:5px 11px}
.pr-needs{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto;padding-top:8px;align-items:center}
.pr-needs b{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--text3);margin-right:2px}
.pr-needs span{font-size:12px;color:var(--text2);border:1px solid var(--border2);border-radius:999px;padding:3px 9px}
.pr-how{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:56px}
.pr-how div{border-top:2px solid var(--blue);padding-top:14px}
.pr-how strong{display:block;font-size:15px;color:var(--text);margin-bottom:6px}
.pr-how span{font-size:14px;color:var(--text2);line-height:1.55}
.pr-list-cta{margin-top:40px;border:1px solid var(--border);border-radius:18px;padding:26px 28px;display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap;background:var(--bg2)}
.pr-list-cta strong{font-size:18px;color:var(--text)}
.pr-list-cta p{margin:4px 0 0;color:var(--text2);font-size:14px}
.pr-empty{padding:40px;text-align:center;color:var(--text3)}
/* product page */
.pd-back{font-size:13px;color:var(--text3);text-decoration:none}
.pd-hero{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:40px;align-items:center;margin-top:18px}
.pd-hero h1{font-size:clamp(36px,5vw,56px);font-weight:800;letter-spacing:-.035em;line-height:1.02;margin:10px 0 12px;color:var(--text)}
.pd-tag{font-size:19px;line-height:1.45;color:var(--text);margin:0 0 14px}
.pd-desc{font-size:15px;line-height:1.65;color:var(--text2);margin:0}
.pd-links{display:flex;gap:16px;flex-wrap:wrap;margin-top:16px;font-size:13.5px}
.pd-links a{color:var(--blue);text-decoration:none;font-weight:600}
.pd-media{border-radius:18px;overflow:hidden;border:1px solid var(--border);background:#0e1824;box-shadow:var(--sh-card)}
.pd-media video,.pd-media img{display:block;width:100%;height:auto}
.pd-cap{font-size:12px;color:var(--text3);margin-top:8px}
.pd-sec{margin-top:64px}
.pd-sec h2{font-size:26px;font-weight:800;letter-spacing:-.02em;margin:8px 0 18px;color:var(--text)}
.pd-feat{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.pd-feat div{border:1px solid var(--border);border-radius:14px;padding:18px;background:var(--bg1)}
.pd-feat strong{display:block;font-size:15px;color:var(--text);margin-bottom:6px}
.pd-feat span{font-size:13.5px;line-height:1.55;color:var(--text2)}
.pd-gal{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.pd-gal figure{margin:0;border:1px solid var(--border);border-radius:14px;overflow:hidden;background:var(--bg2)}
.pd-gal img,.pd-gal video{display:block;width:100%;height:auto}
.pd-gal figcaption{font-size:12px;color:var(--text3);padding:8px 12px}
.pd-two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.pd-tile{border:1px solid var(--border);border-radius:16px;padding:22px;background:var(--bg1)}
.pd-tile p{margin:8px 0 0;font-size:15px;line-height:1.55;color:var(--text)}
.pd-tile.dark{background:#0e1824;border-color:#0e1824}
.pd-tile.dark .pr-k{color:#9aa6b5}.pd-tile.dark p{color:#fff;font-size:20px;font-weight:700;letter-spacing:-.01em}
.pd-tile.dark small{display:block;margin-top:8px;color:#c9d1dc;font-size:13.5px;font-weight:400;line-height:1.5;letter-spacing:0}
.pd-needs{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.pd-need{border:1px solid var(--border);border-radius:16px;padding:22px;display:flex;flex-direction:column;gap:10px;background:var(--bg1);box-shadow:var(--sh-card)}
.pd-need strong{font-size:17px;color:var(--text)}
.pd-need span{font-size:14px;line-height:1.55;color:var(--text2)}
.pd-need .pr-btn{margin-top:auto;align-self:flex-start}
.pd-need small{font-size:11.5px;color:var(--text3);line-height:1.45}
.pd-fine{margin-top:48px;padding-top:18px;border-top:1px solid var(--border);font-size:12.5px;line-height:1.6;color:var(--text3)}
dialog.pd-dlg{border:0;border-radius:18px;padding:0;margin:auto;position:fixed;inset:0;height:fit-content;max-height:92vh;overflow:auto;width:min(520px,94vw);box-shadow:0 20px 60px rgba(0,0,0,.25);background:var(--bg1);color:var(--text)}
dialog.pd-dlg::backdrop{background:rgba(9,20,32,.55)}
.pd-dlg form{padding:26px 26px 22px;display:flex;flex-direction:column;gap:10px}
.pd-dlg h3{margin:0;font-size:20px;font-weight:800;letter-spacing:-.01em}
.pd-dlg p{margin:0 0 4px;color:var(--text2);font-size:14px;line-height:1.5}
.pd-dlg label{font-size:12px;font-weight:600;color:var(--text2);display:flex;flex-direction:column;gap:4px}
.pd-dlg input,.pd-dlg textarea{box-sizing:border-box;width:100%;min-width:0;font:inherit;font-size:14px;padding:10px 12px;border:1px solid var(--border2);border-radius:10px;background:var(--bg1);color:var(--text)}
.pd-dlg textarea{min-height:84px;resize:vertical}
.pd-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.pd-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.pd-dlg .acts{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:6px}
.pd-dlg .x{background:none;border:0;color:var(--text3);font:inherit;font-size:13px;cursor:pointer}
.pd-msg{font-size:13.5px;color:var(--text2)}
@media(max-width:860px){.pr-wrap{padding:30px 18px 60px}.pr-grid,.pd-hero,.pd-two,.pd-gal,.pr-how{grid-template-columns:1fr}.pd-feat{grid-template-columns:1fr}.pd-hero{gap:22px}.pd-row{grid-template-columns:1fr}}
`;

function nav(){
  return '<div id="pegSiteNav"></div>'+
  '<script>(function(){try{var raw=localStorage.getItem("pegasus.auth");if(!raw)return;var pj=JSON.parse(raw);if(!(pj&&(pj.access_token||(pj.currentSession&&pj.currentSession.access_token))))return;var c=document.getElementById("dirNavCta");if(c)c.innerHTML=\'<a class="btn btn-ghost" href="/members.html">Members Network</a><a class="btn btn-pri" href="/dashboard.html">My Workspace →</a>\';}catch(_){}})();</script>';
}
function footer(){
  return '<footer style="text-align:center;padding:28px;color:var(--text3);border-top:1px solid var(--border);font-size:13px"><a href="/" style="color:inherit">Pegasus Capital Network</a> · <a href="/products" style="color:inherit">Products</a> · <a href="/businesses" style="color:inherit">Directory</a> · <a href="/feed" style="color:inherit">Network feed</a> · <a href="https://www.youtube.com/@PegasusCapitalNetwork" target="_blank" rel="noopener" style="color:inherit">YouTube</a></footer>';
}
function head(title,desc,canonical,img,extra){
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+esc(title)+'</title><meta name="description" content="'+esc(desc)+'"><meta name="robots" content="index,follow,max-image-preview:large">'+
    '<link rel="canonical" href="'+esc(canonical)+'">'+
    '<meta property="og:type" content="website"><meta property="og:site_name" content="Pegasus Capital Network"><meta property="og:title" content="'+esc(title)+'"><meta property="og:description" content="'+esc(desc)+'"><meta property="og:url" content="'+esc(canonical)+'">'+
    (img?'<meta property="og:image" content="'+esc(abs(img))+'"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="'+esc(abs(img))+'">':'')+
    '<script src="/js/site-nav.js?v=20261216a" defer></script><link rel="stylesheet" href="/css/pegasus.css?v=20261216a"><link rel="icon" href="/assets/brand/favicon.ico"><style>'+CSS+'</style>'+(extra||"")+'</head><body>';
}
function trackJS(slug){
  const {url,key}=cfg();
  return '<script>(function(){var U='+JSON.stringify(url)+',K='+JSON.stringify(key)+',S='+JSON.stringify(slug)+';'+
    'function t(e){try{fetch(U+"/rest/v1/rpc/product_track",{method:"POST",keepalive:true,headers:{apikey:K,Authorization:"Bearer "+K,"Content-Type":"application/json"},body:JSON.stringify({p_slug:S,p_event:e})});}catch(_){}}'+
    'window.__pt=t;t("view");document.addEventListener("click",function(ev){var a=ev.target.closest&&ev.target.closest("[data-track]");if(a)t(a.getAttribute("data-track"));});'+
    'var v=document.querySelector("video[data-first]");if(v)v.addEventListener("play",function once(){t("video_play");v.removeEventListener("play",once);});})();</script>';
}

function needChips(p){
  return arr(p.intents).map(i=>NEED[i]?'<span>'+esc(NEED[i].chip)+'</span>':"").join("");
}
function card(p){
  const vids=arr(p.videos);
  const img=arr(p.image_urls)[0]||(vids[0]&&vids[0].poster)||"";
  const meta=[p.category,p.stage_label||STAGE[p.stage]].filter(Boolean).join(" · ");
  return '<a class="pr-card" href="/products/'+esc(p.slug)+'" data-needs="'+esc(arr(p.intents).join(" "))+'">'+
    '<div class="pr-img">'+(img?'<img src="'+esc(safeUrl(img))+'" alt="'+esc(p.name)+'" loading="lazy">':'')+(vids.length?'<span class="pr-play">▶ Video</span>':'')+'</div>'+
    '<div class="pr-body"><div class="pr-meta">'+esc(meta)+'</div><h2>'+esc(p.name)+'</h2><p class="pr-tag">'+esc(p.tagline)+'</p>'+
    (p.offer?'<span class="pr-offer">'+esc(p.offer)+'</span>':'')+
    '<div class="pr-needs"><b>Looking for</b>'+needChips(p)+'</div></div></a>';
}

function renderList(rows){
  const title="Products on Pegasus: software to try, pilot, partner with or invest in";
  const desc="Products from companies on Pegasus Capital Network. Each company says what it needs now: customers, pilot partners, resellers or investors. Try a product free, book a call, or request an introduction.";
  const counts={};rows.forEach(p=>arr(p.intents).forEach(i=>counts[i]=(counts[i]||0)+1));
  const filters=['<button type="button" class="on" data-f="all">All <span>'+rows.length+'</span></button>'].concat(
    Object.keys(NEED).filter(k=>counts[k]).map(k=>'<button type="button" data-f="'+k+'">'+esc(NEED[k].chip)+' <span>'+counts[k]+'</span></button>')).join("");
  const ld={"@context":"https://schema.org","@type":"ItemList","name":"Products on Pegasus","itemListElement":rows.map((p,i)=>({"@type":"ListItem",position:i+1,url:ORIGIN+"/products/"+p.slug,name:p.name}))};
  const img=rows[0]&&(arr(rows[0].image_urls)[0]||"");
  return head(title,desc,ORIGIN+"/products",img,'<script type="application/ld+json">'+JSON.stringify(ld).replace(/</g,"\\u003c")+'</script>')+nav()+
    '<main class="pr-wrap"><header class="pr-head"><div class="pr-k">Pegasus Products</div><h1>Products you can try, pilot, resell or back.</h1>'+
    '<p>Software from companies on Pegasus. Each one says what it needs right now: customers, pilot partners, resellers or investors. Signup and billing happen on the company\'s own site.</p>'+
    '<div class="pr-btns"><a class="pr-btn pri" href="/list-your-product">List your product</a><a class="pr-btn" href="#how">How it works</a></div></header>'+
    (rows.length?'<div class="pr-filter" role="group" aria-label="Filter by what the company needs">'+filters+'</div><section class="pr-grid" id="prGrid">'+rows.map(card).join("")+'</section>':'<div class="pr-empty">The first products are being added.</div>')+
    '<section class="pr-how" id="how" aria-label="How Pegasus Products works"><div><strong>1. List the product</strong><span>What it does, who it is for, pricing or trial, a video and screenshots. Free to list.</span></div>'+
    '<div><strong>2. Say what you need</strong><span>Customers, pilot partners, resellers, investors or a buyer. Each need gets its own button and its own requests.</span></div>'+
    '<div><strong>3. Pegasus shows it</strong><span>With your consent the product is posted to the Network Feed, sent to members and shared on Pegasus LinkedIn and Facebook.</span></div></section>'+
    '<div class="pr-list-cta"><div><strong>Built something people should try?</strong><p>List it in a few minutes. Requests come straight to you. Pegasus takes no commission.</p></div><a class="pr-btn pri" href="/list-your-product">List your product</a></div>'+
    '</main>'+footer()+
    '<script>(function(){var b=document.querySelectorAll(".pr-filter button"),c=document.querySelectorAll("#prGrid .pr-card");b.forEach(function(x){x.addEventListener("click",function(){b.forEach(function(y){y.classList.toggle("on",y===x)});var f=x.getAttribute("data-f");c.forEach(function(k){k.hidden=!(f==="all"||(" "+k.getAttribute("data-needs")+" ").indexOf(" "+f+" ")>=0);});});});})();</script>'+
    '</body></html>';
}

function ytId(u){const m=String(u||"").match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/);return m?m[1]:"";}
function vimeoId(u){const m=String(u||"").match(/vimeo\.com\/(?:video\/)?(\d{6,12})/);return m?m[1]:"";}
function mediaHTML(v,first){
  const src=safeUrl(v.url);if(!src) return "";
  const yt=ytId(src),vm=vimeoId(src);
  if(yt||vm) return '<div style="position:relative;aspect-ratio:16/9"><iframe src="'+(yt?"https://www.youtube-nocookie.com/embed/"+yt:"https://player.vimeo.com/video/"+vm)+'" title="'+esc(v.label||"Product video")+'" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="encrypted-media; picture-in-picture; fullscreen" loading="lazy"></iframe></div>';
  return '<video controls preload="none" playsinline'+(first?' data-first':'')+(v.poster?' poster="'+esc(safeUrl(v.poster))+'"':'')+'><source src="'+esc(src)+'" type="video/mp4"></video>';
}
function renderProduct(p,others){
  const vids=arr(p.videos),imgs=arr(p.image_urls).map(safeUrl).filter(Boolean);
  const heroImg=imgs[0]||(vids[0]&&vids[0].poster)||"";
  const meta=[p.category,p.stage_label||STAGE[p.stage]].filter(Boolean).join(" · ");
  const title=p.name+": "+p.tagline;
  const desc=(p.description||p.tagline).replace(/\s+/g," ").slice(0,300);
  const signup=utm(p.signup_url,p.slug,"primary");
  const site=utm(p.website_url,p.slug,"website");
  const learn=utm(p.learn_url,p.slug,"learn");
  const notes=p.intent_notes||{};

  const heroMedia=vids[0]?'<div class="pd-media">'+mediaHTML(vids[0],true)+'</div>'+(vids[0].label?'<div class="pd-cap">'+esc(vids[0].label)+'</div>':'')
    :heroImg?'<div class="pd-media"><img src="'+esc(heroImg)+'" alt="'+esc(p.name)+'"></div>':'';
  const btns='<div class="pr-btns">'+
    (signup?'<a class="pr-btn pri" href="'+esc(signup)+'" target="_blank" rel="noopener" data-track="click_signup">'+esc(p.primary_label||"Get started")+' ↗</a>':'')+
    '<button type="button" class="pr-btn'+(signup?'':' pri')+'" data-lead="call">Book a call</button></div>';
  const links=[site?'<a href="'+esc(site)+'" target="_blank" rel="noopener" data-track="click_site">Website ↗</a>':'',
    learn?'<a href="'+esc(learn)+'" target="_blank" rel="noopener" data-track="click_learn">Full presentation ↗</a>':'',
    p.company_slug?'<a href="/business/'+esc(p.company_slug)+'">'+esc(p.company_name)+' on Pegasus</a>':''].filter(Boolean).join("");

  const feats=arr(p.features).filter(f=>f&&f.t);
  const gallery=[...imgs.slice(vids.length?0:1).map(u=>({img:u})),...vids.slice(1).map(v=>({vid:v}))];
  const needs=arr(p.intents).filter(i=>NEED[i]).map(i=>{
    const n=NEED[i];const text=notes[i]||NEED_DEFAULT[i];
    const btn=(i==="customers"&&signup)?'<a class="pr-btn pri" href="'+esc(signup)+'" target="_blank" rel="noopener" data-track="click_signup">'+esc(p.primary_label||n.verb)+' ↗</a>'
      :'<button type="button" class="pr-btn'+(i==="customers"?' pri':'')+'" data-lead="'+i+'">'+esc(n.verb)+'</button>';
    const small=i==="investment"?'<small>Pegasus makes introductions only. It is not a broker-dealer or placement agent, and this is not an offer of securities.</small>'
      :i==="acquisition"?'<small>Handled privately. Nothing is published beyond this page.</small>':'';
    return '<div class="pd-need"><div class="pr-k">'+esc(n.label)+'</div><span>'+esc(text)+'</span>'+btn+small+'</div>';
  }).join("");

  const ld={"@context":"https://schema.org","@type":"SoftwareApplication","name":p.name,"description":desc,"applicationCategory":"BusinessApplication","operatingSystem":"Web","url":ORIGIN+"/products/"+p.slug,
    ...(heroImg?{"image":abs(heroImg)}:{}),"publisher":{"@type":"Organization","name":p.company_name}};
  const more=others.filter(o=>o.slug!==p.slug).slice(0,2);

  return head(title+" | Pegasus Products",desc,ORIGIN+"/products/"+p.slug,heroImg,'<script type="application/ld+json">'+JSON.stringify(ld).replace(/</g,"\\u003c")+'</script>')+nav()+
    '<main class="pr-wrap"><a class="pd-back" href="/products">← All products</a>'+
    '<section class="pd-hero"><div><div class="pr-k">'+esc(meta)+'</div><h1>'+esc(p.name)+'</h1><p class="pd-tag">'+esc(p.tagline)+'</p>'+
      (p.offer?'<span class="pr-offer">'+esc(p.offer)+'</span>':'')+btns+(links?'<div class="pd-links">'+links+'</div>':'')+'</div>'+
      '<div>'+heroMedia+'</div></section>'+
    (p.description?'<section class="pd-sec"><div class="pr-k">About</div><h2>What '+esc(p.name)+' does</h2><p class="pd-desc" style="max-width:760px">'+esc(p.description)+'</p>'+
      (feats.length?'<div class="pd-feat" style="margin-top:22px">'+feats.map(f=>'<div><strong>'+esc(f.t)+'</strong><span>'+esc(f.x||"")+'</span></div>').join("")+'</div>':'')+'</section>':'')+
    (gallery.length?'<section class="pd-sec"><div class="pr-k">Look inside</div><h2>Screens and video</h2><div class="pd-gal">'+gallery.map(g=>g.img?'<figure><img src="'+esc(g.img)+'" alt="'+esc(p.name)+' screen" loading="lazy"></figure>':'<figure>'+mediaHTML(g.vid,false)+(g.vid.label?'<figcaption>'+esc(g.vid.label)+'</figcaption>':'')+'</figure>').join("")+'</div></section>':'')+
    ((p.audience||p.pricing_text)?'<section class="pd-sec"><div class="pd-two">'+
      (p.pricing_text?'<div class="pd-tile dark"><div class="pr-k">Pricing</div><p>'+esc(p.offer||"Pricing")+'<small>'+esc(p.pricing_text)+'</small></p></div>':'')+
      (p.audience?'<div class="pd-tile"><div class="pr-k">Built for</div><p>'+esc(p.audience)+'</p></div>':'')+'</div></section>':'')+
    (needs?'<section class="pd-sec" id="needs"><div class="pr-k">What the company needs now</div><h2>How to work with '+esc(p.name)+'</h2><div class="pd-needs">'+needs+'</div></section>':'')+
    (more.length?'<section class="pd-sec"><div class="pr-k">More on Pegasus</div><h2>Other products</h2><div class="pr-grid">'+more.map(card).join("")+'</div></section>':'')+
    '<div class="pd-fine">'+(p.fine_print?esc(p.fine_print)+' ':'')+'Listed on Pegasus at '+esc(p.company_name)+'\'s request. Pegasus does not process payments and takes no commission on sales; requests sent from this page go directly to the company. <a href="/list-your-product" style="color:inherit">List your product</a>.</div>'+
    '</main>'+footer()+leadDialog(p)+trackJS(p.slug)+'</body></html>';
}

function leadDialog(p){
  const L={call:["Book a call","Tell "+p.name+" when and how to reach you."],customers:["Get started","Leave your details and "+p.name+" will set you up."],
    pilots:["Request a pilot","A few lines about your team and what you would test."],investment:["Request an introduction","Who you are and what you invest in. The company decides whether to meet."],
    partners:["Become a partner","Who your customers are and how you would work together."],acquisition:["Start a private conversation","Your company and what you have in mind. Kept private."]};
  return '<dialog class="pd-dlg" id="leadDlg"><form id="leadForm" novalidate><h3 id="ldT"></h3><p id="ldX"></p>'+
    '<input type="hidden" name="intent" id="ldI"><div class="pd-hp" aria-hidden="true"><label>Website<input name="website2" tabindex="-1" autocomplete="off"></label></div>'+
    '<div class="pd-row"><label>Full name *<input name="full_name" required maxlength="120" autocomplete="name"></label><label>Email *<input name="email" type="email" required maxlength="160" autocomplete="email"></label></div>'+
    '<div class="pd-row"><label>Phone<input name="phone" maxlength="40" autocomplete="tel"></label><label>Company<input name="company" maxlength="160" autocomplete="organization"></label></div>'+
    '<label>Your role<input name="title" maxlength="120" autocomplete="organization-title"></label>'+
    '<label>Message<textarea name="message" maxlength="2000"></textarea></label>'+
    '<p style="font-size:12px;color:var(--text3)">Your details go to '+esc(p.company_name)+' only, so they can reply to you.</p>'+
    '<div class="acts"><button type="button" class="x" id="ldClose">Cancel</button><span class="pd-msg" id="ldMsg" role="status"></span><button type="submit" class="pr-btn pri" id="ldGo">Send</button></div></form></dialog>'+
    '<script>(function(){var L='+JSON.stringify(L).replace(/</g,"\\u003c")+',S='+JSON.stringify(p.slug)+',d=document.getElementById("leadDlg"),f=document.getElementById("leadForm"),m=document.getElementById("ldMsg"),g=document.getElementById("ldGo");'+
    'document.querySelectorAll("[data-lead]").forEach(function(b){b.addEventListener("click",function(){var i=b.getAttribute("data-lead");document.getElementById("ldI").value=i;document.getElementById("ldT").textContent=L[i][0];document.getElementById("ldX").textContent=L[i][1];m.textContent="";g.disabled=false;f.hidden=false;if(d.showModal)d.showModal();else d.setAttribute("open","");});});'+
    'document.getElementById("ldClose").onclick=function(){d.close?d.close():d.removeAttribute("open");};'+
    'f.addEventListener("submit",function(e){e.preventDefault();var o={slug:S,source_url:location.href};new FormData(f).forEach(function(v,k){o[k]=String(v).trim();});'+
    'if(!o.full_name||!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(o.email)){m.textContent="Name and a valid email, please.";return;}g.disabled=true;m.textContent="Sending…";'+
    'fetch("/.netlify/functions/product-lead",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(o)}).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});}).then(function(x){'+
    'if(x.ok){f.reset();m.textContent="Sent. The company will reply to "+o.email+".";setTimeout(function(){d.close?d.close():d.removeAttribute("open");},2600);}else{g.disabled=false;m.textContent=(x.j&&x.j.error)||"Could not send. Try again.";}}).catch(function(){g.disabled=false;m.textContent="Could not send. Try again.";});});})();</script>';
}

function notFound(){
  return new Response(head("Product not found | Pegasus","","",'','')+nav()+'<main class="pr-wrap"><h1 style="font-size:32px">This product is not listed.</h1><p><a href="/products">See all products</a></p></main>'+footer()+'</body></html>',
    {status:404,headers:{"Content-Type":"text/html; charset=utf-8","X-Robots-Tag":"noindex","Cache-Control":"public, max-age=0, s-maxage=60"}});
}

export default async (request)=>{
  const u=new URL(request.url);
  const m=u.pathname.match(/^\/products(?:\/([^\/]+))?\/?$/);
  const slug=cleanSlug((m&&m[1])||u.searchParams.get("slug")||"");
  try{
    const rows=await loadAll();
    const H={"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=0, s-maxage=300, stale-while-revalidate=600","X-Robots-Tag":"index,follow,max-image-preview:large"};
    if(!slug) return new Response(renderList(rows),{status:200,headers:H});
    const p=rows.find(r=>r.slug===slug);
    if(!p) return notFound();
    return new Response(renderProduct(p,rows),{status:200,headers:H});
  }catch(e){
    console.error("[public-products]",e);
    return new Response('<!doctype html><title>Products temporarily unavailable</title><p>Products are temporarily unavailable. <a href="/">Pegasus Capital Network</a></p>',{status:503,headers:{"Content-Type":"text/html; charset=utf-8","Retry-After":"60","Cache-Control":"no-store"}});
  }
};
