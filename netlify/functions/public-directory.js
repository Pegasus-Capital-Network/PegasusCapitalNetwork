// Pegasus SEO — public, crawlable People / Businesses / Events directories.
// Businesses AND People are organized into capital-stack SECTIONS with sub
// (category / role) chips and dedicated landing pages for SEO. People are REAL,
// consented members only — grouped by their own public fields, never fabricated.

// Every outbound request gets a 4 s deadline: a hung connection falls into this
// function's own error path (503) instead of running into Netlify's 10 s limit (504).
const fetch=(u,o={})=>globalThis.fetch(u,o.signal?o:{...o,signal:AbortSignal.timeout(4000)});

const ORIGIN="https://pegasuscapitalnetwork.com";

// ── People taxonomy (inlined; Netlify functions do not reliably bundle a
//    cross-file ESM import, so keep each function self-contained). ──
const PERSON_SECTIONS = [
  { slug:"lenders",    label:"Lenders & Loan Officers" },
  { slug:"advisors",   label:"Brokers & Advisors" },
  { slug:"realestate", label:"Real Estate" },
  { slug:"investors",  label:"Investors & Capital" },
  { slug:"services",   label:"Services & Operators" },
  { slug:"other",      label:"Other" },
];
const PERSON_ROLES = [
  { slug:"loan-officers",       label:"Loan Officers",                 section:"lenders",    match:["loan officer","loan originator","mlo","mortgage loan originator"] },
  { slug:"real-estate-agents",  label:"Real Estate Agents & Brokers",  section:"realestate", match:["real estate agent","realtor","real estate broker","real estate salesperson"] },
  { slug:"mortgage-brokers",    label:"Mortgage Brokers",              section:"advisors",   match:["mortgage broker","broker"] },
  { slug:"developers",          label:"Developers",                    section:"realestate", match:["real estate developer","developer","homebuilder","builder"] },
  { slug:"property-managers",   label:"Property Managers",             section:"realestate", match:["property manager","property management"] },
  { slug:"private-lenders",     label:"Private & Hard Money Lenders",  section:"lenders",    match:["private lender","hard money","bridge lender"] },
  { slug:"financial-advisors",  label:"Financial Advisors & Planners", section:"advisors",   match:["financial advisor","financial planner","wealth manager","wealth advisor","wealth management","financial advisory"] },
  { slug:"capital-advisors",    label:"Capital Advisors",              section:"advisors",   match:["capital strategist","capital advisor","capital placement","investment banker","capital markets"] },
  { slug:"fund-managers",       label:"Fund Managers",                 section:"investors",  match:["fund manager","general partner","portfolio manager"] },
  { slug:"family-offices",      label:"Family Offices",                section:"investors",  match:["family office"] },
  { slug:"investors",           label:"Investors & LPs",               section:"investors",  match:["investor","limited partner","syndicator","syndication"] },
  { slug:"appraisers",          label:"Appraisers",                    section:"services",   match:["appraiser","appraisal"] },
  { slug:"attorneys",           label:"Attorneys",                     section:"services",   match:["attorney","lawyer","legal counsel"] },
  { slug:"accountants",         label:"Accountants & CPAs",            section:"services",   match:["cpa","accountant","accounting"] },
  { slug:"title-escrow",        label:"Title & Escrow Officers",       section:"services",   match:["escrow","title officer"] },
  { slug:"proptech",            label:"Proptech / Fintech",            section:"services",   match:["proptech","fintech","tokenization","rwa"] },
  { slug:"bankers",             label:"Bankers",                       section:"lenders",    match:["banker"] },
  { slug:"lenders",             label:"Lenders",                       section:"lenders",    match:["lender","lending"] },
  { slug:"capital-seekers",     label:"Capital Seekers",               section:"investors",  match:["borrower","seeking capital","capital seeker"] },
  { slug:"founders",            label:"Founders & Operators",          section:"services",   match:["founder","ceo","entrepreneur","startup","intrapreneur","operator","owner","principal"] },
];
const PR_BY_SLUG = Object.fromEntries(PERSON_ROLES.map(r => [r.slug, r]));
function personHaystack(p){
  const extra = Array.isArray(p && p.additional_roles) ? p.additional_roles.join(" ") : "";
  return [p && p.role, p && p.professional_title, p && p.headline, extra].filter(Boolean).join(" ").toLowerCase().replace(/_/g," ");
}
function classifyPerson(p){
  const h = personHaystack(p);
  if (h.trim()) { for (const r of PERSON_ROLES) { for (const kw of r.match) { if (h.includes(kw)) return r.slug; } } }
  return "other";
}
// Bento header for each business section root page (Dec 2026). Only real data:
// category counts and states come from the facet views, names are real
// listed companies, notes carry their source.
const SECTION_META={
  capital:{primary:["Find a lender for my deal","/find-a-lender"],secondary:["Invest in loans","/pegasus-direct-lending.html"],
    names:["United Wholesale Mortgage","Rocket Mortgage","Chase Home Lending","CrossCountry Mortgage","Wells Fargo Home Mortgage","Bank of America","PennyMac","U.S. Bank","Guild Mortgage"],
    note:{tickerRate:true,big:"",unit:"avg private lender rate",text:"Average rate across the lending programs lenders publish on Pegasus.",source:"Pegasus lending programs, updated every 15 minutes"},
    action:{k:"Lending programs",t:"See who lends what before you call anyone.",x:"Bridge, DSCR, construction, fix & flip and home loans, as lenders describe their own appetite.",href:"/lending-programs.html",cta:"Browse lending programs"},
    cap:{k:"Rankings",t:"2025 lender rankings by real origination volume (HMDA).",href:"/rankings",cta:"See the rankings"},
    jobs:{t:"Loan officers, underwriters, processors, closers.",href:"/jobs?cat=mlo"}},
  advisors:{primary:["Submit a capital need","/request-capital.html"],secondary:["Find a lender","/find-a-lender"],
    names:["Charles Schwab","Ameriprise Financial","Betterment","Cetera Financial Group","Commonwealth Financial Network","CAPTRUST","Carson Group","Cambridge Investment Research"],
    action:{k:"Capital placement",t:"Need capital placed for a project or a business?",x:"Describe the need once. It is reviewed, then shown to capital providers that fit.",href:"/request-capital.html",cta:"Submit a capital need"},
    cap:{k:"Capital",t:"Lenders and funds that work with advisors and brokers.",href:"/businesses/capital",cta:"Capital & lenders"},
    jobs:{t:"Advisors, planners, analysts and investor relations.",href:"/jobs?cat=advisor"}},
  realestate:{primary:["Find a real estate agent","/realtors.html"],secondary:["Finance a deal","/get-financing.html"],
    names:["CBRE","JLL","Cushman & Wakefield","Marcus & Millichap","Hines","Related Companies","Tishman Speyer","Greystar","Keller Williams Realty","Douglas Elliman"],
    action:{k:"Agents & brokers",t:"Looking for an agent?",x:"Agents and brokers have their own directory, by state and specialty.",href:"/realtors.html",cta:"Browse agents"},
    cap:{k:"Financing",t:"Bridge, DSCR and fix & flip lenders for investors.",href:"/get-financing.html",cta:"Finance an investment deal"},
    jobs:{t:"Agents, brokers, property and asset managers.",href:"/jobs?cat=real_estate_agent"}},
  construction:{primary:["List your company","/signup.html"],secondary:["Construction financing","/get-financing.html"],
    names:["Turner Construction Company","Bechtel","Kiewit","Gensler","DPR Construction","Mortenson","AECOM","Skanska USA","Clark Construction Group"],
    action:{k:"Construction financing",t:"Building? Finance ground-up and renovation.",x:"Ground-up construction and fix & flip lenders publish their programs on Pegasus.",href:"/get-financing.html",cta:"Get financing"},
    cap:{k:"Lenders",t:"Private and construction lenders by state.",href:"/businesses/capital/private-lenders",cta:"Private lenders"},
    jobs:{t:"Project managers, superintendents, estimators, trades.",href:"/jobs?cat=construction"}},
  energy:{primary:["List your company","/signup.html"],secondary:["Post a requirement","/infrastructure-submit.html"],
    names:["Equinix","Digital Realty","NextEra Energy Resources","GE Vernova","Quanta Services","Vertiv","Invenergy","Crusoe","Schneider Electric"],
    note:{big:"160+",unit:"weeks",text:"Lead time for large power transformers. Equipment, not land, now sets the schedule for data center and power projects.",source:"Wood Mackenzie data reported by Reuters, 2026"},
    action:{k:"Infrastructure marketplace",t:"Have equipment, powered land or a site? Need one?",x:"List an asset or post a buyer requirement. Reviewed before it goes live.",href:"/infrastructure",cta:"Open the marketplace"},
    cap:{k:"Project capital",t:"Infrastructure funds and investors for energy and data center projects.",href:"/businesses/energy/energy-capital",cta:"See capital providers"},
    jobs:{t:"Electricians, engineers, data center operations.",href:"/jobs?cat=energy"}},
  business:{primary:["List a business for sale","/franchises-for-sale#submit"],secondary:["Franchises & Businesses for Sale","/franchises-for-sale"],
    names:["Lincoln International","Harris Williams","Sunbelt Business Brokers","Kroll","Houlihan Lokey","Benchmark International","Teamshares","Axial"],
    action:{k:"Businesses for Sale",t:"Buying or selling an operating business?",x:"Browse confidential listings with built-in SBA financing estimates and zero platform commissions.",href:"/franchises-for-sale",cta:"Browse businesses for sale"},
    cap:{k:"Acquisition financing",t:"SBA, business lenders, and private credit backing acquisitions.",href:"/businesses/capital/sba-business-lenders",cta:"SBA & business lenders"},
    jobs:{t:"M&A analysts, business brokers, deal teams.",href:"/jobs?cat=m_and_a"}},
  franchise:{primary:["Browse Franchises for Sale","/franchises-for-sale"],secondary:["List a franchise (Free)","/franchises-for-sale#submit"],
    names:["Marriott International","Hilton","McDonald's","Planet Fitness","Wingstop","The UPS Store","Neighborly","Jersey Mike's Subs"],
    action:{k:"Franchises for Sale",t:"Buying or selling an established franchise?",x:"Explore verified franchise resales with built-in SBA financing calculators and confidential NDA Deal Rooms.",href:"/franchises-for-sale",cta:"Open Franchises for Sale"},
    cap:{k:"Franchise finance",t:"Franchise lenders and SBA programs listed alongside the brands.",href:"/businesses/franchise/franchise-finance",cta:"Franchise lenders"},
    jobs:{t:"General managers, multi-unit and franchise operations.",href:"/jobs?cat=franchise"}},
  international:{primary:["List your organization","/signup.html"],secondary:["Introduce a mandate","/private-network.html#register"],
    names:["AmCham Dubai","JETRO","Invest Saudi","U.S.-India Business Council","Amcham Brasil","AmCham Poland","American Chamber of Commerce in Ukraine","Fragomen"],
    action:{k:"Private Network",t:"Investing in the US from abroad?",x:"Family offices and international investors introduce their mandate to US developers and lenders.",href:"/private-network.html#register",cta:"Introduce your mandate"},
    cap:{k:"EB-5",t:"Foreign investment and EB-5 sponsors.",href:"/businesses/international/foreign-investment",cta:"Foreign investment & EB-5"},
    jobs:{t:"International business, trade and market entry roles.",href:"/jobs?cat=international"}},
  services:{primary:["List your firm","/signup.html"],secondary:["Find a lender","/find-a-lender"],
    names:["Aon","Acrisure","Alliant Insurance Services","Arch MI","AppFolio","Armanino LLP","Appraisal Nation","Accruit"],
    action:{k:"Closing",t:"The firms that take a deal from term sheet to closing.",x:"Title and escrow, appraisal, insurance, legal and 1031, accounting and tax.",href:"/businesses/services/title-escrow",cta:"Title & escrow"},
    cap:{k:"Capital",t:"Lenders your clients are working with.",href:"/businesses/capital",cta:"Capital & lenders"},
    jobs:{t:"Escrow, title, appraisal and closing roles.",href:"/jobs?cat=escrow_title"}}
};
function bentoHTML(ctx){
  const {secObj,rows,stateFacets,activeSection,ticker}=ctx;
  const m=SECTION_META[activeSection]; if(!secObj||!m) return "";
  const subs=(secObj.subs||[]).slice().sort((a,b)=>b.n-a.n);
  const max=Math.max(1,...subs.map(c=>c.n));
  const k=t=>'<span class="bt-k">'+esc(t)+'</span>';
  const cats='<div class="bt bt-cats">'+'<div class="bt-head">'+k("Who is here")+'<span class="bt-total">'+Number(secObj.total).toLocaleString("en-US")+' <small>companies</small></span></div>'+
    subs.map(c=>'<a class="bt-row" href="'+esc(dirPath("businesses",activeSection,c.slug))+'"><span class="bt-name">'+esc(c.label)+'</span><span class="bt-bar"><i style="width:'+Math.max(4,Math.round(c.n/max*100))+'%"></i></span><span class="bt-n">'+c.n+'</span></a>').join("")+'</div>';
  let note="";
  if(m.note){
    const big=m.note.tickerRate?(ticker&&ticker.rate?ticker.rate:""):m.note.big;
    if(big) note='<div class="bt bt-dark">'+k(m.note.tickerRate?"Market":"Market note")+'<div class="bt-big">'+esc(big)+' <small>'+esc(m.note.unit)+'</small></div><p>'+esc(m.note.text)+'</p><span class="bt-src">'+esc(m.note.source)+'</span></div>';
  }
  if(!note) note='<div class="bt bt-dark">'+k("On Pegasus")+'<div class="bt-big">'+Number(secObj.total).toLocaleString("en-US")+' <small>companies</small></div><p>'+esc(subs.length)+' categories. Every page is public and can be claimed by the company it describes.</p></div>';
  const action='<a class="bt bt-soft" href="'+esc(m.action.href)+'">'+k(m.action.k)+'<strong>'+esc(m.action.t)+'</strong><span>'+esc(m.action.x)+'</span><em>'+esc(m.action.cta)+' →</em></a>';
  const names=(m.names&&m.names.length?m.names:[...new Set((rows||[]).map(r=>txt(r.name)).filter(Boolean))].slice(0,9));
  const comp='<div class="bt bt-names">'+k("Companies on Pegasus")+'<div class="bt-chips">'+names.map(n=>'<span>'+esc(n)+'</span>').join("")+'</div><span class="bt-mut">Is your company listed? Claim the page to add your team, projects and contacts.</span></div>';
  const sc=[...stateCounts(stateFacets||[],activeSection,null).entries()].sort((a,b)=>b[1]-a[1]).slice(0,8);
  const states=sc.length?'<div class="bt bt-states">'+k("By state")+'<div class="bt-chips">'+sc.map(([st,n])=>'<a href="'+esc(dirPath("businesses",activeSection,null,st))+'">'+esc(STATE_NAMES[st])+' '+n+'</a>').join("")+'</div></div>':'';
  const cap='<a class="bt bt-link" href="'+esc(m.cap.href)+'">'+k(m.cap.k)+'<strong>'+esc(m.cap.t)+'</strong><em>'+esc(m.cap.cta)+' →</em></a>';
  const jobs='<a class="bt bt-link" href="'+esc(m.jobs.href)+'">'+k("Jobs & Talent")+'<strong>'+esc(m.jobs.t)+'</strong><em>Post a role or find work →</em></a>';
  return '<style>.biz-cats,.biz-states{display:none}</style><section class="bento'+(states?'':' nostates')+'" aria-label="'+esc(secObj.label)+' at a glance">'+cats+note+action+comp+states+cap+jobs+'</section>';
}
// Next-step links under the heading of each expansion section.
const SECTION_LINKS={
  construction:[["Construction financing","/get-financing.html"],["Construction jobs","/jobs?cat=construction"],["List your company","/signup.html"]],
  energy:[["Infrastructure & energy marketplace","/infrastructure"],["Energy jobs","/jobs?cat=energy"],["List your company","/signup.html"]],
  business:[["Business capital & SBA lenders","/businesses/capital/sba-business-lenders"],["List your company","/signup.html"]],
  franchise:[["Franchise jobs","/jobs?cat=franchise"],["List your company","/signup.html"]],
  international:[["International investors & partners","/private-network.html"],["List your organization","/signup.html"]]
};
// Section-specific intro copy for the business directory (expansion sections, migration 109).
const SECTION_DESC={
  construction:"developers, general contractors, trade contractors, architects and engineers. Find the team for your next project, and the capital to build it.",
  energy:"renewable and storage developers, utilities, EPC contractors, power equipment suppliers, data centers and the capital behind them.",
  business:"business brokers, M&A advisors, search funds, family business and succession advisors, and valuation firms. For owners planning a sale, a transition or a next generation.",
  franchise:"franchise brands, multi-unit operators, franchise consultants and franchise lenders. Where operators find their next brand, territory and financing.",
  international:"chambers of commerce, trade councils, market-entry and investment-promotion organizations, EB-5 sponsors and cross-border legal firms. Find who already works in the market you want to enter."
};
function sectionOf(roleSlug){ return (PR_BY_SLUG[roleSlug] && PR_BY_SLUG[roleSlug].section) || "other"; }
function buildPeopleSections(rows){
  const counts = {};
  for (const row of rows) {
    const role = row._role || classifyPerson(row);
    const sec = sectionOf(role);
    (counts[sec] = counts[sec] || {})[role] = (counts[sec][role] || 0) + 1;
  }
  const out = [];
  for (const s of PERSON_SECTIONS) {
    const rc = counts[s.slug]; if (!rc) continue;
    const subs = PERSON_ROLES.filter(r => r.section === s.slug && rc[r.slug]).map(r => ({ slug:r.slug, label:r.label, n:rc[r.slug] }));
    const total = subs.reduce((a,x)=>a+x.n,0);
    if (total > 0) out.push({ slug:s.slug, label:s.label, total, subs });
  }
  return out;
}
const PAGE_SIZE=48;
const PEOPLE_MAX=1000;
function env(name){return globalThis.Netlify?.env?.get(name)||"";}
function cfg(){
  const url=env("SUPABASE_URL"),key=env("SUPABASE_PUBLISHABLE_KEY");
  if(!url||!key) throw new Error("Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY");
  return {url:url.replace(/\/$/,""),key};
}
function esc(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
function txt(v){return String(v||"").replace(/\s+/g," ").trim();}
function role(v){return txt(v).replace(/_/g," ").replace(/\b\w/g,c=>c.toUpperCase());}
function pageNum(v){const n=parseInt(v||"1",10);return Number.isFinite(n)&&n>0?Math.min(n,1000):1;}
function cleanSlug(v){const s=String(v||"").trim();return /^[a-z0-9][a-z0-9-]*$/i.test(s)?s:"";}
// US states + DC + PR. A state code is only ever used (URL, PostgREST filter,
// H1) after it has been validated against this map via cleanState().
const STATE_NAMES={AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",DE:"Delaware",DC:"District of Columbia",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",PR:"Puerto Rico",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming"};
function cleanState(v){const s=String(v||"").trim().toUpperCase();return Object.prototype.hasOwnProperty.call(STATE_NAMES,s)?s:"";}
// "$1.2B" / "$504M" / "$9.8M" / "$900K" — compact USD for the HMDA badge.
function fmtUsd(n){
  const v=Number(n);if(!Number.isFinite(v)||v<=0) return "";
  if(v>=1e9) return "$"+(v/1e9).toFixed(1)+"B";
  if(v>=1e7) return "$"+Math.round(v/1e6)+"M";
  if(v>=1e6) return "$"+(v/1e6).toFixed(1)+"M";
  if(v>=1e3) return "$"+Math.round(v/1e3)+"K";
  return "$"+Math.round(v);
}
function fmtInt(n){const v=Number(n);return Number.isFinite(v)?Math.round(v).toLocaleString("en-US"):"";}
function parseTotal(cr){const m=String(cr||"").match(/\/(\d+)$/);return m?parseInt(m[1],10):null;}
async function fetchRows(path,params,page){
  const {url,key}=cfg();
  const offset=(page-1)*PAGE_SIZE;
  const qs=new URLSearchParams(params);
  const res=await fetch(url+"/rest/v1/"+path+"?"+qs.toString(),{
    headers:{apikey:key,Authorization:"Bearer "+key,Range:offset+"-"+(offset+PAGE_SIZE-1),"Range-Unit":"items",Prefer:"count=exact"}
  });
  if(res.status===416) return {rows:[],total:parseTotal(res.headers.get("content-range"))};
  if(!res.ok){const body=await res.text().catch(()=> "");throw new Error(path+" directory query failed: "+res.status+" "+body.slice(0,300));}
  return {rows:await res.json(),total:parseTotal(res.headers.get("content-range"))};
}
// Business facet counts (small table) → section tabs + category chips.
async function loadBusinessFacets(){
  try{
    const {url,key}=cfg();
    const qs=new URLSearchParams({select:"section_slug,section_label,section_sort,cat_slug,cat_label,cat_sort,n",order:"section_sort.asc,cat_sort.asc"});
    const res=await fetch(url+"/rest/v1/public_business_facets?"+qs.toString(),{
      headers:{apikey:key,Authorization:"Bearer "+key,Range:"0-499","Range-Unit":"items"}
    });
    if(!res.ok) return [];
    const rows=await res.json();
    return Array.isArray(rows)?rows:[];
  }catch(_){return [];}
}
// State × section × category counts (small table) → "Browse by state" chips,
// state-page counts. Rows only carry valid 2-letter states.
async function loadStateFacets(){
  try{
    const {url,key}=cfg();
    const qs=new URLSearchParams({select:"state_code,section_slug,cat_slug,n"});
    const res=await fetch(url+"/rest/v1/public_business_state_facets?"+qs.toString(),{
      headers:{apikey:key,Authorization:"Bearer "+key,Range:"0-9999","Range-Unit":"items"}
    });
    if(!res.ok) return [];
    const rows=await res.json();
    return Array.isArray(rows)?rows:[];
  }catch(_){return [];}
}
// Per-state totals for the current section/category scope, largest first.
function stateCounts(stateFacets,activeSection,activeSub){
  const counts=new Map();
  for(const f of stateFacets){
    const st=cleanState(f.state_code);if(!st) continue;
    if(activeSection!=="all"&&(cleanSlug(f.section_slug)||"other")!==activeSection) continue;
    if(activeSub&&(cleanSlug(f.cat_slug)||"other")!==activeSub) continue;
    counts.set(st,(counts.get(st)||0)+(Number(f.n)||0));
  }
  return counts;
}
function buildBusinessSections(facets){
  const map=new Map();
  for(const f of facets){
    const ss=cleanSlug(f.section_slug)||"other";
    if(!map.has(ss)) map.set(ss,{slug:ss,label:txt(f.section_label)||"Other",sort:f.section_sort??99,total:0,subs:[]});
    const s=map.get(ss);
    const cs=cleanSlug(f.cat_slug)||"other";
    s.subs.push({slug:cs,label:txt(f.cat_label)||"Other",sort:f.cat_sort??99,n:f.n||0});
    s.total+=(f.n||0);
  }
  const sections=[...map.values()].sort((a,b)=>a.sort-b.sort||a.label.localeCompare(b.label));
  for(const s of sections) s.subs.sort((a,b)=>a.sort-b.sort||a.label.localeCompare(b.label));
  return sections;
}
// All listable public profiles (safe columns only — never email/phone), each
// tagged with its inferred role for section grouping + filtering.
async function loadPeopleAll(){
  const {url,key}=cfg();
  const qs=new URLSearchParams({
    select:"profile_slug,full_name,role,professional_title,company_name,location,avatar_url,headline,additional_roles,updated_at",
    // Only live profiles: concierge-built ones stay 'pending' until activated.
    profile_slug:"not.is.null",full_name:"not.is.null",status:"eq.active",order:"updated_at.desc"
  });
  const res=await fetch(url+"/rest/v1/profiles?"+qs.toString(),{
    headers:{apikey:key,Authorization:"Bearer "+key,Range:"0-"+(PEOPLE_MAX-1),"Range-Unit":"items"}
  });
  if(!res.ok){const body=await res.text().catch(()=> "");throw new Error("people query failed: "+res.status+" "+body.slice(0,200));}
  const rows=await res.json();
  if(!Array.isArray(rows)) return [];
  for(const r of rows) r._role=classifyPerson(r);
  return rows;
}
async function loadBusinesses(section,category,state,page){
  const params={
    select:"presence_type,name,slug,tagline,short_description,category,industry,location,market,status,section_slug,cat_slug,state_code,hmda_rank,hmda_volume_usd,hmda_count,unclaimed",
    // Category/state landing pages lead with the largest lenders (HMDA 2025).
    order:(state||category)?"hmda_rank.asc.nullslast,name.asc":"name.asc"
  };
  if(section&&section!=="all") params.section_slug="eq."+section;
  if(category) params.cat_slug="eq."+category;
  if(state) params.state_code="eq."+state;
  try{
    return await fetchRows("public_business_directory",params,page);
  }catch(err){
    console.warn("[public-directory] taxonomy view unavailable, flat fallback:",err&&err.message);
    return await fetchRows("public_presence_previews",{
      select:"presence_type,name,slug,tagline,short_description,category,industry,location,market,status",
      presence_type:"eq.company",status:"eq.active",order:"name.asc"
    },page);
  }
}
// Active Featured (house) / Sponsored (paid) placements — a handful of rows.
// Pegasus market numbers (avg private lender rate) for the Capital bento.
async function loadTicker(){
  try{
    const {url,key}=cfg();
    const res=await fetch(url+"/rest/v1/market_ticker?select=symbol,value&symbol=in.(PEG_RATE)",{headers:{apikey:key,Authorization:"Bearer "+key}});
    if(!res.ok) return {};
    const rows=await res.json(); const r=(rows||[]).find(x=>x.symbol==="PEG_RATE");
    const v=r?parseFloat(r.value):NaN; return isFinite(v)?{rate:v.toFixed(2)+"%"}:{};
  }catch(_){return {};}
}
async function loadPlacements(){
  try{
    const {url,key}=cfg();
    const qs=new URLSearchParams({select:"slug,name,category,cat_slug,cat_label,section_slug,location,state_code,tagline,short_description,hmda_rank,kind,weight,surfaces,states,perk",order:"weight.desc,name.asc"});
    const res=await fetch(url+"/rest/v1/public_business_placements?"+qs.toString(),{headers:{apikey:key,Authorization:"Bearer "+key,Range:"0-49","Range-Unit":"items"}});
    if(!res.ok) return [];
    const rows=await res.json();
    return Array.isArray(rows)?rows.filter(r=>r&&Array.isArray(r.surfaces)&&r.surfaces.includes("directory")):[];
  }catch(_){return [];}
}
// Featured (house) placements show on the main /businesses directory AND within
// their own matching industry section (e.g. mortgage in Capital, brokerage in
// Real Estate) — never leaking into unrelated industries like M&A or Energy.
// Sponsored ones and founding-offer Featured perks (migration 104) also only
// show where relevant (matching section / category / state).
function placementsFor(list,activeSection,activeSub,activeState){
  const out=list.filter(p=>{
    if(p.kind==="featured"&&!p.perk){
      if(activeSection==="all") return true;
      if(p.section_slug) return p.section_slug===activeSection;
      return true;
    }
    if(activeSection!=="all"&&p.section_slug!==activeSection) return false;
    if(activeSub&&p.cat_slug!==activeSub) return false;
    if(activeState){const sts=Array.isArray(p.states)?p.states:[];if(!(sts.includes(activeState)||p.state_code===activeState)) return false;}
    return true;
  });
  const rnd=new Map(out.map(p=>[p,Math.random()]));
  const rank=p=>p.kind==="featured"&&!p.perk?0:p.kind==="sponsored"?1:2;
  out.sort((a,b)=>rank(a)-rank(b)||(b.weight||0)-(a.weight||0)||rnd.get(a)-rnd.get(b));
  return out.slice(0,4);
}
async function searchBusinesses(q){
  const {url,key}=cfg();
  const res=await fetch(url+"/rest/v1/rpc/search_businesses",{method:"POST",
    headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Accept:"application/json"},
    body:JSON.stringify({p_q:q,p_limit:50})});
  if(!res.ok){const body=await res.text().catch(()=> "");throw new Error("search failed: "+res.status+" "+body.slice(0,200));}
  const rows=await res.json();
  return Array.isArray(rows)?rows:[];
}
function placementTag(kind){
  return kind==="featured"?'<span class="dir-tag">Featured</span>':kind==="sponsored"?'<span class="dir-tag dir-tag-sp">Sponsored</span>':"";
}
// Enrich only already-listed businesses from the existing public discovery view.
// The search/placement projections omit their saved logo and description.
async function enrichBusinessCards(rows){
  const slugs=[...new Set(rows.map(r=>r.slug).filter(s=>/^[a-z0-9-]+$/i.test(s||"")))];
  if(!slugs.length) return rows;
  const {url,key}=cfg();
  const qs=new URLSearchParams({select:"slug,logo_url,tagline,short_description,category,industry",slug:"in.("+slugs.join(",")+")"});
  const res=await fetch(url+"/rest/v1/public_business_discovery?"+qs,{headers:{apikey:key,Authorization:"Bearer "+key}});
  if(!res.ok) throw new Error("public business card details unavailable: "+res.status);
  const details=new Map((await res.json()).map(r=>[r.slug,r]));
  return rows.map(r=>({...r,...(details.get(r.slug)||{})}));
}
// Client type-ahead for the search box (plain ES5, no template literals).
const SEARCH_JS=String.raw`<script>(function(){var i=document.getElementById("dirQ"),box=document.getElementById("dirSug");if(!i||!box)return;var t=null,seq=0,act=-1;
function e(v){return String(v==null?"":v).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function hide(){box.hidden=true;box.innerHTML="";act=-1;}
function tag(p){return p==="featured"?'<span class="dir-tag">Featured</span>':p==="sponsored"?'<span class="dir-tag dir-tag-sp">Sponsored</span>':"";}
function draw(rows){act=-1;if(!rows.length){box.innerHTML='<div class="dir-sug-empty">No companies match</div>';box.hidden=false;return;}
box.innerHTML=rows.map(function(r,k){var m=[r.cat_label,r.location].filter(Boolean).join(" · ");var logo=r.logo_url&&/^https?:\/\//i.test(r.logo_url)?'<img width="36" height="36" style="object-fit:contain;float:left;margin-right:10px;background:#fff;border-radius:6px" src="'+e(r.logo_url)+'" alt="'+e(r.name)+' logo">':'';return '<a role="option" id="dirSug'+k+'" href="/business/'+encodeURIComponent(r.slug)+'">'+logo+'<span class="dir-sug-n">'+e(r.name)+'</span>'+tag(r.placement)+(m?'<span class="dir-sug-m">'+e(m)+'</span>':'')+(r.short_description||r.tagline?'<span class="dir-sug-m">'+e(r.short_description||r.tagline)+'</span>':'')+'</a>';}).join("")+
'<a class="dir-sug-all" href="/businesses/search?q='+encodeURIComponent(i.value.trim())+'">See all results →</a>';box.hidden=false;}
i.addEventListener("input",function(){clearTimeout(t);var q=i.value.trim();if(!q){hide();return;}t=setTimeout(function(){var my=++seq;fetch("/api/business-search?q="+encodeURIComponent(q)+"&limit=8").then(function(r){return r.ok?r.json():[];}).then(function(rows){if(my===seq&&i.value.trim())draw(Array.isArray(rows)?rows:[]);}).catch(function(){});},160);});
i.addEventListener("keydown",function(ev){var as=box.querySelectorAll("a[role=option]");if(box.hidden||!as.length)return;if(ev.key==="ArrowDown"||ev.key==="ArrowUp"){ev.preventDefault();act=(act+(ev.key==="ArrowDown"?1:-1)+as.length)%as.length;for(var k=0;k<as.length;k++)as[k].classList.toggle("on",k===act);i.setAttribute("aria-activedescendant","dirSug"+act);}else if(ev.key==="Enter"&&act>=0){ev.preventDefault();location.href=as[act].getAttribute("href");}else if(ev.key==="Escape"){hide();}});
document.addEventListener("click",function(ev){if(!ev.target.closest||!ev.target.closest(".dir-search"))hide();});})();</script>`;
// Search box (GET /businesses/search?q=) with a type-ahead dropdown fed by /api/business-search.
function searchBox(q){
  return '<form class="dir-search" action="/businesses/search" method="get" role="search" autocomplete="off">'+
    '<input id="dirQ" name="q" type="search" value="'+esc(q||"")+'" placeholder="Search companies by name…" aria-label="Search companies" aria-autocomplete="list" aria-controls="dirSug" maxlength="80">'+
    '<button type="submit">Search</button><div id="dirSug" class="dir-sug" role="listbox" hidden></div></form>'+SEARCH_JS;
}
const SEARCH_CSS='.dir-search{position:relative;display:flex;gap:8px;max-width:620px;margin:20px auto 0}.dir-search input{flex:1;min-width:0;padding:12px 16px;border:1px solid var(--border);border-radius:12px;background:var(--bg1);color:var(--text);font-size:14px}.dir-search button{padding:0 18px;border:0;border-radius:12px;background:var(--blue);color:#fff;font-weight:600;cursor:pointer}'+
  '.dir-sug{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:20;background:var(--bg1);border:1px solid var(--border);border-radius:12px;box-shadow:var(--sh-card);text-align:left;overflow:hidden}.dir-sug a{display:block;padding:10px 14px;text-decoration:none;color:var(--text);border-bottom:1px solid var(--border)}.dir-sug a.on,.dir-sug a:hover{background:var(--blue-dim)}.dir-sug-n{font-weight:600;font-size:13.5px}.dir-sug-m{display:block;font-size:11.5px;color:var(--text3);margin-top:2px}.dir-sug-all{font-size:12px;color:var(--blue)!important}.dir-sug-empty{padding:12px 14px;font-size:12.5px;color:var(--text3)}'+
  '.dir-tag{display:inline-block;vertical-align:middle;margin-left:6px;font-size:9.5px;font-family:var(--mono);letter-spacing:.06em;text-transform:uppercase;color:#7a5a00;background:#f6e7b8;border-radius:999px;padding:2px 7px}.dir-tag-sp{color:var(--text2);background:var(--bg2,#eef0f3)}'+
  '.dir-feat{margin-top:22px}.dir-feat .dir-grid{margin-top:8px}.dir-feat .dir-card{border-color:#e3c76d}.dir-feat-h{font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--text3)}';
// state (validated 2-letter code) appends the pretty "/in/:st" suffix (lowercase).
function dirPath(kind,section,sub,state){
  const base=kind==="people"?"/people":kind==="businesses"?"/businesses":"/"+kind;
  let p=base;
  if(section&&section!=="all"){p+="/"+section;if(sub)p+="/"+sub;}
  if(state) p+="/in/"+state.toLowerCase();
  return p;
}
// Shared section tabs + sub-chips for sectioned directories (businesses, people).
// When a state is active (businesses only) every tab/chip keeps the state so
// navigating between sections/categories stays within that state.
function sectionNav(kind,sections,activeSection,activeSub,state){
  if(!sections.length) return "";
  const grand=sections.reduce((a,s)=>a+s.total,0);
  let secRow='<div class="biz-sections"><a href="'+esc(dirPath(kind,null,null,state))+'" class="'+(activeSection==="all"?"on":"")+'">All <span>'+grand+'</span></a>';
  for(const s of sections){
    secRow+='<a href="'+esc(dirPath(kind,s.slug,null,state))+'" class="'+(activeSection===s.slug?"on":"")+'">'+esc(s.label)+' <span>'+s.total+'</span></a>';
  }
  secRow+='</div>';
  let subRow="";
  if(activeSection!=="all"){
    const sec=sections.find(s=>s.slug===activeSection);
    if(sec&&sec.subs.length){
      subRow='<div class="biz-cats"><a href="'+esc(dirPath(kind,sec.slug,null,state))+'" class="'+(!activeSub?"on":"")+'">All '+esc(sec.label)+'</a>';
      for(const c of sec.subs){
        subRow+='<a href="'+esc(dirPath(kind,sec.slug,c.slug,state))+'" class="'+(activeSub===c.slug?"on":"")+'">'+esc(c.label)+' <span>'+c.n+'</span></a>';
      }
      subRow+='</div>';
    }
  }
  return secRow+subRow;
}
// "Browse by state" chip row: top 12 states (by count) within the current
// section/category scope, plus an "All states" chip that drops the state.
function stateNav(kind,stateFacets,activeSection,activeSub,activeState){
  const counts=stateCounts(stateFacets,activeSection,activeSub);
  const top=[...counts.entries()].filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,12);
  if(activeState&&!top.some(([s])=>s===activeState)) top.push([activeState,counts.get(activeState)||0]);
  if(!top.length) return "";
  let row='<div class="biz-states"><span class="biz-states-label">Browse by state</span><a href="'+esc(dirPath(kind,activeSection,activeSub))+'" class="'+(!activeState?"on":"")+'">All states</a>';
  for(const [st,n] of top){
    row+='<a href="'+esc(dirPath(kind,activeSection,activeSub,st))+'" class="'+(activeState===st?"on":"")+'">'+esc(STATE_NAMES[st])+' <span>'+n+'</span></a>';
  }
  return row+'</div>';
}
// HMDA 2025 badge line for company cards (rank 1 = largest originator).
function hmdaBadge(item){
  const rank=Number(item.hmda_rank);
  if(!Number.isFinite(rank)||rank<1) return "";
  const parts=[];
  if(rank<=100) parts.push("Top 100 U.S. lender");else if(rank<=1000) parts.push("Top 1000 U.S. lender");
  parts.push("#"+fmtInt(rank)+" nationwide");
  const vol=fmtUsd(item.hmda_volume_usd);if(vol) parts.push(vol+" 2025 originations");
  const cnt=Number(item.hmda_count);if(Number.isFinite(cnt)&&cnt>0) parts.push(fmtInt(cnt)+" loans");
  return '<span class="dir-badge">'+esc(parts.join(" · "))+'</span>';
}
function card(item,kind){
  if(kind==="people"){
    const slug=encodeURIComponent(item.profile_slug||"");
    const meta=[txt(item.professional_title)||role(item.role),txt(item.company_name),txt(item.location)].filter(Boolean).join(" · ");
    const av=txt(item.avatar_url);
    return '<article class="dir-card"><a class="dir-link" href="/u/'+slug+'">'+
      (av?'<img class="dir-avatar" src="'+esc(av)+'" alt="'+esc(item.full_name||"")+'" loading="lazy" width="68" height="68">':'<div class="dir-avatar dir-initial">'+esc((txt(item.full_name)[0]||"P").toUpperCase())+'</div>')+
      '<div><h2>'+esc(item.full_name||"Pegasus Member")+'</h2>'+(meta?'<p class="dir-meta">'+esc(meta)+'</p>':'')+
      (txt(item.headline)?'<p class="dir-desc">'+esc(txt(item.headline))+'</p>':'')+
      '<span class="dir-open">View profile →</span></div></a></article>';
  }
  const seg=kind==="events"?"event":"business";
  const meta=[txt(item.category),txt(item.industry),txt(item.location),txt(item.market)].filter(Boolean).join(" · ");
  const desc=txt(item.short_description)||txt(item.tagline);
  const logo=txt(item.logo_url);
  return '<article class="dir-card"><a class="dir-link" href="/'+seg+'/'+encodeURIComponent(item.slug||"")+'">'+
    (logo&&/^https?:\/\//i.test(logo)?'<img class="dir-avatar" style="object-fit:contain;border-radius:12px;background:#fff" src="'+esc(logo)+'" alt="'+esc(item.name||"Business")+' logo" loading="lazy" width="68" height="68">':'<div class="dir-avatar dir-initial">'+esc((txt(item.name)[0]||"P").toUpperCase())+'</div>')+
    '<div><h2>'+esc(item.name||"Pegasus "+(kind==="events"?"Event":"Business"))+(item.placement?" "+placementTag(item.placement):"")+'</h2>'+(meta?'<p class="dir-meta">'+esc(meta)+'</p>':'')+
    (kind==="events"?'':hmdaBadge(item))+
    (desc?'<p class="dir-desc">'+esc(desc)+'</p>':'')+'<span class="dir-open">View '+(kind==="events"?"event":"business")+' →</span></div></a></article>';
}
function render(ctx){
  const {kind,page,rows,total,sections=[],activeSection="all",activeSub=null,stateFacets=[],featured=[],search=null}=ctx;
  if(search!==null) return renderSearch(ctx);
  const sectioned=(kind==="businesses"||kind==="people");
  const activeState=kind==="businesses"?(cleanState(ctx.activeState)||null):null;
  const stateName=activeState?STATE_NAMES[activeState]:"";
  const label=kind==="people"?"People":kind==="events"?"Events":"Businesses";
  const singular=kind==="people"?"professionals":kind==="events"?"capital and industry events":"companies";

  let secObj=null,subObj=null;
  if(sectioned&&activeSection!=="all"){
    secObj=sections.find(s=>s.slug===activeSection)||null;
    if(secObj&&activeSub) subObj=secObj.subs.find(c=>c.slug===activeSub)||null;
  }
  const path=sectioned?dirPath(kind,activeSection,activeSub,activeState):("/"+kind);
  const canonical=ORIGIN+path+(page>1?"?page="+page:"");
  const scopeLabel=subObj?subObj.label:secObj?secObj.label:"Companies";
  const h1=activeState?scopeLabel+" in "+stateName:subObj?subObj.label:secObj?secObj.label:label;
  const title=(activeState?h1:subObj?subObj.label+" — "+label:secObj?secObj.label+" — "+label:label)+" — Pegasus Capital Network"+(page>1?" | Page "+page:"");

  let desc;
  if(activeState){
    const n=total!=null?total:(stateCounts(stateFacets,activeSection,activeSub).get(activeState)||0);
    // The HMDA ranking only means something for lenders (Capital & Lenders section).
    const ranked=(activeSection==="capital"||activeSection==="all")?", ranked by 2025 mortgage origination volume (HMDA)":"";
    desc=(n>0?n+" "+scopeLabel.toLowerCase():scopeLabel)+" in "+stateName+" on Pegasus Capital Network"+ranked+". Public, claimable company pages.";
  }else if(kind==="businesses"){
    const secDesc=secObj&&SECTION_DESC[secObj.slug];
    desc=subObj?"Browse "+subObj.label.toLowerCase()+" on Pegasus Capital Network"+(secDesc?" — "+secDesc:" — claimable company pages across private capital, lending, real estate and investment.")
      :secObj?(secDesc?secObj.label+" on Pegasus Capital Network — "+secDesc:"Browse "+secObj.label.toLowerCase()+" on Pegasus Capital Network — companies across private capital, lending, real estate and investment.")
      :"Discover companies on Pegasus Capital Network — lenders, private capital, real estate, construction, energy, franchise, M&A and international business. Public, claimable business pages.";
  }else if(kind==="people"){
    desc=subObj?"Find "+subObj.label.toLowerCase()+" on Pegasus Capital Network — professionals across private capital, lending, real estate and investment."
      :secObj?"Find "+secObj.label.toLowerCase()+" on Pegasus Capital Network — professionals across private capital, lending, real estate and investment."
      :"Discover professionals on Pegasus Capital Network — loan officers, brokers, advisors, agents, developers and investors across private capital and real estate.";
  }else{
    desc="Discover "+singular+" on Pegasus Capital Network. Public profiles connect people, businesses and events across private capital, lending, real estate and investment.";
  }

  const pages=total==null?null:Math.max(1,Math.ceil(total/PAGE_SIZE));
  const hasPrev=page>1,hasNext=pages? page<pages : rows.length===PAGE_SIZE;
  const itemList={"@context":"https://schema.org","@type":"ItemList","name":title,"itemListElement":rows.map((x,i)=>({
    "@type":"ListItem",position:(page-1)*PAGE_SIZE+i+1,
    url:ORIGIN+(kind==="people"?"/u/"+encodeURIComponent(x.profile_slug||""):kind==="events"?"/event/"+encodeURIComponent(x.slug||""):"/business/"+encodeURIComponent(x.slug||""))
  }))};

  // Breadcrumbs (businesses only): Businesses › Section › Category › State.
  let breadcrumbLd="";
  if(kind==="businesses"){
    const crumbs=[{name:"Businesses",item:ORIGIN+"/businesses"}];
    if(secObj) crumbs.push({name:secObj.label,item:ORIGIN+dirPath(kind,secObj.slug)});
    if(secObj&&subObj) crumbs.push({name:subObj.label,item:ORIGIN+dirPath(kind,secObj.slug,subObj.slug)});
    if(activeState) crumbs.push({name:stateName,item:ORIGIN+dirPath(kind,activeSection,activeSub,activeState)});
    if(crumbs.length>1){
      const bl={"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":crumbs.map((c,i)=>({"@type":"ListItem",position:i+1,name:c.name,item:c.item}))};
      breadcrumbLd='<script type="application/ld+json">'+JSON.stringify(bl).replace(/</g,"\\u003c")+'</script>';
    }
  }

  const bento=(kind==="businesses"&&secObj&&!subObj&&!activeState&&page===1)?bentoHTML({secObj,rows,stateFacets,activeSection,ticker:ctx.ticker}):"";
  const subnav=(sectioned?sectionNav(kind,sections,activeSection,activeSub,activeState):"")+(kind==="businesses"?stateNav(kind,stateFacets,activeSection,activeSub,activeState):"");
  const emptyMsg=activeState
    ? 'No '+scopeLabel.toLowerCase()+' are listed in '+stateName+' yet.'
    : sectioned&&(secObj||subObj)
    ? (kind==="people"?'No members are listed in this category yet. Be the first — create your free profile.':'No companies are listed in this category yet.')
    : 'No public '+label.toLowerCase()+' are listed yet.';

  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+esc(title)+'</title><meta name="description" content="'+esc(desc)+'"><meta name="robots" content="index,follow,max-image-preview:large">'+
    '<link rel="canonical" href="'+esc(canonical)+'">'+
    (hasPrev?'<link rel="prev" href="'+esc(ORIGIN+path+(page===2?"":"?page="+(page-1)))+'">':'')+
    (hasNext?'<link rel="next" href="'+esc(ORIGIN+path+"?page="+(page+1))+'">':'')+
    '<link rel="stylesheet" href="/css/pegasus.css?v=20261216a"><link rel="icon" href="/assets/brand/favicon.ico">'+
    '<script type="application/ld+json">'+JSON.stringify(itemList).replace(/</g,"\\u003c")+'</script>'+breadcrumbLd+
    '<style>.dir-wrap{max-width:1140px;margin:auto;padding:24px 32px 72px}.dir-head{text-align:center;max-width:none;margin:0 auto 24px;padding:34px 28px 28px;border-radius:18px;background:radial-gradient(640px 280px at 90% -10%,rgba(230,195,96,0.20),transparent 62%),linear-gradient(135deg,#08172b 0%,#0f294a 54%,#173d6c 100%);border:1px solid rgba(230,195,96,0.26);box-shadow:0 12px 30px rgba(8,23,43,.16);color:#fff}.dir-head .eyebrow{color:#f2d98c}.dir-head .eyebrow::before{background:rgba(242,217,140,0.45)}.dir-head h1{font-family:var(--serif);font-size:clamp(30px,4.4vw,48px);font-weight:800;margin:8px 0 12px;color:#fff;letter-spacing:-.025em}.dir-head p{color:#dbeafe;line-height:1.65;max-width:740px;margin-left:auto;margin-right:auto}.dir-head p a{color:#f2d98c!important}.dir-tabs{display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin:22px 0 0}.dir-tabs a{padding:8px 14px;border:1px solid rgba(255,255,255,.22);border-radius:999px;text-decoration:none;color:#dbeafe;background:rgba(255,255,255,.07);font-size:12px;font-weight:600}.dir-tabs a.on{background:#e6c360;color:#08172b;border-color:#f2d98c}'+
    '.biz-sections{display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin:20px auto 0;max-width:980px}.biz-sections a{padding:8px 14px;border:1px solid rgba(255,255,255,.20);background:rgba(255,255,255,.08);border-radius:10px;text-decoration:none;color:#e0f2fe;font-size:12.5px;font-weight:600;transition:all .15s}.biz-sections a:hover{background:rgba(255,255,255,.16);color:#fff}.biz-sections a span{color:#93c5fd;font-weight:500}.biz-sections a.on{background:linear-gradient(135deg,#e6c360 0%,#c79835 100%);color:#08172b;border-color:#f2d98c;font-weight:800}.biz-sections a.on span{color:#08172b;opacity:.78}'+
    '.biz-cats{display:flex;justify-content:center;gap:7px;flex-wrap:wrap;margin:12px auto 0;max-width:980px}.biz-cats a{padding:6px 12px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);border-radius:999px;text-decoration:none;color:#dbeafe;font-size:11.5px;font-weight:600}.biz-cats a span{color:#93c5fd}.biz-cats a.on{background:#fff;color:#08172b;border-color:#fff}.biz-cats a.on span{color:#475569}'+
    '.biz-states{display:flex;justify-content:center;align-items:center;gap:7px;flex-wrap:wrap;margin:14px auto 0;max-width:980px}.biz-states-label{font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:#f2d98c;font-weight:700;margin-right:4px}.biz-states a{padding:6px 12px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);border-radius:999px;text-decoration:none;color:#dbeafe;font-size:11.5px;font-weight:600}.biz-states a span{color:#93c5fd}.biz-states a.on{background:#fff;color:#08172b;border-color:#fff}.biz-states a.on span{color:#475569}'+
    '.dir-actions{display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin:18px 0 0}.dir-actions a{padding:11px 18px;border-radius:10px;font-weight:700;font-size:14px;text-decoration:none;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.10);color:#fff}.dir-actions a:hover{background:rgba(255,255,255,.18)}.dir-actions a.pri{background:linear-gradient(135deg,#e6c360 0%,#c79835 100%);border-color:#f2d98c;color:#08172b;font-weight:800}.bento{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:14px;margin:26px 0 8px}.bt{border:1px solid var(--border);border-radius:18px;padding:20px 22px;background:var(--bg1);display:flex;flex-direction:column;gap:9px;text-decoration:none;color:var(--text2);min-width:0;box-shadow:var(--sh-card)}a.bt:hover{border-color:var(--blue)}.bt-k{font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--text3)}.bt-cats{grid-column:span 7;grid-row:span 2;box-shadow:var(--sh-card)}.bt-head{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:2px}.bt-total{font-size:28px;font-weight:800;color:var(--blue);letter-spacing:-.02em}.bt-total small,.bt-big small{font-size:13px;font-weight:500;color:var(--text3);letter-spacing:0}.bt-row{display:flex;align-items:center;gap:12px;padding:9px 0;border-top:1px solid var(--border);text-decoration:none}.bt-name{flex:1;font-size:14px;font-weight:600;color:var(--text)}.bt-bar{width:140px;height:6px;border-radius:3px;background:var(--bg3)}.bt-bar i{display:block;height:6px;border-radius:3px;background:var(--blue)}.bt-n{width:34px;text-align:right;font-size:13px;color:var(--text2)}.bt-dark{grid-column:span 5;background:linear-gradient(135deg,#08172b 0%,#122f56 100%);border-color:#122f56;color:#dbeafe}.bt-dark .bt-k{color:#f2d98c}.bt-big{font-size:42px;font-weight:800;color:#fff;letter-spacing:-.03em;line-height:1}.bt-dark .bt-big small{color:#dbeafe}.bt-dark p{margin:0;font-size:13.5px;line-height:1.5}.bt-src{font-size:11px;color:#93c5fd}.bt-soft{grid-column:span 5;background:#fff}.bt strong{font-size:16px;line-height:1.35;color:var(--text)}.bt-soft span:not(.bt-k){font-size:13.5px}.bt em{font-style:normal;margin-top:auto;font-size:13.5px;font-weight:700;color:var(--blue)}.bt-names{grid-column:span 8}.bt-states{grid-column:span 4}.nostates .bt-names{grid-column:span 12}.bt-chips{display:flex;flex-wrap:wrap;gap:7px}.bt-chips span,.bt-chips a{font-size:12.5px;font-weight:600;color:var(--text2);border:1px solid var(--border);border-radius:999px;padding:5px 11px;text-decoration:none}.bt-chips span{background:var(--bg2)}.bt-mut{font-size:12.5px;color:var(--text3)}.bt-link{grid-column:span 6}.dir-all{font-size:20px;font-weight:800;margin:28px 0 0;color:var(--text);letter-spacing:-.02em}@media(max-width:860px){.bento>.bt{grid-column:span 12!important;grid-row:auto!important}.bt-bar{width:80px}}.dir-badge{display:inline-block;margin-top:6px;font-size:10.5px;font-weight:700;font-family:var(--mono);letter-spacing:.04em;color:#0c2340;background:#e6effa;border:1px solid #c5d6ec;border-radius:999px;padding:3px 9px}'+
    '.dir-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:24px}.dir-card{background:#fff;border:1px solid #cfdceb;border-top:3px solid #0c2340;border-radius:16px;box-shadow:var(--sh-card);transition:transform .16s,box-shadow .16s}.dir-card:hover{transform:translateY(-2px);box-shadow:var(--sh-raise)}.dir-link{display:flex;gap:16px;padding:20px;text-decoration:none}.dir-avatar{width:68px;height:68px;border-radius:50%;object-fit:cover;flex:none}.dir-initial{display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#173d6c,#08172b);color:#fff;font-family:var(--serif);font-weight:800;font-size:26px}.dir-card h2{font-size:16.5px;font-weight:700;margin:2px 0 5px;color:var(--text)}.dir-meta{font-size:12px;color:var(--text3);margin:0}.dir-desc{font-size:13px;line-height:1.5;color:var(--text2);margin:8px 0 0}.dir-open{display:inline-block;margin-top:10px;font-size:12px;font-weight:700;color:#1d4ed8}.dir-pager{display:flex;justify-content:center;gap:10px;margin-top:30px}.dir-pager a{padding:9px 14px;border:1px solid var(--border);background:#fff;border-radius:9px;text-decoration:none;color:var(--text);font-weight:600}.dir-empty{text-align:center;padding:50px;color:var(--text3)}'+SEARCH_CSS+'@media(max-width:760px){.dir-wrap{padding:20px 16px 54px}.dir-head{padding:24px 18px}.dir-grid{grid-template-columns:1fr}}</style><script src="/js/site-nav.js?v=20261216a" defer></script><script src="/js/i18n.js?v=20261021e"></script><script src="/js/ticker.js?v=20261021b" defer></script></head><body>'+
    '<div id="pegSiteNav"></div>'+
    // Page is CDN-cached for everyone, so swap the guest CTA client-side for signed-in members.
    '<script>(function(){try{var raw=localStorage.getItem("pegasus.auth");if(!raw)return;var pj=JSON.parse(raw);if(!(pj&&(pj.access_token||(pj.currentSession&&pj.currentSession.access_token))))return;var c=document.getElementById("dirNavCta");if(!c)return;var s="";try{s=localStorage.getItem("peg_slug")||"";}catch(_){}c.innerHTML=\'<a class="btn btn-ghost" href="/members.html">Members Network</a><a class="btn btn-ghost" href="\'+(s?"/u/"+encodeURIComponent(s):"/profile-edit.html")+\'">My Profile</a><a class="btn btn-pri" href="/dashboard.html">My Workspace →</a>\';}catch(_){}})();</script>'+
    '<main class="dir-wrap"><header class="dir-head"><div class="eyebrow" style="justify-content:center">Public Network</div><h1>'+esc(h1)+'</h1><p>'+esc(desc)+'</p>'+
    // Capital & Lenders section → HMDA 2025 lender rankings (/rankings) + Lender Matcher (/find-a-lender).
    (kind==="businesses"&&activeSection==="capital"?'<p style="margin:8px 0 0;font-size:13px"><a href="/rankings" style="color:var(--blue);text-decoration:none;font-weight:600">2025 lender rankings →</a> · <a href="/find-a-lender" style="color:var(--blue);text-decoration:none;font-weight:600">Find a lender for your deal →</a></p>':'')+
    (bento&&SECTION_META[activeSection]?'<div class="dir-actions"><a class="pri" href="'+esc(SECTION_META[activeSection].primary[1])+'">'+esc(SECTION_META[activeSection].primary[0])+'</a><a href="'+esc(SECTION_META[activeSection].secondary[1])+'">'+esc(SECTION_META[activeSection].secondary[0])+'</a></div>':'')+
    (!bento&&kind==="businesses"&&SECTION_LINKS[activeSection]?'<p style="margin:8px 0 0;font-size:13px">'+SECTION_LINKS[activeSection].map(l=>'<a href="'+l[1]+'" style="color:var(--blue);text-decoration:none;font-weight:600">'+esc(l[0])+' →</a>').join(' · ')+'</p>':'')+
    (kind==="businesses"?searchBox(""):"")+subnav+'</header>'+bento+(bento?'<h2 class="dir-all">All '+esc(secObj.label.toLowerCase())+' companies</h2>':'')+
    (featured.length?'<section class="dir-feat" aria-label="Featured companies"><div class="dir-feat-h">Featured</div><div class="dir-grid">'+featured.map(x=>card(Object.assign({},x,{placement:x.kind}),kind)).join("")+'</div></section>':'')+
    (rows.length?'<section class="dir-grid">'+rows.map(x=>card(x,kind)).join("")+'</section>':'<div class="dir-empty">'+esc(emptyMsg)+'</div>')+
    '<nav class="dir-pager" aria-label="Pagination">'+(hasPrev?'<a href="'+esc(path+(page===2?"":"?page="+(page-1)))+'">← Previous</a>':'')+(hasNext?'<a href="'+esc(path+"?page="+(page+1))+'">Next →</a>':'')+'</nav></main>'+
    '<footer style="text-align:center;padding:28px;color:var(--text3);border-top:1px solid var(--border)"><a href="/" style="color:inherit">Pegasus Capital Network</a> · Public professional discovery network · <a href="/feed" style="color:inherit">Network feed</a> · <a href="https://www.youtube.com/@PegasusCapitalNetwork" target="_blank" rel="noopener" style="color:inherit">YouTube</a></footer></body></html>';
}
function renderSearch(ctx){
  const {rows,search}=ctx;
  const q=search||"";
  const title=(q?'Search: "'+q+'"':"Search companies")+" — Pegasus Capital Network";
  const head=q?(rows.length?rows.length+(rows.length===50?"+":"")+' compan'+(rows.length===1?'y matches':'ies match')+' "'+q+'"':'No companies match "'+q+'"'):"Search companies";
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+esc(title)+'</title><meta name="robots" content="noindex,follow"><link rel="canonical" href="'+ORIGIN+'/businesses">'+
    '<link rel="stylesheet" href="/css/pegasus.css?v=20261216a"><link rel="icon" href="/assets/brand/favicon.ico">'+
    '<style>.dir-wrap{max-width:1120px;margin:auto;padding:48px 40px 72px}.dir-head{text-align:center;max-width:760px;margin:0 auto 20px}.dir-head h1{font-family:var(--serif);font-size:clamp(28px,4.2vw,44px);font-weight:400;margin:8px 0 12px}'+
    '.dir-badge{display:inline-block;margin-top:6px;font-size:10.5px;font-family:var(--mono);letter-spacing:.04em;color:var(--blue);background:var(--blue-dim);border-radius:999px;padding:3px 9px}'+
    '.dir-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:26px}.dir-card{background:var(--bg1);border:1px solid var(--border);border-radius:16px;box-shadow:var(--sh-card)}.dir-link{display:flex;gap:16px;padding:20px;text-decoration:none}.dir-avatar{width:68px;height:68px;border-radius:50%;flex:none}.dir-initial{display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#17315A,#0E1E36);color:#fff;font-family:var(--serif);font-size:28px}.dir-card h2{font-size:16px;margin:2px 0 5px;color:var(--text)}.dir-meta{font-size:12px;color:var(--text3);margin:0}.dir-desc{font-size:12.5px;line-height:1.5;color:var(--text2);margin:8px 0 0}.dir-open{display:inline-block;margin-top:10px;font-size:11.5px;color:var(--blue)}.dir-empty{text-align:center;padding:50px;color:var(--text3)}'+
    SEARCH_CSS+'@media(max-width:760px){.dir-wrap{padding:32px 16px 54px}.dir-grid{grid-template-columns:1fr}}</style><script src="/js/site-nav.js?v=20261216a" defer></script><script src="/js/i18n.js?v=20261021e"></script><script src="/js/ticker.js?v=20261021b" defer></script></head><body>'+
    '<div id="pegSiteNav"></div>'+
    '<main class="dir-wrap"><header class="dir-head"><div class="eyebrow" style="justify-content:center"><a href="/businesses" style="color:inherit;text-decoration:none">← All businesses</a></div><h1>'+esc(head)+'</h1>'+searchBox(q)+'</header>'+
    (rows.length?'<section class="dir-grid">'+rows.map(x=>card(x,"businesses")).join("")+'</section>':(q?'<div class="dir-empty">Try fewer letters, or browse <a href="/businesses">all businesses</a>.</div>':''))+
    '</main><footer style="text-align:center;padding:28px;color:var(--text3);border-top:1px solid var(--border)"><a href="/" style="color:inherit">Pegasus Capital Network</a> · Public professional discovery network</footer></body></html>';
}
function errPage(status,title){
  return new Response('<!doctype html><html><head><meta name="robots" content="noindex,nofollow"><title>'+esc(title)+'</title></head><body><h1>'+esc(title)+'</h1><a href="/">Pegasus Capital Network</a></body></html>',{status,headers:{"Content-Type":"text/html; charset=utf-8","X-Robots-Tag":"noindex,nofollow","Cache-Control":"no-store",...(status===503?{"Retry-After":"120"}:{})}});
}

export default async (request)=>{
  const u=new URL(request.url);
  // Netlify rewrites (/businesses/:section → ?kind=…&section=…) hand the
  // function the ORIGINAL request URL, so the rewrite's query params are not
  // in u.searchParams. Derive kind/section/sub from the pretty path first and
  // only fall back to query params (direct /.netlify/functions/… calls).
  // Business state pages add a trailing "/in/:state" segment pair:
  //   /businesses/in/ca · /businesses/:section/in/ca · /businesses/:section/:category/in/ca
  // ("in" is never a section/category; the negative lookaheads keep it out).
  const publicPath=u.pathname.match(/^\/(people|businesses|events)(?:\/(?!in(?:\/|$))([^\/]+))?(?:\/(?!in(?:\/|$))([^\/]+))?(?:\/in(?:\/([^\/]+))?)?\/?$/);
  const requested=publicPath ? publicPath[1] : u.searchParams.get("kind");
  const kind=requested==="businesses"?"businesses":requested==="events"?"events":"people";
  if(publicPath && publicPath[2] && !u.searchParams.get("section")) u.searchParams.set("section",publicPath[2]);
  if(publicPath && publicPath[3]){
    const subKey=kind==="people"?"role":"category";
    if(!u.searchParams.get(subKey)) u.searchParams.set(subKey,publicPath[3]);
  }
  if(publicPath && publicPath[4] && !u.searchParams.get("state")) u.searchParams.set("state",publicPath[4]);
  const page=pageNum(u.searchParams.get("page"));
  try{
    if(kind==="businesses"&&u.searchParams.get("section")==="search"){
      const q=String(u.searchParams.get("q")||"").replace(/\s+/g," ").trim().slice(0,80);
      const rows=q?await enrichBusinessCards(await searchBusinesses(q)):[];
      return new Response(render({kind,page:1,rows,total:rows.length,search:q}),{status:200,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=0, s-maxage=120, stale-while-revalidate=600","Netlify-Vary":"query=q","X-Robots-Tag":"noindex,follow"}});
    }
    if(kind==="businesses"){
      const [facets,stateFacets,placements,ticker]=await Promise.all([loadBusinessFacets(),loadStateFacets(),loadPlacements(),loadTicker()]);
      const sections=buildBusinessSections(facets);
      let activeSection=cleanSlug(u.searchParams.get("section"))||"all";
      let activeSub=cleanSlug(u.searchParams.get("category"))||null;
      // Unknown state → plain (non-state) page, never a 404.
      const activeState=cleanState(u.searchParams.get("state"))||null;
      if(activeSection!=="all" && !sections.some(s=>s.slug===activeSection)){activeSection="all";activeSub=null;}
      if(activeSub){const sec=sections.find(s=>s.slug===activeSection);if(!sec||!sec.subs.some(c=>c.slug===activeSub)) activeSub=null;}
      const listed=await loadBusinesses(activeSection,activeSub,activeState,page);
      const total=listed.total;
      const selectedPlacements=placementsFor(placements,activeSection,activeSub,activeState);
      const enriched=await enrichBusinessCards([...listed.rows,...selectedPlacements]);
      const rows=enriched.slice(0,listed.rows.length);
      if(page>1&&!rows.length) return errPage(404,"Directory page not found");
      const featured=enriched.slice(listed.rows.length);
      return new Response(render({kind,page,rows,total,sections,activeSection,activeSub,activeState,stateFacets,featured,ticker}),{status:200,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=0, s-maxage=300, stale-while-revalidate=600","Netlify-Vary":"query=page|section|category|state","X-Robots-Tag":"index,follow,max-image-preview:large"}});
    }
    if(kind==="people"){
      const all=await loadPeopleAll();
      const sections=buildPeopleSections(all);
      let activeSection=cleanSlug(u.searchParams.get("section"))||"all";
      let activeSub=cleanSlug(u.searchParams.get("role"))||null;
      if(activeSection!=="all" && !sections.some(s=>s.slug===activeSection)){activeSection="all";activeSub=null;}
      if(activeSub){const sec=sections.find(s=>s.slug===activeSection);if(!sec||!sec.subs.some(c=>c.slug===activeSub)) activeSub=null;}
      let rows=all;
      if(activeSection!=="all") rows=rows.filter(r=>sectionOf(r._role)===activeSection);
      if(activeSub) rows=rows.filter(r=>r._role===activeSub);
      const total=rows.length;
      const pageRows=rows.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE);
      if(page>1&&!pageRows.length) return errPage(404,"Directory page not found");
      return new Response(render({kind,page,rows:pageRows,total,sections,activeSection,activeSub}),{status:200,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=0, s-maxage=300, stale-while-revalidate=600","Netlify-Vary":"query=page|section|role","X-Robots-Tag":"index,follow,max-image-preview:large"}});
    }
    const {rows,total}=await fetchRows("public_presence_previews",{
      select:"presence_type,name,slug,tagline,short_description,category,industry,location,market,status",
      presence_type:"eq.event",status:"eq.active",order:"name.asc"
    },page);
    if(page>1&&!rows.length) return errPage(404,"Directory page not found");
    return new Response(render({kind:"events",page,rows,total}),{status:200,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=0, s-maxage=300, stale-while-revalidate=600","Netlify-Vary":"query=page","X-Robots-Tag":"index,follow,max-image-preview:large"}});
  }catch(err){
    console.error("[public-directory]",err);
    // Never 503 the directory — fall back to a flat, un-sectioned list.
    // (Unless Supabase timed out: the fallback would only wait out the limit.)
    try{
      if(err&&err.name==="TimeoutError") throw err;
      if(kind==="people"){
        const all=await loadPeopleAll();
        const pageRows=all.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE);
        return new Response(render({kind:"people",page,rows:pageRows,total:all.length}),{status:200,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=0, s-maxage=60","X-Robots-Tag":"index,follow,max-image-preview:large"}});
      }
      const type=kind==="events"?"event":"company";
      const {rows,total}=await fetchRows("public_presence_previews",{
        select:"presence_type,name,slug,tagline,short_description,category,industry,location,market,status",
        presence_type:"eq."+type,status:"eq.active",order:"name.asc"
      },page);
      return new Response(render({kind,page,rows,total}),{status:200,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=0, s-maxage=60","X-Robots-Tag":"index,follow,max-image-preview:large"}});
    }catch(err2){
      console.error("[public-directory:fallback]",err2);
      return errPage(503,"Directory temporarily unavailable");
    }
  }
};
