/* Pegasus site header - the same top bar on every public page (Dec 2026).
 *
 * Pages built on pegasus-core.js get this header from Pegasus.mountPublic().
 * Standalone pages (their own CSS, no pegasus-core) and server-rendered pages
 * load this file instead:  <div id="pegSiteNav"></div> + <script src="/js/site-nav.js" defer>.
 * It renders the identical markup (Feed + the mega-menu groups, search, Sign in /
 * Create Free Profile, mobile drawer) with its own scoped styles, so it looks the
 * same whatever the page's CSS is.
 *
 * KEEP IN SYNC: GROUPS below must match NAV_GROUPS in js/pegasus-core.js.
 */
(function(){
  if (window.PegasusSiteNav && window.PegasusSiteNav.mounted) return;

  var GROUPS=[
    ['Media',[
      ['Network Feed','/feed','Daily deals, AI startups & member updates'],
      ['Pegasus News','/news','YouTube briefings on capital, CRE & AI'],
      ['Events & Expos','/events','Upcoming U.S. conferences & live expos'],
      ['Media & Partner Kit','/media-kit','Conferences, media & partnerships'],
      ['Featured Spotlight (Free)','/featured','Complimentary visibility for founding partners']
    ]],
    ['Capital',[
      ['Lender Directory','/lenders','Ranked by real lending'],
      ['Find a Lender','/find-a-lender','Match by state & amount'],
      ['Lender Rankings','/rankings','HMDA 2025'],
      ['Top Lenders 2025 Awards','/awards/top-lenders-2025','HMDA 2025 honorees & badges'],
      ['Lending Programs','/lending-programs.html','What lenders publish'],
      ['Loan Calculators','/calculators','DSCR, Fix & Flip, Bridge, Construction'],
      ['Live Deals','/deals','Open deals looking for a lender'],
      ['Franchises & Businesses for Sale','/franchises-for-sale','Zero-commission deals & SBA financing'],
      ['Get Financing','/get-financing.html','Bridge, DSCR, construction'],
      ['Direct Lending Overview','/pegasus-direct-lending.html','Institutional credit & PLG desk'],
      ['Financing Requests','/deal-requests','Live borrower requests']
    ]],
    ['Directory',[
      ['All Businesses','/businesses','2,900+ companies across all industries'],
      ['Members','/members','People in the network'],
      ['Real Estate Agents','/realtors.html','Agents & brokers'],
      ['Construction Inspections','/inspections','Independent draw inspectors by ZIP'],
      ['Construction & Development','/businesses/construction','Developers, contractors, architects, engineers'],
      ['Energy & Power','/businesses/energy','Utilities, EPC, equipment, data centers'],
      ['Business Succession & M&A','/businesses/business','Brokers, acquirers, succession advisors'],
      ['Franchises & Businesses for Sale','/franchises-for-sale','Franchise resales, businesses & buyer mandates'],
      ['Franchise & Multi-Unit','/businesses/franchise','Brands, operators, franchise finance'],
      ['International Business','/businesses/international','Chambers, market entry, EB-5, cross-border'],
      ['Products','/products','Try, pilot, partner, invest'],
      ['Jobs & Talent','/jobs','Roles across every industry']
    ]],
    ['Infrastructure',[
      ['Deal Monitor','/infrastructure','Daily verified equipment, land & projects'],
      ['Equipment for Sale','/infrastructure?track=equipment_for_sale','New, refurbished & surplus lots'],
      ['Equipment Wanted','/infrastructure?track=equipment_wanted','Verified buyer specs & budgets'],
      ['Powered Land','/infrastructure?track=powered_land','MW capacity, utility, gas, fiber & water'],
      ['Projects & Opportunities','/infrastructure?track=projects_opportunities','Calls for sites, closures, dev & JV'],
      ['Submit Deal / Lot','/infrastructure-submit.html','Post an asset, requirement or tip']
    ]],
    ['AI',[
      ['AI Directory','/ai-directory.html','Who exists'],
      ['Seeking Capital','/seeking-capital','Raising now'],
      ['Capital Providers','/capital-providers','Who funds AI'],
      ['Needs Board','/ai-needs.html','Demand meets builders']
    ]],
    ['Private',[
      ['Private Network','/private-network.html','Family offices & investors'],
      ['Tokenization','/private-network.html#rwa','Real-world assets'],
      ['Family Offices','/private-network.html#register','Introduce your mandate']
    ]],
    ['Learn',[
      ['How It Works','/how-it-works.html','The system explained'],
      ['Capital Academy','/capital-academy.html','Finance fundamentals'],
      ['FAQ','/faq.html','Common questions'],
      ['About','/about.html','About Pegasus'],
      ['Contact','/contact.html','']
    ]]
  ];

  var CSS='.psn{display:contents;--psn-bg2:#F2F6FB;--psn-bg1:#fff;--psn-border:#CFDCEB;--psn-border2:#B8CBE0;--psn-border3:#96B0CE;--psn-blue:#0C2340;--psn-blue-lt:#1A4475;--psn-glow:rgba(12,35,64,0.18);--psn-text:#0B1726;--psn-text2:#344559;--psn-text3:#5A6B7E;--psn-font:\'Inter\',-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif}'+
  '.psn *,.psn *::before,.psn *::after{box-sizing:border-box}'+
  '.psn a{text-decoration:none}'+
  '.psn .pub-nav{position:sticky;top:0;z-index:200;background:rgba(255,255,255,0.94);backdrop-filter:blur(24px) saturate(160%);-webkit-backdrop-filter:blur(24px) saturate(160%);border-bottom:1px solid var(--psn-border);box-shadow:0 1px 4px rgba(11,31,58,0.04);display:flex;align-items:center;justify-content:space-between;padding:0 36px;height:56px;margin:0;font-family:var(--psn-font);line-height:1.4;text-align:left}'+
  '.psn .brand{font-family:var(--psn-font);font-weight:400;font-size:15.5px;letter-spacing:-0.02em;display:flex;align-items:center;gap:10px;color:var(--psn-text);margin:0;padding:0;text-transform:none}'+
  '.psn .brand-mark{height:28px;width:auto;object-fit:contain;display:block}'+
  '.psn .pub-links{display:flex;gap:2px;align-items:center;flex-wrap:nowrap}'+
  '.psn .pub-links>a{white-space:nowrap;color:var(--psn-text3);font-size:13px;padding:7px 14px;border-radius:6px;font-weight:400}'+
  '.psn .pub-links>a:hover,.psn .pub-links>a.on{color:var(--psn-text);background:var(--psn-bg2)}'+
  '.psn .nav-cta{display:flex;gap:8px;align-items:center}'+
  '.psn .pub-search{display:flex;align-items:center;gap:7px;flex:1 1 auto;max-width:340px;height:34px;margin:0 10px 0 20px;padding:0 11px;background:var(--psn-bg2);border:1px solid var(--psn-border);border-radius:6px}'+
  '.psn .pub-search:focus-within{border-color:var(--psn-blue);background:var(--psn-bg1)}'+
  '.psn .pub-search svg{width:15px;height:15px;color:var(--psn-text3);flex:0 0 auto}'+
  '.psn .pub-search input{border:0;background:transparent;outline:0;width:100%;font-family:var(--psn-font);font-size:13px;color:var(--psn-text);padding:0;margin:0;height:auto;box-shadow:none}'+
  '.psn .pub-search input::-webkit-search-cancel-button{-webkit-appearance:none}'+
  '.psn .btn{padding:9px 20px;border-radius:6px;font-size:12px;font-weight:600;font-family:var(--psn-font);cursor:pointer;border:none;display:inline-flex;align-items:center;gap:7px;white-space:nowrap;line-height:1.2;transition:all .2s}'+
  '.psn .btn-pri{background:var(--psn-blue);color:#fff;box-shadow:0 4px 16px var(--psn-glow)}.psn .btn-pri:hover{background:var(--psn-blue-lt)}'+
  '.psn .btn-ghost{background:transparent;color:var(--psn-text2);border:1px solid var(--psn-border2)}.psn .btn-ghost:hover{color:var(--psn-text);border-color:var(--psn-border3);background:var(--psn-bg2)}'+
  '.psn .nav-group{position:relative}'+
  '.psn .nav-group>span{white-space:nowrap;color:var(--psn-text3);font-size:13px;padding:6px 13px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:5px}'+
  '.psn .nav-group:hover>span,.psn .nav-group:focus-within>span{color:var(--psn-text);background:var(--psn-bg2)}'+
  '.psn .nav-drop{position:absolute;top:calc(100% + 6px);left:0;background:var(--psn-bg1);border:1px solid var(--psn-border2);border-radius:14px;box-shadow:0 2px 8px rgba(20,24,28,0.07),0 16px 40px rgba(20,24,28,0.09);padding:8px;min-width:230px;opacity:0;visibility:hidden;transform:translateY(-6px);transition:all .18s;z-index:300}'+
  '.psn .nav-group:hover .nav-drop,.psn .nav-group.open .nav-drop,.psn .nav-group:focus-within .nav-drop{opacity:1;visibility:visible;transform:translateY(0)}'+
  '.psn .nav-drop a{display:flex;flex-direction:column;padding:9px 12px;border-radius:6px;color:var(--psn-text2)}'+
  '.psn .nav-drop a:hover{background:var(--psn-bg2);color:var(--psn-text)}'+
  '.psn .nav-drop a small{font-size:10px;color:var(--psn-text3);font-weight:400;margin-top:1px}'+
  '.psn .nav-drop a span{font-size:12px;font-weight:500}'+
  '.psn .mob-menu-btn{display:none;flex-direction:column;gap:5px;padding:10px;cursor:pointer;background:none;border:none}'+
  '.psn .mob-menu-btn span{display:block;width:22px;height:2px;background:var(--psn-text);border-radius:2px}'+
  '.psn .mob-overlay{display:none;position:fixed;inset:0;background:rgba(10,20,32,0.5);z-index:200;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}'+
  '.psn .mob-overlay.open{display:block}'+
  '.psn .mob-drawer{position:fixed;top:0;left:0;bottom:0;width:min(300px,88vw);background:linear-gradient(180deg,#FFFFFF,#F2F6FB);box-shadow:8px 0 40px rgba(10,20,32,0.22);z-index:201;display:flex;flex-direction:column;transform:translateX(-100%);transition:transform .3s ease;font-family:var(--psn-font)}'+
  '.psn .mob-drawer.open{transform:translateX(0)}'+
  '.psn .mob-drawer-head{display:flex;align-items:center;justify-content:space-between;padding:18px 20px;border-bottom:1px solid var(--psn-border)}'+
  '.psn .mob-drawer-close{background:none;border:none;font-size:18px;cursor:pointer;color:var(--psn-text2);padding:4px 8px}'+
  '.psn .mob-drawer-nav{flex:1;overflow-y:auto;padding:16px 0}'+
  '.psn .mob-drawer-nav a{display:block;padding:13px 22px;font-size:14px;color:var(--psn-text);border-bottom:1px solid var(--psn-border)}'+
  '.psn .mob-drawer-nav a:hover{background:var(--psn-bg2)}'+
  '.psn .mob-sec{padding:9px 22px 5px;font-size:9px;text-transform:uppercase;letter-spacing:0.13em;color:var(--psn-text3);margin-top:6px}'+
  '.psn .mob-search{padding:14px 20px 4px;margin:0}'+
  '.psn .mob-search input{width:100%;height:40px;border:1px solid var(--psn-border);border-radius:6px;background:var(--psn-bg2);padding:0 13px;font-family:var(--psn-font);font-size:14px;color:var(--psn-text);outline:0}'+
  '.psn .mob-drawer-foot{padding:16px 20px;border-top:1px solid var(--psn-border);display:flex;gap:10px}'+
  '.psn .mob-drawer-foot .btn{flex:1;justify-content:center}'+
  '@media(max-width:920px){.psn .pub-search,.psn .nav-group{display:none}}'+
  '@media(max-width:860px){.psn .mob-menu-btn{display:flex}.psn .pub-nav .nav-cta{display:none}.psn .pub-nav{padding:0 16px}.psn .pub-links>a{padding:7px 10px}}';

  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function group(g){
    return '<div class="nav-group"><span tabindex="0" role="button" aria-haspopup="true">'+esc(g[0])+' \u25be</span><div class="nav-drop">'+
      g[1].map(function(i){return '<a href="'+esc(i[1])+'"><span>'+esc(i[0])+'</span>'+(i[2]?'<small>'+esc(i[2])+'</small>':'')+'</a>';}).join('')+'</div></div>';
  }
  function signedIn(){
    try{var raw=localStorage.getItem('pegasus.auth');if(!raw)return false;var pj=JSON.parse(raw);return !!(pj&&(pj.access_token||(pj.currentSession&&pj.currentSession.access_token)));}catch(_){return false;}
  }
  function html(){
    var feedOn=/^\/(?:(?:ar|zh|ru|es|fr)\/)?feed/.test(location.pathname)?' class="on"':'';
    var authed=signedIn(), slug='';
    try{slug=localStorage.getItem('peg_slug')||'';}catch(_){}
    var cta=authed
      ?'<a class="btn btn-ghost" href="'+(slug?'/u/'+encodeURIComponent(slug):'/profile-edit.html')+'">My Profile</a><a class="btn btn-pri" href="/dashboard.html">My Workspace \u2192</a>'
      :'<a class="btn btn-ghost" href="/signin.html">Sign In</a><a class="btn btn-pri" href="/signup.html">Create Free Profile</a>';
    var foot=authed
      ?'<a class="btn btn-ghost" href="'+(slug?'/u/'+encodeURIComponent(slug):'/profile-edit.html')+'">My Profile</a><a class="btn btn-pri" href="/dashboard.html">Workspace</a>'
      :'<a class="btn btn-ghost" href="/signin.html">Sign In</a><a class="btn btn-pri" href="/signup.html">Create Profile</a>';
    return '<nav class="pub-nav" aria-label="Main">'+
      '<a class="brand" href="/"><img class="brand-mark" src="/assets/brand/pegasus-mark.png" alt="Pegasus"><span>Pegasus</span></a>'+
      '<form class="pub-search" role="search" action="/search" method="get"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg><input type="search" name="q" placeholder="Search companies, lenders, people\u2026" autocomplete="off" aria-label="Search Pegasus"></form>'+
      '<div class="pub-links">'+GROUPS.map(group).join('')+'</div>'+
      '<div class="nav-cta">'+cta+'</div>'+
      '<button class="mob-menu-btn" type="button" aria-label="Menu" data-psn-open><span></span><span></span><span></span></button>'+
      '</nav>'+
      '<div class="mob-overlay" data-psn-close></div>'+
      '<div class="mob-drawer" role="dialog" aria-label="Menu">'+
        '<div class="mob-drawer-head"><img src="/assets/brand/pegasus-wordmark.png" alt="Pegasus" style="height:24px"><button class="mob-drawer-close" type="button" aria-label="Close menu" data-psn-close>\u2715</button></div>'+
        '<div class="mob-drawer-nav"><form class="mob-search" role="search" action="/search" method="get"><input type="search" name="q" placeholder="Search companies, lenders, people\u2026" autocomplete="off" aria-label="Search Pegasus"></form>'+
        GROUPS.map(function(g){return '<div class="mob-sec">'+esc(g[0])+'</div>'+g[1].map(function(i){return '<a href="'+esc(i[1])+'">'+esc(i[0])+'</a>';}).join('');}).join('')+'</div>'+
        '<div class="mob-drawer-foot">'+foot+'</div>'+
      '</div>';
  }
  function mount(){
    if (window.PegasusSiteNav.mounted) return;
    if (!document.getElementById('psnCss')){var st=document.createElement('style');st.id='psnCss';st.textContent=CSS;document.head.appendChild(st);}
    /* The corner Pegasus mark, same as on pegasus-core pages (js/pegasus-watermark.js). */
    if (!document.getElementById('pegWmJs') && !document.querySelector('.peg-wm-global')){var wj=document.createElement('script');wj.id='pegWmJs';wj.src='/js/pegasus-watermark.js';wj.defer=true;document.head.appendChild(wj);}
    var host=document.getElementById('pegSiteNav');
    if(!host){host=document.createElement('div');host.id='pegSiteNav';document.body.insertBefore(host,document.body.firstChild);}
    host.className='psn';host.innerHTML=html();
    window.PegasusSiteNav.mounted=true;
    var drawer=host.querySelector('.mob-drawer'),overlay=host.querySelector('.mob-overlay');
    function set(o){drawer.classList.toggle('open',o);overlay.classList.toggle('open',o);document.body.style.overflow=o?'hidden':'';}
    host.addEventListener('click',function(e){
      if(e.target.closest('[data-psn-open]')) set(true);
      else if(e.target.closest('[data-psn-close]')) set(false);
    });
    document.addEventListener('keydown',function(e){if(e.key==='Escape')set(false);});
  }
  window.PegasusSiteNav={groups:GROUPS,mount:mount,mounted:false};
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',mount); else mount();
})();
