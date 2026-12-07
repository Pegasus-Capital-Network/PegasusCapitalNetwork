/* ============================================================================
   PEGASUS — Admin Console Runtime (extracted from admin.html)
   Protected by PegStore.isAdmin() gate + server-side RLS/JWT checks.
   ============================================================================ */
Pegasus.boot(()=>{

// ── ADMIN GATE ─────────────────────────────────────────────────────────────
// Two-layer protection: (1) ALLOW_DEMO_FALLBACK=false already blocks
// unauthenticated users at the auth layer. (2) This check ensures even a
// signed-in non-admin cannot access the console — redirect them cleanly.
var _st = window.PegStore && window.PegStore.get ? window.PegStore.get() : {};
var _isLive  = _st.mode === 'live';
var _isAdmin = window.PegStore && typeof window.PegStore.isAdmin === 'function'
               ? window.PegStore.isAdmin()
               : (_st.profile && _st.profile.role === 'admin');
if(!_isLive)  { location.replace('/'); return; }          // not authenticated
if(!_isAdmin) { location.replace('/dashboard.html'); return; } // authenticated but not admin
// ── END ADMIN GATE ─────────────────────────────────────────────────────────

const v=Pegasus.mountApp({active:'Admin',title:'Admin Console',sub:'Platform operations'});
// KPI row
(async function loadAdminStats(){
    try{
      var c=await window.PegSB.ready;
      var dash=[['👥','—','Members','Live from Supabase','var(--blue)'],['▤','—','Public Pages','Directory','var(--green)'],['◎','—','Feed Posts','Network feed','var(--teal)'],['⚑','—','Pending Review','Claims + trust reviews','var(--amber)']];
      if(c){
        /* Each count is isolated so one failing table never blanks the row. */
        var cnt=async function(q){ try{ var r=await q; return (r&&typeof r.count==='number')?r.count:0; }catch(_){ return 0; } };
        var [mc,pc,fc,cl,tr]=await Promise.all([
          cnt(c.from('profiles').select('*',{count:'exact',head:true})),
          cnt(c.from('presences').select('id',{count:'exact',head:true}).eq('visibility','public_preview').eq('status','active')),
          cnt(c.from('member_signals').select('id',{count:'exact',head:true})),
          cnt(c.from('entity_claims').select('id',{count:'exact',head:true}).eq('status','pending')),
          cnt(c.from('trust_reviews').select('id',{count:'exact',head:true}).eq('status','pending'))
        ]);
        dash[0][1]=String(mc||0);
        dash[1][1]=String(pc||0);
        dash[2][1]=String(fc||0);
        dash[3][1]=String((cl||0)+(tr||0));
      }
      v.insertAdjacentHTML('beforeend','<div class="grid g4" style="margin-bottom:16px">'+dash.map(function(k){return '<div class="stat" style="--accent:'+k[4]+'"><div class="stat-ic">'+k[0]+'</div><div class="stat-v">'+k[1]+'</div><div class="stat-l">'+k[2]+'</div><div class="stat-m" style="color:'+k[4]+'">'+k[3]+'</div></div>';}).join('')+'</div>');
    }catch(e){
      v.insertAdjacentHTML('beforeend','<div class="panel" style="padding:18px;color:var(--text2);font-size:12px;margin-bottom:16px">Platform metrics load from Supabase. Verify database connection and RLS policies.</div>');
    }
  })();
// section tabs
v.insertAdjacentHTML('beforeend',
  '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">Other admin tools: '+
  '<a href="/admin-requests.html" style="color:var(--blue)">Requests</a> · <a href="/admin-trust-reviews.html" style="color:var(--blue)">Trust Reviews</a> · '+
  '<a href="/showcase-admin.html" style="color:var(--blue)">Showcase Moderation</a> · <a href="/admin/intelligence" style="color:var(--blue)">Capital Intelligence</a> · '+
  '<a href="/admin/partner-network" style="color:var(--blue)">Partner Network</a></div>'+
  '<div style="display:flex;gap:4px;margin-bottom:16px;flex-wrap:wrap" id="atabs"></div><div id="apanel"></div>');
const sections=['Dashboard','Users','Pegasus AI','Intelligence','Investors','AI Companies','Intro Requests','Funding','Investment Matches','Private Network','Capital Pipeline','Capital Metrics','Direct Lending','PN Capital Leads','Feed','Invites','Claims','Deal Requests','Duplicates','Directory','Infrastructure','Homepage Event','Subscriptions','Access System','Deal Rooms','Lender Profiles','Growth Partner Submissions','Match Activity','Analytics','Member Log','Manual Review','Platform Health','Schema & Repair'];
document.getElementById('atabs').innerHTML=sections.map((s,i)=>'<div class="toggle-opt '+(i===0?'on':'')+'" style="font-size:11px" onclick="aShow(\''+s+'\')">'+s+'</div>').join('');
function tbl(cols,rows){return '<div class="card"><table class="tbl"><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';}
const chip=(t,c)=>'<span class="badge '+c+'">'+t+'</span>';

/* ── Real-data loaders for admin tabs ────────────────────────────────────────
   These replace the previous hardcoded demo rows. Each loader queries
   Supabase, shows a loading state, then either a clean empty state or
   the real rows. Nothing is fabricated.
   Note: lender_appetite_profiles, financing_requests, and match_results
   all have OWNER-ONLY RLS in production. Admin-wide visibility requires
   admin SELECT policies in Supabase \u2014 not in scope for this frontend
   change. Until those policies are added, these tabs show only the admin's
   own rows (typically empty) and the empty state explains why. */
function adminEmpty(icon, title, body){
  return '<div style="text-align:center;padding:48px 24px;color:var(--text2);font-size:13px;background:var(--bg2);border:1px solid var(--border);border-radius:12px">'+
    '<div style="font-size:28px;margin-bottom:12px">'+icon+'</div>'+
    '<div style="font-weight:600;color:var(--text);font-size:14px;margin-bottom:8px">'+title+'</div>'+
    '<div style="max-width:520px;margin:0 auto;line-height:1.55;color:var(--text3);font-size:12px">'+body+'</div>'+
  '</div>';
}
/* ── Directory seeding (migration 082) — publish imported companies as public,
   claimable "unclaimed" business pages (Yelp-style). Admin-run, de-duplicated. ── */
async function loadDirectory(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading directory tools…</div>';
  try{
    var c=await window.PegSB.ready;
    var cnt=await c.rpc('count_publishable_company_stubs');
    var n=(cnt&&!cnt.error&&typeof cnt.data==='number')?cnt.data:0;
    var live=await c.from('presences').select('id',{count:'exact',head:true}).eq('visibility','public_preview').eq('status','active').neq('presence_type','personal');
    var liveN=(live&&typeof live.count==='number')?live.count:null;
    p.innerHTML=
      '<div class="card"><div class="card-body">'+
        '<div style="font-size:15px;font-weight:600;color:var(--text);margin-bottom:6px">Directory seeding</div>'+
        '<div style="font-size:12.5px;color:var(--text2);line-height:1.55;margin-bottom:14px">Publish imported companies (from Partner Network data) as public, claimable business pages. Only public business fields are shown (name, type, city, website) — never phone or email. Each page is marked <b>unclaimed</b> with a “Claim this page” call-to-action, and duplicates are skipped automatically.</div>'+
        '<div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:16px">'+
          '<div class="stat" style="--accent:var(--teal)"><div class="stat-v">'+n+'</div><div class="stat-l">Ready to publish</div></div>'+
          (liveN!=null?'<div class="stat" style="--accent:var(--blue)"><div class="stat-v">'+liveN+'</div><div class="stat-l">Live public pages</div></div>':'')+
        '</div>'+
        (n>0
          ? '<button class="btn btn-pri" id="dir-publish">Publish '+Math.min(n,100)+' unclaimed company page'+(n===1?'':'s')+'</button>'
          : '<div style="font-size:12.5px;color:var(--text3)">Nothing new to publish. Import more companies into Partner Network, then return here.</div>')+
        '<div id="dir-status" style="font-size:12px;color:var(--text3);margin-top:12px"></div>'+
      '</div></div>'+
      '<div class="card" style="margin-top:14px"><div class="card-head"><div class="card-title">Realtor claims · pending review</div></div><div class="card-body" id="ag-claims" style="font-size:12px;color:var(--text3)">Loading…</div></div>'+
      '<div class="card" style="margin-top:14px"><div class="card-head"><div class="card-title">Site analytics &amp; claim funnel · last 30 days</div></div><div class="card-body" id="site-an" style="font-size:12px;color:var(--text3)">Loading…</div></div>'+
      '<div class="card" style="margin-top:14px"><div class="card-head"><div class="card-title">Most viewed pages · last 30 days</div></div><div class="card-body" id="dir-views" style="font-size:12px;color:var(--text3)">Loading…</div></div>'+
      '<div class="card" style="margin-top:14px"><div class="card-head"><div class="card-title">Placements · Featured &amp; Sponsored</div></div><div class="card-body">'+
        '<div style="font-size:12px;color:var(--text2);line-height:1.55;margin-bottom:10px"><b>Featured</b> (house companies) show first on every directory page, in search and in the Lender Matcher. <b>Sponsored</b> (paid) show first where relevant — matching section/category/state in the directory, matching deal type in the matcher — until the end date. Both are labelled for visitors. HMDA rankings and awards are never affected.</div>'+
        '<div id="pl-list" style="font-size:12px;color:var(--text3)">Loading…</div>'+
        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:12px;font-size:12px">'+
          '<label>Page slug<br><input id="pl-slug" class="input" style="width:230px" placeholder="company-slug-abc12"></label>'+
          '<label>Type<br><select id="pl-kind" class="input"><option value="sponsored">Sponsored (paid)</option><option value="featured">Featured (house)</option></select></label>'+
          '<label>Ends<br><input id="pl-end" class="input" type="date"></label>'+
          '<label>Deal types (matcher, optional)<br><input id="pl-deals" class="input" style="width:220px" placeholder="residential_purchase, bridge"></label>'+
          '<label><input type="checkbox" id="pl-s-dir" checked> Directory</label><label><input type="checkbox" id="pl-s-search" checked> Search</label><label><input type="checkbox" id="pl-s-match" checked> Matcher</label>'+
          '<button class="btn btn-pri btn-sm" id="pl-add">Add placement</button></div>'+
        '<div id="pl-status" style="font-size:12px;margin-top:8px"></div>'+
      '</div></div>';
    /* Realtor claims (migration 106): agents whose email didn't match on file,
       awaiting a manual approve/reject. Instant-verified claims never appear. */
    (async function(){
      var hc=document.getElementById('ag-claims'); if(!hc) return;
      async function load(){
        try{
          var cl=await c.from('pn_agent_claims').select('id,agent_id,claimant_email,evidence,created_at').eq('status','pending').order('created_at',{ascending:true}).limit(100);
          if(cl.error) throw cl.error;
          var rows=cl.data||[];
          if(!rows.length){ hc.innerHTML='No pending realtor claims. Instant-verified claims (matching email) are approved automatically.'; return; }
          var ids=rows.map(function(x){return x.agent_id;});
          var ag=await c.from('pn_agents').select('id,full_name,company_name_snapshot,city,state,email,slug').in('id',ids);
          var byId={}; (ag&&ag.data||[]).forEach(function(a){ byId[a.id]=a; });
          hc.innerHTML=tbl(['Agent','On-file email','Claimant email','How connected','',''], rows.map(function(x){
            var a=byId[x.agent_id]||{};
            var who='<a href="/claim-realtor?agent='+aesc(a.slug||'')+'" target="_blank" style="color:var(--text);font-weight:600">'+aesc(a.full_name||'—')+'</a><div style="color:var(--text3)">'+aesc([a.company_name_snapshot,[a.city,a.state].filter(Boolean).join(', ')].filter(Boolean).join(' · '))+'</div>';
            return [who, aesc(a.email||'—'), aesc(x.claimant_email||'—'), aesc(x.evidence||'—'),
              '<button class="btn btn-pri btn-sm" data-ok="'+aesc(x.id)+'">Approve</button>',
              '<button class="btn btn-ghost btn-sm" data-no="'+aesc(x.id)+'">Reject</button>'];
          }));
          hc.querySelectorAll('[data-ok],[data-no]').forEach(function(b){ b.onclick=async function(){
            var id=b.getAttribute('data-ok')||b.getAttribute('data-no'), ok=!!b.getAttribute('data-ok');
            if(!ok && !confirm('Reject this claim?')) return;
            b.disabled=true;
            var rr=await c.rpc('admin_review_agent_claim',{p_claim_id:id,p_approve:ok});
            if(rr.error){ alert(rr.error.message); b.disabled=false; return; }
            load();
          }; });
        }catch(e){ hc.textContent='Realtor claims unavailable — apply migration 106. ('+((e&&e.message)||e)+')'; }
      }
      load();
    })();
    /* Site analytics (migration 101): first-party page views, referrers, email
       campaigns (utm) and the claim funnel. No cookies, no personal data. */
    (async function(){
      var hs=document.getElementById('site-an'); if(!hs) return;
      try{
        var fr=await c.rpc('admin_site_funnel',{p_days:30});
        if(fr.error) throw fr.error;
        var d=fr.data||{}, t=d.totals||{}, f=d.funnel||{};
        function n(k){ return Number(f[k]||0); }
        var steps=[['Business page visitors',Number(t.business_page_visitors||0)],['Opened claim page',n('claim_view')],['Asked to sign in',n('claim_signin_prompt')],['Sign-in link sent',n('claim_link_sent')],['Signed in / confirmed',n('signin_done')],['Claim submitted',n('claim_submit')+n('claim_done')],['Verified instantly',n('claim_done')]];
        var top=steps[0][1]||1;
        hs.innerHTML=
          '<div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:14px">'+
            '<div class="stat" style="--accent:var(--blue)"><div class="stat-v">'+(t.visitors||0)+'</div><div class="stat-l">People (interacted)</div></div>'+
            '<div class="stat" style="--accent:var(--teal)"><div class="stat-v">'+(t.page_views||0)+'</div><div class="stat-l">Their page views</div></div>'+
            '<div class="stat" style="--accent:var(--text3)"><div class="stat-v">'+(t.raw_tabs||0)+'</div><div class="stat-l">All page loads incl. bots &amp; link scanners</div></div>'+
            '<div class="stat" style="--accent:var(--gold)"><div class="stat-v">'+n('signup_view')+' → '+n('signup_submit')+'</div><div class="stat-l">Signup page → submitted</div></div>'+
          '</div>'+
          '<div style="font-weight:600;color:var(--text);margin-bottom:6px">Claim funnel</div>'+
          tbl(['Step','Visitors','% of business page visitors'], steps.map(function(s){ return [aesc(s[0]), String(s[1]), steps[0][1]?Math.round(100*s[1]/top)+'%':'—']; }))+
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin-top:14px">'+
            '<div><div style="font-weight:600;color:var(--text);margin-bottom:6px">Email campaigns (utm)</div>'+((d.campaigns||[]).length?tbl(['Source','Campaign','Visitors','Claim views'],(d.campaigns||[]).map(function(x){ return [aesc(x.source),aesc(x.campaign||'—'),String(x.visitors),String(x.claim_views)]; })):'No tagged visits yet.')+'</div>'+
            '<div><div style="font-weight:600;color:var(--text);margin-bottom:6px">Referrers</div>'+((d.referrers||[]).length?tbl(['Site','Visitors'],(d.referrers||[]).map(function(x){ return [aesc(x.host),String(x.visitors)]; })):'No external referrers yet.')+'</div>'+
            '<div><div style="font-weight:600;color:var(--text);margin-bottom:6px">Top pages</div>'+((d.top_pages||[]).length?tbl(['Path','Views'],(d.top_pages||[]).slice(0,12).map(function(x){ return ['<a href="'+aesc(x.path)+'" target="_blank" style="color:var(--text)">'+aesc(x.path)+'</a>',String(x.views)]; })):'No page views yet.')+'</div>'+
          '</div>'+
          '<div style="margin-top:10px;color:var(--text3)">People = browser tabs that scrolled, tapped, clicked, typed or moved the pointer. Email link scanners and rendering crawlers load pages without interacting, so they are excluded from every number except “All page loads”. Collection started Oct 22 (migrations 101 and 103).</div>';
      }catch(e){ hs.textContent='Site analytics unavailable — apply migration 101. ('+((e&&e.message)||e)+')'; }
    })();
    /* Page views (presence_views_daily via admin_top_viewed_pages) — shows which
       companies attract visitors: the best candidates to nudge toward a claim. */
    (async function(){
      var hv=document.getElementById('dir-views'); if(!hv) return;
      try{
        var tv=await c.rpc('admin_top_viewed_pages',{p_days:30,p_limit:25});
        if(tv.error) throw tv.error;
        var rows=tv.data||[];
        hv.innerHTML=rows.length ? tbl(['Page','Category','Location','Views','Claimable'], rows.map(function(x){
          return ['<a href="/business/'+aesc(x.slug)+'" target="_blank" style="color:var(--text);font-weight:600">'+aesc(x.name)+'</a>', aesc(x.category||'—'), aesc(x.location||'—'), String(x.views), x.claimable?chip('unclaimed','b-trial'):chip('claimed','b-active')];
        })) : 'No page views recorded yet. Views are counted from real visitors (bots excluded), one per browser per day.';
      }catch(e){ hv.textContent='Page views unavailable.'; }
    })();
    /* Placements (migration 097): presence_placements is admin-only via RLS. */
    async function loadPlacements(){
      var hl=document.getElementById('pl-list'); if(!hl) return;
      try{
        var r=await c.from('presence_placements').select('id,kind,weight,surfaces,deal_types,starts_at,ends_at,note,presences(name,slug)').order('created_at',{ascending:false}).limit(100);
        if(r.error) throw r.error;
        var now=Date.now();
        var rows=(r.data||[]).filter(function(x){ return !x.ends_at || new Date(x.ends_at).getTime()>now; });
        hl.innerHTML=rows.length ? tbl(['Company','Type','Shows in','Deal types','Ends',''], rows.map(function(x){
          var pr=x.presences||{};
          return ['<a href="/business/'+aesc(pr.slug||'')+'" target="_blank" style="color:var(--text);font-weight:600">'+aesc(pr.name||'—')+'</a>',
            x.kind==='featured'?chip('featured','b-active'):chip('sponsored','b-trial'),
            aesc((x.surfaces||[]).join(', ')), aesc((x.deal_types||[]).join(', ')||'all'),
            x.ends_at?aesc(new Date(x.ends_at).toLocaleDateString()):'no end',
            '<button class="btn btn-ghost btn-sm" data-pl-end="'+aesc(x.id)+'">End now</button>'];
        })) : 'No active placements.';
        hl.querySelectorAll('[data-pl-end]').forEach(function(b){ b.onclick=async function(){
          if(!confirm('End this placement now?')) return;
          var u=await c.from('presence_placements').update({ends_at:new Date().toISOString()}).eq('id',b.getAttribute('data-pl-end'));
          if(u.error){ alert(u.error.message); return; } loadPlacements();
        }; });
      }catch(e){ hl.textContent='Placements unavailable — apply migration 097. ('+((e&&e.message)||e)+')'; }
    }
    loadPlacements();
    var plAdd=document.getElementById('pl-add');
    if(plAdd) plAdd.onclick=async function(){
      var st=document.getElementById('pl-status'), slug=(document.getElementById('pl-slug').value||'').trim().toLowerCase();
      var kind=document.getElementById('pl-kind').value, end=document.getElementById('pl-end').value;
      var surf=[]; if(document.getElementById('pl-s-dir').checked) surf.push('directory'); if(document.getElementById('pl-s-search').checked) surf.push('search'); if(document.getElementById('pl-s-match').checked) surf.push('matcher');
      var deals=(document.getElementById('pl-deals').value||'').split(',').map(function(t){ return t.trim(); }).filter(Boolean);
      if(!slug){ st.innerHTML='<span style="color:var(--red)">Enter the page slug (from /business/&lt;slug&gt;).</span>'; return; }
      if(kind==='sponsored' && !end){ st.innerHTML='<span style="color:var(--red)">Sponsored placements need an end date.</span>'; return; }
      if(!surf.length){ st.innerHTML='<span style="color:var(--red)">Pick at least one place to show it.</span>'; return; }
      try{
        var pr=await c.from('presences').select('id,name').eq('slug',slug).maybeSingle();
        if(pr.error) throw pr.error; if(!pr.data) throw new Error('No page with slug '+slug);
        var ins=await c.from('presence_placements').insert({presence_id:pr.data.id,kind:kind,weight:kind==='featured'?80:50,surfaces:surf,deal_types:deals.length?deals:null,ends_at:end?new Date(end+'T23:59:59').toISOString():null,note:'Added in admin'});
        if(ins.error) throw ins.error;
        st.innerHTML='<span style="color:var(--green)">Added: '+aesc(pr.data.name)+'</span>'; loadPlacements();
      }catch(e){ st.innerHTML='<span style="color:var(--red)">'+aesc((e&&e.message)||e)+'</span>'; }
    };
    var btn=document.getElementById('dir-publish');
    if(btn) btn.onclick=async function(){
      if(!confirm('Publish up to '+Math.min(n,100)+' companies as public unclaimed business pages? They become visible in the directory and to Google, each with a “claim” prompt.')) return;
      btn.disabled=true; btn.textContent='Publishing…';
      try{
        var r=await c.rpc('publish_unclaimed_company_stubs',{p_limit:100});
        if(r.error) throw r.error;
        var st=document.getElementById('dir-status');
        if(st) st.innerHTML='<span style="color:var(--green)">Published '+(r.data||0)+' new page(s).</span>';
        setTimeout(function(){ loadDirectory(p); }, 1200);
      }catch(err){ btn.disabled=false; btn.textContent='Publish'; var st=document.getElementById('dir-status'); if(st) st.innerHTML='<span style="color:var(--red)">'+((err&&err.message)||err)+'</span>'; }
    };
  }catch(err){
    p.innerHTML='<div class="banner bn-cancel"><div class="banner-msg">🔴 <span>Could not load directory tools — apply migration 082 in Supabase. ('+((err&&err.message)||err)+')</span></div></div>';
  }
}

/* ── Duplicate protection (migration 081) — read-only detection of likely
   duplicate business pages and profiles, so they can be reviewed/cleaned up
   before scaling the network. Detection only; nothing is merged automatically. ── */
async function loadDuplicates(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Scanning for duplicates…</div>';
  function e(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  var TSEG={company:'business',capital_program:'business',fund:'fund',project:'project',showcase:'showcase',event:'event',property:'property'};
  try{
    var c=await window.PegSB.ready;
    var pr=await c.rpc('get_duplicate_presence_clusters');
    var pf=await c.rpc('get_duplicate_profile_clusters');
    if(pr.error) throw pr.error;
    var pres=(pr.data&&Array.isArray(pr.data))?pr.data:[];
    var profs=(pf&&!pf.error&&Array.isArray(pf.data))?pf.data:[];
    if(!pres.length && !profs.length){ p.innerHTML=adminEmpty('✓','No duplicates found','No business pages or profiles share a normalized name or email. The directory is clean.'); return; }
    function clusterCard(title, badge, items){
      return '<div class="card" style="margin-bottom:12px"><div class="card-body">'+
        '<div style="font-size:13.5px;font-weight:600;color:var(--text)">'+title+' <span class="badge b-none" style="font-weight:400">'+badge+'</span></div>'+
        '<div style="margin-top:8px">'+items+'</div></div></div>';
    }
    var presHtml=pres.map(function(cl){
      var items=(cl.items||[]).map(function(it){
        var seg=TSEG[it.presence_type]||'business';
        return '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:5px 0;border-top:1px solid var(--border)">'+
          '<a href="/'+seg+'/'+encodeURIComponent(it.slug)+'" target="_blank" style="font-size:12.5px;font-weight:600;color:var(--text)">'+e(it.name)+'</a>'+
          '<span style="font-size:10px;color:var(--text3);font-family:var(--mono)">'+e(it.presence_type)+' · '+e(it.status)+' · '+e(it.visibility)+'</span></div>';
      }).join('');
      return clusterCard('Business: '+e(cl.key), (cl.count||0)+' pages', items);
    }).join('');
    var profHtml=profs.map(function(cl){
      var items=(cl.items||[]).map(function(it){
        var link=it.slug?('/u/'+encodeURIComponent(it.slug)):'';
        return '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:5px 0;border-top:1px solid var(--border)">'+
          (link?'<a href="'+link+'" target="_blank" style="font-size:12.5px;font-weight:600;color:var(--text)">'+e(it.name||'(no name)')+'</a>':'<span style="font-size:12.5px;font-weight:600;color:var(--text)">'+e(it.name||'(no name)')+'</span>')+
          '<span style="font-size:10px;color:var(--text3);font-family:var(--mono)">'+e(it.email||'—')+(it.role?(' · '+e(it.role)):'')+'</span></div>';
      }).join('');
      return clusterCard('Profile: '+e(cl.key), (cl.count||0)+' · '+e(cl.reason||''), items);
    }).join('');
    p.innerHTML=
      '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">'+pres.length+' business cluster(s) · '+profs.length+' profile cluster(s)</div>'+
      '<div style="font-size:12px;color:var(--text2);margin-bottom:14px;line-height:1.5">Review-only. Same-name profiles may be genuine namesakes — the email helps you judge. To remove a duplicate business page, archive it from its page; profile merges are handled manually for now.</div>'+
      (pres.length?'<div style="font-size:9px;font-family:var(--mono);letter-spacing:.1em;text-transform:uppercase;color:var(--text3);margin:4px 0 8px">Business pages</div>'+presHtml:'')+
      (profs.length?'<div style="font-size:9px;font-family:var(--mono);letter-spacing:.1em;text-transform:uppercase;color:var(--text3);margin:12px 0 8px">Profiles</div>'+profHtml:'');
  }catch(err){
    p.innerHTML='<div class="banner bn-cancel"><div class="banner-msg">🔴 <span>Could not scan duplicates — apply migration 081 in Supabase. ('+((err&&err.message)||err)+')</span></div></div>';
  }
}

/* ── Entity claims review (migration 080) — approve/reject "claim this page"
   requests. Approving adds the claimant as a manager of the presence. ── */
async function loadPegasusAI(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading Pegasus AI…</div>';
  function esc(x){return (x==null?'':String(x)).replace(/[&<>"]/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch];});}
  try{
    var c=await window.PegSB.ready;
    var needsRes=await c.from('ai_needs').select('id,need_title,need_description,budget_range,timeline,category,company,poster_name,poster_email,is_large_company,status,created_at').order('created_at',{ascending:false}).limit(200);
    if(needsRes.error) throw needsRes.error;
    var signRes=await c.from('ai_network_signups').select('id,side,full_name,org_name,email,focus_area,one_liner,location,status,created_at').order('created_at',{ascending:false}).limit(200);
    var needs=needsRes.data||[], signs=(signRes&&signRes.data)||[];
    window.__aiNeeds=needs;
    var pend=needs.filter(function(n){return n.status==='new';}).length;

    var html='<div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:18px">'+
      '<div class="card" style="padding:14px 20px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+needs.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">NEEDS · '+pend+' pending</div></div>'+
      '<div class="card" style="padding:14px 20px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+signs.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">SIGNUPS</div></div>'+
      '<div class="card" style="padding:14px 20px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+signs.filter(function(s){return s.side==='company';}).length+' / '+signs.filter(function(s){return s.side==='investor';}).length+' / '+signs.filter(function(s){return s.side==='buyer'||s.side==='client';}).length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">STARTUPS / INVESTORS / CLIENTS</div></div>'+
    '</div>';

    html+='<h3 style="font-family:var(--serif,serif);font-weight:400;font-size:20px;margin:6px 0 12px">Needs board — approve to publish</h3>';
    if(!needs.length){ html+=adminEmpty('📋','No needs posted yet','When someone posts on the AI Needs Board it lands here. Approve it to make it public.'); }
    else{
      html+='<div id="ai-needs-list">'+needs.map(function(n){
        var st={'new':'var(--amber)','approved':'var(--green)','matched':'var(--blue)','closed':'var(--text3)','archived':'var(--text3)'}[n.status]||'var(--text3)';
        var act=(n.status==='new'||n.status==='archived')
          ? '<button class="btn btn-pri btn-sm" onclick="aiNeedDecide(\''+n.id+'\',\'approved\')">Approve</button> <button class="btn btn-ghost btn-sm" onclick="aiNeedDecide(\''+n.id+'\',\'archived\')">Archive</button>'
          : (n.status==='approved' ? '<button class="btn btn-ghost btn-sm" onclick="aiNeedDecide(\''+n.id+'\',\'matched\')">Mark matched</button> <button class="btn btn-ghost btn-sm" onclick="aiNeedDecide(\''+n.id+'\',\'archived\')">Unpublish</button>' : '<span style="font-size:11px;color:var(--text3)">'+esc(n.status)+'</span>');
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-weight:600;color:var(--text);font-size:14px">'+esc(n.need_title)+' '+(n.is_large_company?'<span style="font-size:10px;color:var(--gold,#b8923f)">★ enterprise</span>':'')+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+st+'">· '+esc(n.status)+'</span></div>'+
              (n.need_description?'<div style="font-size:12.5px;color:var(--text2);margin-top:4px">'+esc(n.need_description)+'</div>':'')+
              '<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+[n.budget_range?('💰 '+esc(n.budget_range)):'',n.category?esc(n.category):'',n.timeline?esc(n.timeline):'',n.company?esc(n.company):''].filter(Boolean).join(' · ')+'</div>'+
              '<div style="font-size:11px;color:var(--text3);margin-top:3px">'+esc(n.poster_name||'')+' · '+esc(n.poster_email||'')+'</div>'+
            '</div>'+
            '<div style="display:flex;gap:6px;flex-wrap:wrap">'+act+'</div>'+
          '</div></div>';
      }).join('')+'</div>';
    }

    html+='<h3 style="font-family:var(--serif,serif);font-weight:400;font-size:20px;margin:26px 0 12px">Signups</h3>';
    if(!signs.length){ html+=adminEmpty('✦','No signups yet','People who join via the AI Network page appear here.'); }
    else{
      html+=tbl(['Side','Name','Org','Focus','One-liner','Email'],signs.map(function(s){
        var side=(s.side==='buyer'?'client':s.side);
        return [esc(side),esc(s.full_name||'—'),esc(s.org_name||'—'),esc(s.focus_area||'—'),esc((s.one_liner||'').slice(0,60)),esc(s.email||'—')];
      }));
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadPegasusAI failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load Pegasus AI data.');
  }
}
window.aiNeedDecide=async function(id,status){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('ai_needs').update({status:status}).eq('id',id);
    if(r.error) throw r.error;
    loadPegasusAI(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
async function loadPrivateNetwork(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading Private Network…</div>';
  function esc(x){return (x==null?'':String(x)).replace(/[&<>"]/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch];});}
  try{
    var c=await window.PegSB.ready;
    var res=await c.from('private_network_interest').select('id,track,full_name,email,org_name,interest_band,areas,accredited_self,location,status,created_at').order('created_at',{ascending:false}).limit(300);
    if(res.error) throw res.error;
    var rows=res.data||[];
    window.__pnInterest=rows;
    var ev=rows.filter(function(r){return r.track==='everyday';}).length;
    var ac=rows.filter(function(r){return r.track==='accredited';}).length;
    var pend=rows.filter(function(r){return r.status==='new'||!r.status;}).length;

    var html='<div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:18px">'+
      '<div class="card" style="padding:14px 20px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+rows.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">INTEREST · '+pend+' new</div></div>'+
      '<div class="card" style="padding:14px 20px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+ev+' / '+ac+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">EVERYDAY / ACCREDITED</div></div>'+
    '</div>'+
    '<div style="font-size:11.5px;color:var(--text3);margin:-6px 0 16px;max-width:60ch">Interest list only — not an offering. People here have expressed interest; any actual investment happens later through licensed Reg CF/A+/D partners.</div>';

    html+='<h3 style="font-family:var(--serif,serif);font-weight:400;font-size:20px;margin:6px 0 12px">Interest list</h3>';
    if(!rows.length){ html+=adminEmpty('◈','No interest yet','When someone expresses interest via the Private Network page it lands here.'); }
    else{
      html+='<div id="pn-list">'+rows.map(function(r){
        var status=r.status||'new';
        var st={'new':'var(--amber)','reviewed':'var(--blue)','contacted':'var(--green)','archived':'var(--text3)'}[status]||'var(--text3)';
        var act=(status==='new'||status==='archived')
          ? '<button class="btn btn-pri btn-sm" onclick="pnDecide(\''+r.id+'\',\'reviewed\')">Mark reviewed</button> <button class="btn btn-ghost btn-sm" onclick="pnDecide(\''+r.id+'\',\'archived\')">Archive</button>'
          : (status==='reviewed' ? '<button class="btn btn-pri btn-sm" onclick="pnDecide(\''+r.id+'\',\'contacted\')">Mark contacted</button> <button class="btn btn-ghost btn-sm" onclick="pnDecide(\''+r.id+'\',\'archived\')">Archive</button>'
          : '<button class="btn btn-ghost btn-sm" onclick="pnDecide(\''+r.id+'\',\'reviewed\')">Reopen</button>');
        var trackBadge=(r.track==='accredited')?'<span style="font-size:10px;color:var(--gold,#b8923f)">★ accredited</span>':'<span style="font-size:10px;color:var(--text3)">everyday</span>';
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-weight:600;color:var(--text);font-size:14px">'+esc(r.full_name||'—')+' '+trackBadge+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+st+'">· '+esc(status)+'</span></div>'+
              '<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+[r.email?esc(r.email):'',r.org_name?esc(r.org_name):'',r.interest_band?('band '+esc(r.interest_band)):'',r.location?esc(r.location):''].filter(Boolean).join(' · ')+'</div>'+
              (r.areas?'<div style="font-size:11.5px;color:var(--text2);margin-top:3px">'+esc(r.areas)+'</div>':'')+
              (r.accredited_self?'<div style="font-size:11px;color:var(--text3);margin-top:3px">self-reported accredited: '+esc(r.accredited_self)+'</div>':'')+
            '</div>'+
            '<div style="display:flex;gap:6px;flex-wrap:wrap">'+act+'</div>'+
          '</div></div>';
      }).join('')+'</div>';
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadPrivateNetwork failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load Private Network data.');
  }
}
window.pnDecide=async function(id,status){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('private_network_interest').update({status:status}).eq('id',id);
    if(r.error) throw r.error;
    loadPrivateNetwork(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
function diEsc(x){return (x==null?'':String(x)).replace(/[&<>"]/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch];});}
var DI_STAGES=['new','verified','matched','pitched','intro','deal','lost'];
var DI_STAGE_COLOR={'new':'var(--text3)','verified':'var(--amber)','matched':'var(--blue,#235FA6)','pitched':'var(--violet,#8b7bd8)','intro':'var(--green)','deal':'var(--green)','lost':'var(--red,#c0392b)'};
async function loadDashboard(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading dashboard…</div>';
  var esc=diEsc;
  function daysSince(ts){ if(!ts) return null; var d=Math.floor((Date.now()-new Date(ts).getTime())/86400000); return isNaN(d)?null:d; }
  function todayStr(){ return new Date().toISOString().slice(0,10); }
  try{
    var c=await window.PegSB.ready;
    var sigRes=await c.from('deal_intel_signals').select('id,company_name,signal_title,pipeline_stage,status,ai_intent,owner,next_action,next_action_date,stage_changed_at,created_at').order('created_at',{ascending:false}).limit(400);
    if(sigRes.error) throw sigRes.error;
    var sigs=sigRes.data||[];
    var matRes=await c.from('deal_intel_matches').select('id,signal_id,vendor_name,status,created_at').order('created_at',{ascending:false}).limit(600);
    var matches=(matRes&&matRes.data)||[];
    var mBySig={}; matches.forEach(function(m){(mBySig[m.signal_id]=mBySig[m.signal_id]||[]).push(m);});

    // cross-queue counts (best-effort)
    var aiNew=0,pniNew=0,claimsPending=0;
    try{ var a=await c.from('ai_needs').select('id,status').eq('status','new'); aiNew=(a&&a.data)?a.data.length:0; }catch(e){}
    try{ var pn=await c.from('private_network_interest').select('id,status'); pniNew=(pn&&pn.data)?pn.data.filter(function(r){return (r.status||'new')==='new';}).length:0; }catch(e){}
    try{ var cl=await c.rpc('get_entity_claims_pending'); claimsPending=(cl&&cl.data&&Array.isArray(cl.data))?cl.data.length:0; }catch(e){}

    var today=todayStr();
    var stage=function(r){return r.pipeline_stage||'new';};
    var newSigs=sigs.filter(function(r){return stage(r)==='new';});
    // pending outreach: has >=1 matched vendor but not yet pitched/intro/deal
    var pendingOutreach=sigs.filter(function(r){ var s=stage(r); return (mBySig[r.id]&&mBySig[r.id].length) && (s==='matched'||s==='verified'); });
    // stalled: active in pipeline (pitched/intro) and either next action overdue or no movement in 7+ days
    var stalled=sigs.filter(function(r){ var s=stage(r); if(s!=='pitched'&&s!=='intro') return false; var overdue=r.next_action_date&&r.next_action_date<today; var cold=(!r.next_action_date)&&(daysSince(r.stage_changed_at)!==null&&daysSince(r.stage_changed_at)>=7); return overdue||cold; });
    var intros=sigs.filter(function(r){return stage(r)==='intro';}).length;
    var deals=sigs.filter(function(r){return stage(r)==='deal';}).length;

    function kpi(n,label,color){ return '<div class="card" style="padding:14px 18px;min-width:120px"><div style="font-size:24px;font-weight:700;color:'+(color||'var(--text)')+'">'+n+'</div><div style="font-size:10.5px;color:var(--text3);font-family:var(--mono);text-transform:uppercase;letter-spacing:.05em">'+label+'</div></div>'; }

    var html='<div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:10px;margin-bottom:6px">'+
      '<h2 style="font-family:var(--serif,serif);font-weight:400;font-size:24px">Command center</h2>'+
      '<div style="font-size:11px;color:var(--text3);font-family:var(--mono)">'+today+'</div></div>'+
      '<div style="font-size:11.5px;color:var(--text3);margin-bottom:16px;max-width:70ch">Every number here points to a next action. The goal of each one is a qualified contact, a meeting, an agreement, or a closed deal.</div>';

    html+='<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:22px">'+
      kpi(newSigs.length,'New signals','var(--amber)')+
      kpi(pendingOutreach.length,'To pitch','var(--violet,#8b7bd8)')+
      kpi(stalled.length,'Stalled',stalled.length?'var(--red,#c0392b)':'var(--text3)')+
      kpi(intros,'Intros','var(--green)')+
      kpi(deals,'Deals','var(--green)')+
    '</div>';

    function section(title,rows,emptyMsg,renderRow,target){
      var h='<div style="display:flex;justify-content:space-between;align-items:center;margin:0 0 10px"><h3 style="font-family:var(--serif,serif);font-weight:400;font-size:18px">'+title+' <span style="font-size:12px;color:var(--text3);font-family:var(--mono)">'+rows.length+'</span></h3>'+(target?'<a href="#" class="link" style="font-size:12px" onclick="aShow(\''+target+'\');return false;">Open '+target+' →</a>':'')+'</div>';
      if(!rows.length){ h+='<div style="font-size:12px;color:var(--text3);padding:0 0 18px">'+emptyMsg+'</div>'; return h; }
      h+='<div style="margin-bottom:22px">'+rows.slice(0,8).map(renderRow).join('')+'</div>';
      return h;
    }
    function dash(x){return x?esc(x):'';}
    function sigLine(r,extra){
      var s=stage(r);
      return '<div class="card" style="padding:11px 15px;margin-bottom:7px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">'+
        '<div style="min-width:0;flex:1"><span style="font-weight:600;color:var(--text);font-size:13px">'+dash(r.company_name)+'</span> <span style="font-size:9.5px;font-family:var(--mono);text-transform:uppercase;color:'+(DI_STAGE_COLOR[s]||'var(--text3)')+'">· '+s+'</span>'+
        '<div style="font-size:12px;color:var(--text2);margin-top:2px">'+dash(r.signal_title)+'</div>'+
        (extra?'<div style="font-size:11px;color:var(--text3);margin-top:2px">'+extra+'</div>':'')+
        '</div><a href="#" class="link" style="font-size:12px;white-space:nowrap" onclick="aShow(\'Intelligence\');return false;">Open →</a>'+
      '</div>';
    }

    html+=section('New signals to review',newSigs,'Nothing new. The weekly scan adds fresh signals every Monday.',function(r){return sigLine(r,(r.ai_intent?(r.ai_intent+' intent'):''));},'Intelligence');
    html+=section('Matched, ready to pitch',pendingOutreach,'No matched signals waiting. Match a signal to a vendor in Intelligence.',function(r){var ms=mBySig[r.id]||[];var names=ms.map(function(m){return m.vendor_name||'vendor';}).join(', ');return sigLine(r,'pitch to: '+esc(names));},'Intelligence');
    html+=section('Stalled, needs a push',stalled,'Nothing stalled. Everything in flight is moving.',function(r){var od=r.next_action_date&&r.next_action_date<today;var d=daysSince(r.stage_changed_at);return sigLine(r,(od?('overdue: '+esc(r.next_action||'next action')+' ('+esc(r.next_action_date)+')'):('no movement in '+(d==null?'?':d)+' days'))+(r.owner?(' · '+esc(r.owner)):''));},'Intelligence');

    // other queues
    html+='<div style="border-top:1px solid var(--line,#2224);margin-top:6px;padding-top:16px"><div style="font-size:10.5px;font-family:var(--mono);color:var(--text3);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px">Other queues</div>'+
      '<div style="display:flex;gap:12px;flex-wrap:wrap">'+
        '<div class="card" style="padding:12px 16px;min-width:150px"><div style="font-size:20px;font-weight:700;color:'+(aiNew?'var(--amber)':'var(--text3)')+'">'+aiNew+'</div><div style="font-size:10.5px;color:var(--text3);font-family:var(--mono)">AI NEEDS · new</div><a href="#" class="link" style="font-size:11px" onclick="aShow(\'Pegasus AI\');return false;">Open →</a></div>'+
        '<div class="card" style="padding:12px 16px;min-width:150px"><div style="font-size:20px;font-weight:700;color:'+(pniNew?'var(--amber)':'var(--text3)')+'">'+pniNew+'</div><div style="font-size:10.5px;color:var(--text3);font-family:var(--mono)">PRIVATE · new</div><a href="#" class="link" style="font-size:11px" onclick="aShow(\'Private Network\');return false;">Open →</a></div>'+
        '<div class="card" style="padding:12px 16px;min-width:150px"><div style="font-size:20px;font-weight:700;color:'+(claimsPending?'var(--amber)':'var(--text3)')+'">'+claimsPending+'</div><div style="font-size:10.5px;color:var(--text3);font-family:var(--mono)">CLAIMS · pending</div><a href="#" class="link" style="font-size:11px" onclick="aShow(\'Claims\');return false;">Open →</a></div>'+
      '</div></div>';

    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadDashboard failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load dashboard.');
  }
}
async function loadDealIntel(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading intelligence…</div>';
  var esc=diEsc;
  try{
    var c=await window.PegSB.ready;
    var res=await c.from('deal_intel_signals').select('id,company_name,sector,company_size,signal_type,signal_title,signal_summary,source_url,source_name,ai_intent,budget_signal,region,status,pipeline_stage,owner,next_action,next_action_date,detected_at,created_at').order('created_at',{ascending:false}).limit(400);
    if(res.error) throw res.error;
    var rows=res.data||[];
    var sigMap={}; rows.forEach(function(r){sigMap[r.id]=r;}); window.__diSignals=sigMap;
    var venRes=await c.from('ai_network_signups').select('id,full_name,org_name,email,focus_area,side').in('side',['company','buyer','client']).order('created_at',{ascending:false}).limit(300);
    var vendors=(venRes&&venRes.data)||[];
    var vmap={}; vendors.forEach(function(v){vmap[v.id]=v;}); window.__diVendors=vmap;
    var matRes=await c.from('deal_intel_matches').select('id,signal_id,vendor_name,vendor_email,note,status').order('created_at',{ascending:false}).limit(600);
    var matches=(matRes&&matRes.data)||[];
    var mBySig={}; matches.forEach(function(m){(mBySig[m.signal_id]=mBySig[m.signal_id]||[]).push(m);});
    var matMap={}; matches.forEach(function(m){matMap[m.id]=m;}); window.__diMatches=matMap;

    var pub=rows.filter(function(r){return r.status==='published';}).length;
    var pend=rows.filter(function(r){return r.status==='new';}).length;
    var high=rows.filter(function(r){return r.ai_intent==='high';}).length;
    var stageCount={}; DI_STAGES.forEach(function(s){stageCount[s]=0;});
    rows.forEach(function(r){var s=r.pipeline_stage||'new'; stageCount[s]=(stageCount[s]||0)+1;});

    var vOpts='<option value="">Match to a vendor…</option>'+vendors.map(function(v){
      var label=(v.org_name||v.full_name||v.email||'vendor')+(v.focus_area?(' — '+v.focus_area):'');
      return '<option value="'+esc(v.id)+'">'+esc(label.slice(0,70))+'</option>';
    }).join('');

    var html='<div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:12px">'+
      '<div class="card" style="padding:14px 20px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+rows.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">SIGNALS · '+pend+' new</div></div>'+
      '<div class="card" style="padding:14px 20px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+pub+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">PUBLISHED (live)</div></div>'+
      '<div class="card" style="padding:14px 20px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+high+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">HIGH INTENT</div></div>'+
      '<div class="card" style="padding:14px 20px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+matches.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">VENDOR MATCHES</div></div>'+
    '</div>'+
    '<div style="display:flex;gap:0;flex-wrap:wrap;align-items:stretch;border:1px solid var(--line,#2224);border-radius:6px;overflow:hidden;margin-bottom:14px">'+
      DI_STAGES.map(function(s,i){
        return '<div style="flex:1;min-width:84px;padding:10px 12px;text-align:center;'+(i<DI_STAGES.length-1?'border-right:1px solid var(--line,#2224);':'')+'">'+
          '<div style="font-size:19px;font-weight:700;color:'+DI_STAGE_COLOR[s]+'">'+(stageCount[s]||0)+'</div>'+
          '<div style="font-size:9.5px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3)">'+s+'</div>'+
        '</div>';
      }).join('')+
    '</div>'+
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 14px">'+
      '<div style="font-size:11.5px;color:var(--text3);max-width:60ch">Detected demand from large companies. Move each signal through the pipeline (new to deal), set an owner and a next action. Publishing (public board) is separate from pipeline stage.</div>'+
      '<button class="btn btn-pri btn-sm" onclick="diToggleAdd()">+ Add signal</button>'+
    '</div>';

    html+='<div id="di-addform" style="display:none;margin-bottom:16px" class="card">'+
      '<div style="padding:16px 18px">'+
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">'+
        '<input id="di-f-company" placeholder="Company *" style="padding:8px 10px">'+
        '<input id="di-f-title" placeholder="Signal title *" style="padding:8px 10px">'+
        '<input id="di-f-sector" placeholder="Sector" style="padding:8px 10px">'+
        '<input id="di-f-size" placeholder="Company size (e.g. Fortune 100)" style="padding:8px 10px">'+
        '<input id="di-f-type" placeholder="Signal type (hiring / earnings / filing / news / rfp)" style="padding:8px 10px">'+
        '<select id="di-f-intent" style="padding:8px 10px"><option value="high">high intent</option><option value="medium" selected>medium intent</option><option value="low">low intent</option></select>'+
        '<input id="di-f-budget" placeholder="Budget signal" style="padding:8px 10px">'+
        '<input id="di-f-region" placeholder="Region" style="padding:8px 10px">'+
        '<input id="di-f-source" placeholder="Source URL" style="padding:8px 10px">'+
        '<input id="di-f-sourcename" placeholder="Source name" style="padding:8px 10px">'+
      '</div>'+
      '<textarea id="di-f-summary" placeholder="Signal summary — what they need, who should pitch" style="width:100%;margin-top:10px;padding:8px 10px;min-height:60px"></textarea>'+
      '<div id="di-add-err" style="color:var(--red,#c0392b);font-size:12px;margin-top:8px"></div>'+
      '<div style="margin-top:10px"><button class="btn btn-pri btn-sm" onclick="diAdd()">Save signal</button> <button class="btn btn-ghost btn-sm" onclick="diToggleAdd()">Cancel</button></div>'+
      '</div></div>';

    html+='<h3 style="font-family:var(--serif,serif);font-weight:400;font-size:20px;margin:6px 0 12px">Signals</h3>';
    if(!rows.length){ html+=adminEmpty('◆','No signals yet','Detected large-company AI demand signals land here for review before going public.'); }
    else{
      html+='<div id="di-list">'+rows.map(function(r){
        var status=r.status||'new';
        var st={'new':'var(--amber)','published':'var(--green)','archived':'var(--text3)'}[status]||'var(--text3)';
        var ic={'high':'var(--green)','medium':'var(--amber)','low':'var(--text3)'}[r.ai_intent]||'var(--text3)';
        var act=(status==='published')
          ? '<button class="btn btn-ghost btn-sm" onclick="diDecide(\''+r.id+'\',\'new\')">Unpublish</button> <button class="btn btn-ghost btn-sm" onclick="diDecide(\''+r.id+'\',\'archived\')">Archive</button>'
          : '<button class="btn btn-pri btn-sm" onclick="diDecide(\''+r.id+'\',\'published\')">Publish</button> <button class="btn btn-ghost btn-sm" onclick="diDecide(\''+r.id+'\',\'archived\')">Archive</button>';
        var ms=mBySig[r.id]||[];
        var chips=ms.map(function(m){
          return '<span style="display:inline-flex;align-items:center;gap:8px;font-size:11px;font-family:var(--mono);background:var(--bg2,#1115);border:1px solid var(--line,#2224);border-radius:3px;padding:3px 8px;margin:3px 4px 0 0">→ '+esc(m.vendor_name||m.vendor_email||'vendor')+' <a href="#" onclick="diDraft(\''+m.id+'\');return false;" style="color:var(--blue,#235FA6);text-decoration:none" title="Draft intro email">✉ draft</a> <a href="#" onclick="diUnmatch(\''+m.id+'\');return false;" style="color:var(--text3);text-decoration:none" title="Remove match">×</a></span>';
        }).join('');
        var matchRow='<div style="margin-top:10px;border-top:1px solid var(--line,#2224);padding-top:9px">'+
          '<div style="font-size:10.5px;font-family:var(--mono);color:var(--text3);text-transform:uppercase;letter-spacing:.08em">Pitch to</div>'+
          '<div style="margin-top:4px">'+(chips||'<span style="font-size:11px;color:var(--text3)">no vendors matched yet</span>')+'</div>'+
          '<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><select id="di-vsel-'+r.id+'" style="padding:6px 8px;font-size:12px;max-width:320px">'+vOpts+'</select>'+
          '<button class="btn btn-ghost btn-sm" onclick="diMatch(\''+r.id+'\')">Link vendor</button></div>'+
        '</div>';
        var stage=r.pipeline_stage||'new';
        var stageOpts=DI_STAGES.map(function(s){return '<option value="'+s+'"'+(s===stage?' selected':'')+'>'+s+'</option>';}).join('');
        var naDate=r.next_action_date?esc(r.next_action_date):'';
        var pipeRow='<div style="margin-top:10px;border-top:1px solid var(--line,#2224);padding-top:9px">'+
          '<div style="font-size:10.5px;font-family:var(--mono);color:var(--text3);text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px">Pipeline</div>'+
          '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">'+
            '<select id="di-stage-'+r.id+'" onchange="diStage(\''+r.id+'\',this.value)" style="padding:6px 8px;font-size:12px">'+stageOpts+'</select>'+
            '<input id="di-owner-'+r.id+'" value="'+esc(r.owner||'')+'" placeholder="Owner" style="padding:6px 8px;font-size:12px;max-width:130px">'+
            '<input id="di-na-'+r.id+'" value="'+esc(r.next_action||'')+'" placeholder="Next action" style="padding:6px 8px;font-size:12px;flex:1;min-width:160px">'+
            '<input id="di-nad-'+r.id+'" type="date" value="'+naDate+'" style="padding:6px 8px;font-size:12px">'+
            '<button class="btn btn-ghost btn-sm" onclick="diSaveMeta(\''+r.id+'\')">Save</button>'+
          '</div>'+
        '</div>';
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-weight:600;color:var(--text);font-size:14px">'+esc(r.company_name)+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+(DI_STAGE_COLOR[stage]||'var(--text3)')+'">· '+esc(stage)+'</span> <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+ic+'">· '+esc(r.ai_intent||'')+' intent</span> <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+st+'">· '+esc(status)+'</span></div>'+
              '<div style="font-size:13px;color:var(--text);margin-top:3px;font-weight:500">'+esc(r.signal_title)+'</div>'+
              (r.signal_summary?'<div style="font-size:12.5px;color:var(--text2);margin-top:4px">'+esc(r.signal_summary)+'</div>':'')+
              '<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+[r.sector?esc(r.sector):'',r.company_size?esc(r.company_size):'',r.signal_type?esc(r.signal_type):'',r.budget_signal?('💰 '+esc(r.budget_signal)):'',r.region?esc(r.region):''].filter(Boolean).join(' · ')+'</div>'+
              (r.source_url?'<div style="font-size:11px;margin-top:3px"><a href="'+esc(r.source_url)+'" target="_blank" rel="noopener" style="color:var(--blue,#235FA6)">source: '+esc(r.source_name||r.source_url)+' ↗</a></div>':'')+
            '</div>'+
            '<div style="display:flex;gap:6px;flex-wrap:wrap">'+act+'</div>'+
          '</div>'+pipeRow+matchRow+'</div>';
      }).join('')+'</div>';
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadDealIntel failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load intelligence data.');
  }
}
window.diToggleAdd=function(){var f=document.getElementById('di-addform');if(f){f.style.display=(f.style.display==='none'?'block':'none');}};
window.diAdd=async function(){
  function gv(id){var el=document.getElementById(id);return el?(el.value||'').trim():'';}
  var err=document.getElementById('di-add-err'); if(err) err.textContent='';
  var company=gv('di-f-company'),title=gv('di-f-title');
  if(company.length<2||title.length<3){ if(err) err.textContent='Company and signal title are required.'; return; }
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('deal_intel_signals').insert({
      company_name:company, signal_title:title, signal_summary:gv('di-f-summary'),
      sector:gv('di-f-sector'), company_size:gv('di-f-size'), signal_type:gv('di-f-type'),
      ai_intent:gv('di-f-intent')||'medium', budget_signal:gv('di-f-budget'),
      region:gv('di-f-region'), source_url:gv('di-f-source'), source_name:gv('di-f-sourcename'),
      status:'new'
    });
    if(r.error) throw r.error;
    loadDealIntel(document.getElementById('apanel'));
  }catch(e){ if(err) err.textContent=(e&&e.message)||'Could not save.'; else alert('Could not save: '+((e&&e.message)||'error')); }
};
window.diMatch=async function(signalId){
  var sel=document.getElementById('di-vsel-'+signalId); if(!sel||!sel.value) return;
  var v=(window.__diVendors||{})[sel.value]||{};
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('deal_intel_matches').insert({
      signal_id:signalId, signup_id:sel.value,
      vendor_name:(v.org_name||v.full_name||''), vendor_email:(v.email||''), status:'suggested'
    });
    if(r.error) throw r.error;
    loadDealIntel(document.getElementById('apanel'));
  }catch(e){ alert('Could not link vendor: '+((e&&e.message)||'error')); }
};
window.diUnmatch=async function(matchId){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('deal_intel_matches').delete().eq('id',matchId);
    if(r.error) throw r.error;
    loadDealIntel(document.getElementById('apanel'));
  }catch(e){ alert('Could not remove match: '+((e&&e.message)||'error')); }
};
window.diStage=async function(id,stage){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('deal_intel_signals').update({pipeline_stage:stage,stage_changed_at:new Date().toISOString()}).eq('id',id);
    if(r.error) throw r.error;
    loadDealIntel(document.getElementById('apanel'));
  }catch(e){ alert('Could not update stage: '+((e&&e.message)||'error')); }
};
window.diSaveMeta=async function(id){
  function gv(x){var el=document.getElementById(x);return el?(el.value||'').trim():'';}
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('deal_intel_signals').update({
      owner:gv('di-owner-'+id)||null,
      next_action:gv('di-na-'+id)||null,
      next_action_date:gv('di-nad-'+id)||null
    }).eq('id',id);
    if(r.error) throw r.error;
    loadDealIntel(document.getElementById('apanel'));
  }catch(e){ alert('Could not save: '+((e&&e.message)||'error')); }
};
window.diDecide=async function(id,status){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('deal_intel_signals').update({status:status}).eq('id',id);
    if(r.error) throw r.error;
    loadDealIntel(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
window.diDraft=function(matchId){
  var m=(window.__diMatches||{})[matchId]; if(!m){ alert('Match not found. Reload the tab.'); return; }
  var s=(window.__diSignals||{})[m.signal_id]||{};
  var vendor=(m.vendor_name||'').trim();
  var greet=vendor?vendor.split(' ')[0]:'there';
  var company=s.company_name||'a large company';
  var sector=s.sector?(' on the '+s.sector+' side'):'';
  var subject='A buyer for you — '+company;
  var body='Hi '+greet+',\n\n'+
    'Quick one. '+company+' looks like it has real budget and intent right now'+sector+': '+(s.signal_title||'an active AI initiative')+'.\n\n'+
    'It lines up closely with what you do. If it is useful, I can put you in front of the right people there.\n\n'+
    'Worth a short call this week?\n\n'+
    '— Anatoliy\nPegasus Capital Network';
  window.__diDraftCtx={signalId:m.signal_id, email:(m.vendor_email||'')};
  var old=document.getElementById('di-draft-ov'); if(old) old.remove();
  var ov=document.createElement('div'); ov.id='di-draft-ov';
  ov.setAttribute('style','position:fixed;inset:0;background:rgba(5,8,13,.6);z-index:9600;display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto');
  var box=document.createElement('div');
  box.setAttribute('style','background:var(--bg,#0f1824);border:1px solid var(--line,#2a3647);border-radius:10px;max-width:620px;width:100%;padding:22px 22px 18px;box-shadow:0 20px 60px rgba(0,0,0,.5)');
  var head=document.createElement('div');
  head.setAttribute('style','display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px');
  head.innerHTML='<div style="font-family:var(--serif,serif);font-size:19px;color:var(--text)">Intro email draft</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">to '+(m.vendor_email?diEsc(m.vendor_email):'no email on file')+'</div>';
  box.appendChild(head);
  var note=document.createElement('div');
  note.setAttribute('style','font-size:11.5px;color:var(--text3);margin-bottom:12px');
  note.textContent='Draft only. Edit it, then copy or open it in your email. Nothing is sent automatically.';
  box.appendChild(note);
  var subL=document.createElement('label'); subL.setAttribute('style','display:block;font-size:10.5px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin-bottom:5px'); subL.textContent='Subject';
  var subI=document.createElement('input'); subI.id='di-draft-sub'; subI.value=subject; subI.setAttribute('style','width:100%;padding:9px 11px;margin-bottom:12px;background:var(--bg2,#0a0f17);border:1px solid var(--line,#2a3647);color:var(--text,#f3efe6);border-radius:4px;font-size:13px');
  box.appendChild(subL); box.appendChild(subI);
  var bodL=document.createElement('label'); bodL.setAttribute('style','display:block;font-size:10.5px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin-bottom:5px'); bodL.textContent='Body';
  var bodT=document.createElement('textarea'); bodT.id='di-draft-body'; bodT.value=body; bodT.setAttribute('style','width:100%;min-height:200px;padding:11px;background:var(--bg2,#0a0f17);border:1px solid var(--line,#2a3647);color:var(--text,#f3efe6);border-radius:4px;font-size:13px;line-height:1.6;font-family:var(--sans,sans-serif)');
  box.appendChild(bodL); box.appendChild(bodT);
  var btns=document.createElement('div'); btns.setAttribute('style','display:flex;gap:8px;flex-wrap:wrap;margin-top:14px');
  btns.innerHTML='<button class="btn btn-pri btn-sm" onclick="diDraftCopy()">Copy</button>'+
    '<button class="btn btn-ghost btn-sm" onclick="diDraftSend()">Open in email</button>'+
    '<button class="btn btn-ghost btn-sm" onclick="diDraftPitched()">Mark as pitched</button>'+
    '<button class="btn btn-ghost btn-sm" style="margin-left:auto" onclick="diDraftClose()">Close</button>';
  box.appendChild(btns);
  ov.appendChild(box);
  ov.addEventListener('click',function(ev){ if(ev.target===ov) diDraftClose(); });
  document.body.appendChild(ov);
};
window.diDraftClose=function(){ var o=document.getElementById('di-draft-ov'); if(o) o.remove(); };
window.diDraftVals=function(){ return { sub:(document.getElementById('di-draft-sub')||{}).value||'', body:(document.getElementById('di-draft-body')||{}).value||'' }; };
window.diDraftCopy=function(){
  var v=diDraftVals(); var txt=v.sub+'\n\n'+v.body;
  if(navigator.clipboard&&navigator.clipboard.writeText){ navigator.clipboard.writeText(txt).then(function(){alert('Copied. Paste it into your email.');},function(){window.prompt('Copy this:',txt);}); }
  else { window.prompt('Copy this:',txt); }
};
window.diDraftSend=function(){
  var v=diDraftVals(); var ctx=window.__diDraftCtx||{};
  var to=ctx.email||'';
  var url='mailto:'+encodeURIComponent(to)+'?subject='+encodeURIComponent(v.sub)+'&body='+encodeURIComponent(v.body);
  window.open(url,'_blank');
};
window.diDraftPitched=async function(){
  var ctx=window.__diDraftCtx||{};
  if(!ctx.signalId){ diDraftClose(); return; }
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('deal_intel_signals').update({pipeline_stage:'pitched',stage_changed_at:new Date().toISOString()}).eq('id',ctx.signalId);
    if(r.error) throw r.error;
    diDraftClose();
    loadDealIntel(document.getElementById('apanel'));
  }catch(e){ alert('Could not update stage: '+((e&&e.message)||'error')); }
};
var INV_STAGES=['target','contacted','interested','joined','passed'];
var INV_STAGE_COLOR={'target':'var(--text3)','contacted':'var(--amber)','interested':'var(--blue,#235FA6)','joined':'var(--green)','passed':'var(--red,#c0392b)'};
var INV_TIER_COLOR={'specialist':'var(--green)','marquee':'var(--amber)','angel':'var(--violet,#8b7bd8)'};
async function loadInvestors(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading investors…</div>';
  var esc=diEsc;
  try{
    var c=await window.PegSB.ready;
    var res=await c.from('ai_investors').select('id,name,firm,investor_type,focus,stage,check_size,location,website,tier,angle,status,owner,next_action,next_action_date,source_url,source_name,created_at').order('created_at',{ascending:true}).limit(500);
    if(res.error) throw res.error;
    var rows=res.data||[];
    window.__invRows={}; rows.forEach(function(r){window.__invRows[r.id]=r;});
    function cnt(st){return rows.filter(function(r){return (r.status||'target')===st;}).length;}

    var html='<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+rows.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">INVESTORS</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--amber)">'+cnt('contacted')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">CONTACTED</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--blue,#235FA6)">'+cnt('interested')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">INTERESTED</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--green)">'+cnt('joined')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">JOINED</div></div>'+
    '</div>'+
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 14px">'+
      '<div style="font-size:11.5px;color:var(--text3);max-width:62ch">Curated AI investors to bring into Pegasus AI. Work each one: contact, draft an intro, move the status. Angle = how to approach.</div>'+
      '<button class="btn btn-pri btn-sm" onclick="invToggleAdd()">+ Add investor</button>'+
    '</div>';

    html+='<div id="iv-addform" style="display:none;margin-bottom:16px" class="card"><div style="padding:16px 18px">'+
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">'+
        '<input id="iv-f-name" placeholder="Name *" style="padding:8px 10px">'+
        '<input id="iv-f-firm" placeholder="Firm" style="padding:8px 10px">'+
        '<input id="iv-f-type" placeholder="Type (vc_specialist / vc_marquee / angel)" style="padding:8px 10px">'+
        '<input id="iv-f-focus" placeholder="Focus" style="padding:8px 10px">'+
        '<input id="iv-f-stage" placeholder="Stage" style="padding:8px 10px">'+
        '<input id="iv-f-check" placeholder="Check size" style="padding:8px 10px">'+
        '<input id="iv-f-loc" placeholder="Location" style="padding:8px 10px">'+
        '<input id="iv-f-web" placeholder="Website" style="padding:8px 10px">'+
        '<select id="iv-f-tier" style="padding:8px 10px"><option value="specialist">specialist</option><option value="marquee">marquee</option><option value="angel">angel</option></select>'+
      '</div>'+
      '<textarea id="iv-f-angle" placeholder="Angle — how to approach, which of our startups fits" style="width:100%;margin-top:10px;padding:8px 10px;min-height:52px"></textarea>'+
      '<div id="iv-add-err" style="color:var(--red,#c0392b);font-size:12px;margin-top:8px"></div>'+
      '<div style="margin-top:10px"><button class="btn btn-pri btn-sm" onclick="invAdd()">Save investor</button> <button class="btn btn-ghost btn-sm" onclick="invToggleAdd()">Cancel</button></div>'+
    '</div></div>';

    if(!rows.length){ html+=adminEmpty('💰','No investors yet','Add AI investors to work, or let the list seed them.'); }
    else{
      html+='<div id="iv-list">'+rows.map(function(r){
        var status=r.status||'target';
        var sc=INV_STAGE_COLOR[status]||'var(--text3)';
        var tc=INV_TIER_COLOR[r.tier]||'var(--text3)';
        var stageOpts=INV_STAGES.map(function(s){return '<option value="'+s+'"'+(s===status?' selected':'')+'>'+s+'</option>';}).join('');
        var naDate=r.next_action_date?esc(r.next_action_date):'';
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-weight:600;color:var(--text);font-size:14px">'+esc(r.name)+(r.firm&&r.firm!==r.name?(' <span style="font-weight:400;color:var(--text2);font-size:12.5px">'+esc(r.firm)+'</span>'):'')+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+tc+'">· '+esc(r.tier||'')+'</span> <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+sc+'">· '+esc(status)+'</span></div>'+
              (r.focus?'<div style="font-size:12.5px;color:var(--text2);margin-top:4px">'+esc(r.focus)+'</div>':'')+
              '<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+[r.stage?esc(r.stage):'',r.check_size?('💵 '+esc(r.check_size)):'',r.location?esc(r.location):''].filter(Boolean).join(' · ')+'</div>'+
              (r.angle?'<div style="font-size:11.5px;color:var(--text2);margin-top:4px"><span style="color:var(--text3)">angle:</span> '+esc(r.angle)+'</div>':'')+
              (r.website?'<div style="font-size:11px;margin-top:3px"><a href="'+esc(r.website)+'" target="_blank" rel="noopener" style="color:var(--blue,#235FA6)">'+esc(r.website.replace(/^https?:\/\//,''))+' ↗</a></div>':'')+
            '</div>'+
            '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-pri btn-sm" onclick="invDraft(\''+r.id+'\')">✉ draft</button></div>'+
          '</div>'+
          '<div style="margin-top:10px;border-top:1px solid var(--line,#2224);padding-top:9px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">'+
            '<select id="iv-stage-'+r.id+'" onchange="invStage(\''+r.id+'\',this.value)" style="padding:6px 8px;font-size:12px">'+stageOpts+'</select>'+
            '<input id="iv-owner-'+r.id+'" value="'+esc(r.owner||'')+'" placeholder="Owner" style="padding:6px 8px;font-size:12px;max-width:120px">'+
            '<input id="iv-na-'+r.id+'" value="'+esc(r.next_action||'')+'" placeholder="Next action" style="padding:6px 8px;font-size:12px;flex:1;min-width:150px">'+
            '<input id="iv-nad-'+r.id+'" type="date" value="'+naDate+'" style="padding:6px 8px;font-size:12px">'+
            '<button class="btn btn-ghost btn-sm" onclick="invSaveMeta(\''+r.id+'\')">Save</button>'+
          '</div>'+
        '</div>';
      }).join('')+'</div>';
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadInvestors failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load investors.');
  }
}
window.invToggleAdd=function(){var f=document.getElementById('iv-addform');if(f){f.style.display=(f.style.display==='none'?'block':'none');}};
window.invAdd=async function(){
  function gv(x){var el=document.getElementById(x);return el?(el.value||'').trim():'';}
  var err=document.getElementById('iv-add-err'); if(err) err.textContent='';
  var name=gv('iv-f-name'); if(name.length<2){ if(err) err.textContent='Name is required.'; return; }
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('ai_investors').insert({
      name:name, firm:gv('iv-f-firm'), investor_type:gv('iv-f-type'), focus:gv('iv-f-focus'),
      stage:gv('iv-f-stage'), check_size:gv('iv-f-check'), location:gv('iv-f-loc'),
      website:gv('iv-f-web'), tier:gv('iv-f-tier')||'specialist', angle:gv('iv-f-angle'), status:'target'
    });
    if(r.error) throw r.error;
    loadInvestors(document.getElementById('apanel'));
  }catch(e){ if(err) err.textContent=(e&&e.message)||'Could not save.'; else alert('Could not save: '+((e&&e.message)||'error')); }
};
window.invStage=async function(id,status){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('ai_investors').update({status:status}).eq('id',id);
    if(r.error) throw r.error;
    loadInvestors(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
window.invSaveMeta=async function(id){
  function gv(x){var el=document.getElementById(x);return el?(el.value||'').trim():'';}
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('ai_investors').update({ owner:gv('iv-owner-'+id)||null, next_action:gv('iv-na-'+id)||null, next_action_date:gv('iv-nad-'+id)||null }).eq('id',id);
    if(r.error) throw r.error;
    loadInvestors(document.getElementById('apanel'));
  }catch(e){ alert('Could not save: '+((e&&e.message)||'error')); }
};
window.invDraft=function(id){
  var r=(window.__invRows||{})[id]; if(!r){ alert('Investor not found. Reload the tab.'); return; }
  var first=(r.name||'').split(' ')[0]||'there';
  var subject='Curated AI dealflow — Pegasus';
  var body='Hi '+first+',\n\n'+
    'I run Pegasus, a network on the applied-AI side. We vet early AI startups and, through our intelligence layer, we also see where large companies are actively spending on AI right now.\n\n'+
    'Given your focus'+(r.focus?(' on '+r.focus):'')+', I think a few of them are a real fit. No blast — I would send you only the ones that match your thesis.\n\n'+
    'Open to me sending one or two to look at?\n\n'+
    '— Anatoliy\nPegasus Capital Network';
  window.__invDraftId=id; window.__diDraftCtx={signalId:null,email:''};
  var old=document.getElementById('di-draft-ov'); if(old) old.remove();
  var ov=document.createElement('div'); ov.id='di-draft-ov';
  ov.setAttribute('style','position:fixed;inset:0;background:rgba(5,8,13,.6);z-index:9600;display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto');
  var box=document.createElement('div');
  box.setAttribute('style','background:var(--bg,#0f1824);border:1px solid var(--line,#2a3647);border-radius:10px;max-width:620px;width:100%;padding:22px 22px 18px;box-shadow:0 20px 60px rgba(0,0,0,.5)');
  var head=document.createElement('div'); head.setAttribute('style','display:flex;justify-content:space-between;align-items:baseline;margin-bottom:12px');
  head.innerHTML='<div style="font-family:var(--serif,serif);font-size:19px;color:var(--text)">Investor outreach draft</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">'+diEsc(r.name)+'</div>';
  box.appendChild(head);
  var note=document.createElement('div'); note.setAttribute('style','font-size:11.5px;color:var(--text3);margin-bottom:12px');
  note.textContent='Draft only. Edit, then copy and send it your own way (most funds have a form or a warm-intro path). Nothing is sent automatically.';
  box.appendChild(note);
  var subL=document.createElement('label'); subL.setAttribute('style','display:block;font-size:10.5px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin-bottom:5px'); subL.textContent='Subject';
  var subI=document.createElement('input'); subI.id='di-draft-sub'; subI.value=subject; subI.setAttribute('style','width:100%;padding:9px 11px;margin-bottom:12px;background:var(--bg2,#0a0f17);border:1px solid var(--line,#2a3647);color:var(--text,#f3efe6);border-radius:4px;font-size:13px');
  box.appendChild(subL); box.appendChild(subI);
  var bodL=document.createElement('label'); bodL.setAttribute('style','display:block;font-size:10.5px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin-bottom:5px'); bodL.textContent='Body';
  var bodT=document.createElement('textarea'); bodT.id='di-draft-body'; bodT.value=body; bodT.setAttribute('style','width:100%;min-height:210px;padding:11px;background:var(--bg2,#0a0f17);border:1px solid var(--line,#2a3647);color:var(--text,#f3efe6);border-radius:4px;font-size:13px;line-height:1.6;font-family:var(--sans,sans-serif)');
  box.appendChild(bodL); box.appendChild(bodT);
  var btns=document.createElement('div'); btns.setAttribute('style','display:flex;gap:8px;flex-wrap:wrap;margin-top:14px');
  btns.innerHTML='<button class="btn btn-pri btn-sm" onclick="diDraftCopy()">Copy</button>'+
    '<button class="btn btn-ghost btn-sm" onclick="diDraftSend()">Open in email</button>'+
    '<button class="btn btn-ghost btn-sm" onclick="invDraftContacted()">Mark as contacted</button>'+
    '<button class="btn btn-ghost btn-sm" style="margin-left:auto" onclick="diDraftClose()">Close</button>';
  box.appendChild(btns);
  ov.appendChild(box);
  ov.addEventListener('click',function(ev){ if(ev.target===ov) diDraftClose(); });
  document.body.appendChild(ov);
};
window.invDraftContacted=async function(){
  var id=window.__invDraftId; if(!id){ diDraftClose(); return; }
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('ai_investors').update({status:'contacted'}).eq('id',id);
    if(r.error) throw r.error;
    diDraftClose();
    loadInvestors(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
/* ===== AI Companies (ai_startups) ===== */
var AS_STAGE_COLOR={'listed':'var(--green)','archived':'var(--text3)','draft':'var(--amber)'};
async function loadAiStartups(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading AI companies…</div>';
  var esc=diEsc;
  try{
    var c=await window.PegSB.ready;
    var res=await c.from('ai_startups').select('id,name,one_liner,sector,stage,location,website,contact_email,source,status,tags,created_at').order('created_at',{ascending:true}).limit(1000);
    if(res.error) throw res.error;
    var rows=res.data||[];
    function cnt(st){return rows.filter(function(r){return (r.status||'listed')===st;}).length;}
    var listed=cnt('listed');
    var html='<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+rows.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">COMPANIES</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--green)">'+listed+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">LIVE IN DIRECTORY</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--text3)">'+cnt('archived')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">ARCHIVED</div></div>'+
    '</div>'+
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 14px">'+
      '<div style="font-size:11.5px;color:var(--text3);max-width:62ch">AI companies shown in the public Directory (teaser only — contacts stay private). Listed = visible to visitors. Archived = hidden. The weekly auto-fill adds fresh ones here.</div>'+
      '<button class="btn btn-pri btn-sm" onclick="asToggleAdd()">+ Add company</button>'+
    '</div>';

    html+='<div id="as-addform" style="display:none;margin-bottom:16px" class="card"><div style="padding:16px 18px">'+
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">'+
        '<input id="as-f-name" placeholder="Name *" style="padding:8px 10px">'+
        '<input id="as-f-sector" placeholder="Sector" style="padding:8px 10px">'+
        '<input id="as-f-stage" placeholder="Stage (seed / series A …)" style="padding:8px 10px">'+
        '<input id="as-f-loc" placeholder="Location" style="padding:8px 10px">'+
        '<input id="as-f-web" placeholder="Website" style="padding:8px 10px">'+
        '<input id="as-f-email" placeholder="Contact email (private)" style="padding:8px 10px">'+
      '</div>'+
      '<textarea id="as-f-one" placeholder="One-liner — what they do" style="width:100%;margin-top:10px;padding:8px 10px;min-height:52px"></textarea>'+
      '<div id="as-add-err" style="color:var(--red,#c0392b);font-size:12px;margin-top:8px"></div>'+
      '<div style="margin-top:10px"><button class="btn btn-pri btn-sm" onclick="asAdd()">Save company</button> <button class="btn btn-ghost btn-sm" onclick="asToggleAdd()">Cancel</button></div>'+
    '</div></div>';

    if(!rows.length){ html+=adminEmpty('🤖','No AI companies yet','Add one, or let the weekly auto-fill seed the directory.'); }
    else{
      html+='<div id="as-list">'+rows.map(function(r){
        var status=r.status||'listed';
        var sc=AS_STAGE_COLOR[status]||'var(--text3)';
        var meta=[r.sector?esc(r.sector):'',r.stage?esc(r.stage):'',r.location?esc(r.location):''].filter(Boolean).join(' · ');
        var isListed=(status==='listed');
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-weight:600;color:var(--text);font-size:14px">'+esc(r.name)+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+sc+'">· '+esc(status)+'</span></div>'+
              (r.one_liner?'<div style="font-size:12.5px;color:var(--text2);margin-top:4px">'+esc(r.one_liner)+'</div>':'')+
              (meta?'<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+meta+'</div>':'')+
              (r.contact_email?'<div style="font-size:11px;color:var(--text3);margin-top:3px">✉ '+esc(r.contact_email)+' <span style="color:var(--text3)">(private)</span></div>':'')+
              (r.website?'<div style="font-size:11px;margin-top:3px"><a href="'+esc(r.website)+'" target="_blank" rel="noopener" style="color:var(--blue,#235FA6)">'+esc(r.website.replace(/^https?:\/\//,''))+' ↗</a></div>':'')+
              (r.source?'<div style="font-size:10px;color:var(--text3);margin-top:3px;font-family:var(--mono)">src: '+esc(r.source)+'</div>':'')+
            '</div>'+
            '<div style="display:flex;gap:6px;flex-wrap:wrap">'+
              (isListed
                ? '<button class="btn btn-ghost btn-sm" onclick="asStatus(\''+r.id+'\',\'archived\')">Archive</button>'
                : '<button class="btn btn-pri btn-sm" onclick="asStatus(\''+r.id+'\',\'listed\')">Publish</button>')+
            '</div>'+
          '</div>'+
        '</div>';
      }).join('')+'</div>';
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadAiStartups failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load AI companies.');
  }
}
window.asToggleAdd=function(){var f=document.getElementById('as-addform');if(f){f.style.display=(f.style.display==='none'?'block':'none');}};
window.asAdd=async function(){
  function gv(x){var el=document.getElementById(x);return el?(el.value||'').trim():'';}
  var err=document.getElementById('as-add-err'); if(err) err.textContent='';
  var name=gv('as-f-name'); if(name.length<2){ if(err) err.textContent='Name is required.'; return; }
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('ai_startups').insert({
      name:name, one_liner:gv('as-f-one'), sector:gv('as-f-sector'), stage:gv('as-f-stage'),
      location:gv('as-f-loc'), website:gv('as-f-web'), contact_email:gv('as-f-email'),
      source:'admin', status:'listed'
    });
    if(r.error) throw r.error;
    loadAiStartups(document.getElementById('apanel'));
  }catch(e){ if(err) err.textContent=(e&&e.message)||'Could not save.'; else alert('Could not save: '+((e&&e.message)||'error')); }
};
window.asStatus=async function(id,status){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('ai_startups').update({status:status}).eq('id',id);
    if(r.error) throw r.error;
    loadAiStartups(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};

/* ===== Intro Requests (ai_intro_requests) ===== */
var IR_STAGES=['new','reviewing','intro_made','closed'];
var IR_STAGE_COLOR={'new':'var(--green)','reviewing':'var(--amber)','intro_made':'var(--blue,#235FA6)','closed':'var(--text3)'};
async function loadIntroRequests(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading intro requests…</div>';
  var esc=diEsc;
  try{
    var c=await window.PegSB.ready;
    var res=await c.from('ai_intro_requests').select('id,requester_name,requester_email,requester_org,requester_side,target_type,target_id,target_name,message,status,created_at').order('created_at',{ascending:false}).limit(1000);
    if(res.error) throw res.error;
    var rows=res.data||[];
    function cnt(st){return rows.filter(function(r){return (r.status||'new')===st;}).length;}
    var html='<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--green)">'+cnt('new')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">NEW</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--amber)">'+cnt('reviewing')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">REVIEWING</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--blue,#235FA6)">'+cnt('intro_made')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">INTRO MADE</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+rows.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">TOTAL</div></div>'+
    '</div>'+
    '<div style="font-size:11.5px;color:var(--text3);max-width:70ch;margin:0 0 14px">Someone asked to meet a company or an investor in the directory. You hold both sides’ contacts — reach out, make the intro, then move the status. This is how Pegasus stays in the middle of every connection.</div>';

    if(!rows.length){ html+=adminEmpty('🤝','No intro requests yet','When a visitor requests an introduction from the AI Directory, it lands here for you to broker.'); }
    else{
      html+='<div id="ir-list">'+rows.map(function(r){
        var status=r.status||'new';
        var sc=IR_STAGE_COLOR[status]||'var(--text3)';
        var tt=(r.target_type==='investor')?'investor':'company';
        var side=r.requester_side?esc(r.requester_side):'';
        var stageOpts=IR_STAGES.map(function(s){return '<option value="'+s+'"'+(s===status?' selected':'')+'>'+s+'</option>';}).join('');
        var mailBody='Hi '+((r.requester_name||'there').split(' ')[0])+',%0D%0A%0D%0AThanks for your interest through Pegasus. ';
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-size:13.5px;color:var(--text)"><span style="font-weight:600">'+esc(r.requester_name||'Someone')+'</span>'+(r.requester_org?(' <span style="color:var(--text2);font-size:12.5px">· '+esc(r.requester_org)+'</span>'):'')+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+sc+'">· '+esc(status)+'</span></div>'+
              '<div style="font-size:12.5px;color:var(--text2);margin-top:5px">wants an intro to <span style="font-weight:600;color:var(--text)">'+esc(r.target_name||'—')+'</span> <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:var(--text3)">· '+tt+'</span></div>'+
              '<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+(r.requester_email?('<a href="mailto:'+esc(r.requester_email)+'?subject=Pegasus%20intro&body='+mailBody+'" style="color:var(--blue,#235FA6)">'+esc(r.requester_email)+'</a>'):'no email')+(side?(' · as '+side):'')+'</div>'+
              (r.message?'<div style="font-size:12px;color:var(--text2);margin-top:8px;padding:9px 11px;background:var(--bg2);border-radius:8px">'+esc(r.message)+'</div>':'')+
              '<div style="font-size:10px;color:var(--text3);margin-top:6px;font-family:var(--mono)">'+(r.created_at?esc(String(r.created_at).slice(0,10)):'')+'</div>'+
            '</div>'+
          '</div>'+
          '<div style="margin-top:10px;border-top:1px solid var(--line,#2224);padding-top:9px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">'+
            '<select id="ir-stage-'+r.id+'" onchange="irStage(\''+r.id+'\',this.value)" style="padding:6px 8px;font-size:12px">'+stageOpts+'</select>'+
            (r.requester_email?'<a class="btn btn-pri btn-sm" href="mailto:'+esc(r.requester_email)+'?subject=Pegasus%20intro&body='+mailBody+'">✉ Reply</a>':'')+
          '</div>'+
        '</div>';
      }).join('')+'</div>';
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadIntroRequests failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load intro requests.');
  }
}
window.irStage=async function(id,status){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('ai_intro_requests').update({status:status}).eq('id',id);
    if(r.error) throw r.error;
    loadIntroRequests(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};

/* ===== Funding requests (funding_requests) ===== */
var FR_STAGES=['new','reviewing','shortlisted','sent','funded','passed'];
var FR_STAGE_COLOR={'new':'var(--green)','reviewing':'var(--amber)','shortlisted':'var(--blue,#235FA6)','sent':'var(--violet,#8b7bd8)','funded':'var(--green)','passed':'var(--text3)'};
async function loadFunding(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading funding applications…</div>';
  var esc=diEsc;
  try{
    var c=await window.PegSB.ready;
    var res=await c.from('funding_requests').select('id,company_name,website,sector,stage,raising_amount,deck_url,one_liner,traction,location,contact_name,contact_email,contact_phone,status,member_visible,owner,next_action,next_action_date,notes,created_at').order('created_at',{ascending:false}).limit(1000);
    if(res.error) throw res.error;
    var rows=res.data||[];
    function cnt(st){return rows.filter(function(r){return (r.status||'new')===st;}).length;}
    var html='<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--green)">'+cnt('new')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">NEW</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--amber)">'+cnt('reviewing')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">REVIEWING</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--blue,#235FA6)">'+cnt('shortlisted')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">SHORTLISTED</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+rows.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">TOTAL</div></div>'+
    '</div>'+
    '<div style="font-size:11.5px;color:var(--text3);max-width:72ch;margin:0 0 14px">AI companies that applied for funding through /apply-for-funding.html. Work them: review, shortlist the strong ones, then package the shortlist into a dealflow digest for the investor list. Contacts here are private to you.</div>';

    if(!rows.length){ html+=adminEmpty('💸','No applications yet','When a founder submits the funding form, it lands here. Drive traffic to /apply-for-funding.html from outreach and the AI pages.'); }
    else{
      html+='<div id="fr-list">'+rows.map(function(r){
        var status=r.status||'new';
        var sc=FR_STAGE_COLOR[status]||'var(--text3)';
        var stageOpts=FR_STAGES.map(function(s){return '<option value="'+s+'"'+(s===status?' selected':'')+'>'+s+'</option>';}).join('');
        var meta=[r.sector?esc(r.sector):'',r.stage?esc(r.stage):'',r.raising_amount?('raising '+esc(r.raising_amount)):'',r.location?esc(r.location):''].filter(Boolean).join(' · ');
        var mb='Hi '+((r.contact_name||'there').split(' ')[0])+',%0D%0A%0D%0AThanks for applying to Pegasus. ';
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-weight:600;color:var(--text);font-size:14.5px">'+esc(r.company_name)+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+sc+'">· '+esc(status)+'</span></div>'+
              (r.one_liner?'<div style="font-size:12.5px;color:var(--text2);margin-top:4px">'+esc(r.one_liner)+'</div>':'')+
              (meta?'<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+meta+'</div>':'')+
              (r.traction?'<div style="font-size:12px;color:var(--text2);margin-top:8px;padding:9px 11px;background:var(--bg2);border-radius:8px"><span style="color:var(--text3)">traction:</span> '+esc(r.traction)+'</div>':'')+
              '<div style="font-size:11.5px;color:var(--text3);margin-top:7px">'+esc(r.contact_name||'')+' · <a href="mailto:'+esc(r.contact_email)+'?subject=Pegasus%20—%20your%20raise&body='+mb+'" style="color:var(--blue,#235FA6)">'+esc(r.contact_email)+'</a>'+(r.contact_phone?(' · '+esc(r.contact_phone)):'')+'</div>'+
              '<div style="font-size:11px;margin-top:4px;display:flex;gap:12px;flex-wrap:wrap">'+
                (r.website?'<a href="'+esc(r.website)+'" target="_blank" rel="noopener" style="color:var(--blue,#235FA6)">site ↗</a>':'')+
                (r.deck_url?'<a href="'+esc(r.deck_url)+'" target="_blank" rel="noopener" style="color:var(--gold)">deck ↗</a>':'')+
                '<span style="color:var(--text3);font-family:var(--mono)">'+(r.created_at?esc(String(r.created_at).slice(0,10)):'')+'</span>'+
              '</div>'+
            '</div>'+
            (r.contact_email?'<a class="btn btn-pri btn-sm" href="mailto:'+esc(r.contact_email)+'?subject=Pegasus%20—%20your%20raise&body='+mb+'">✉ Reply</a>':'')+
          '</div>'+
          '<div style="margin-top:10px;border-top:1px solid var(--line,#2224);padding-top:9px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">'+
            '<select id="fr-stage-'+r.id+'" onchange="frStage(\''+r.id+'\',this.value)" style="padding:6px 8px;font-size:12px">'+stageOpts+'</select>'+
            '<input id="fr-owner-'+r.id+'" value="'+esc(r.owner||'')+'" placeholder="Owner" style="padding:6px 8px;font-size:12px;max-width:110px">'+
            '<input id="fr-na-'+r.id+'" value="'+esc(r.next_action||'')+'" placeholder="Next action" style="padding:6px 8px;font-size:12px;flex:1;min-width:140px">'+
            '<input id="fr-nad-'+r.id+'" type="date" value="'+(r.next_action_date?esc(r.next_action_date):'')+'" style="padding:6px 8px;font-size:12px">'+
            '<button class="btn btn-ghost btn-sm" onclick="frSaveMeta(\''+r.id+'\')">Save</button>'+
            '<button class="btn '+(r.member_visible?'btn-pri':'btn-ghost')+' btn-sm" onclick="frSeeking(\''+r.id+'\','+(r.member_visible?'false':'true')+')" title="Confirmed current raise — show to members on /seeking-capital">'+(r.member_visible?'✓ In Seeking Capital':'Show in Seeking Capital')+'</button>'+
          '</div>'+
        '</div>';
      }).join('')+'</div>';
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadFunding failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load funding applications.');
  }
}
window.frStage=async function(id,status){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('funding_requests').update({status:status}).eq('id',id);
    if(r.error) throw r.error;
    loadFunding(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
window.frSaveMeta=async function(id){
  function gv(x){var el=document.getElementById(x);return el?(el.value||'').trim():'';}
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('funding_requests').update({ owner:gv('fr-owner-'+id)||null, next_action:gv('fr-na-'+id)||null, next_action_date:gv('fr-nad-'+id)||null }).eq('id',id);
    if(r.error) throw r.error;
    loadFunding(document.getElementById('apanel'));
  }catch(e){ alert('Could not save: '+((e&&e.message)||'error')); }
};
window.frSeeking=async function(id,on){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('funding_requests').update({ member_visible:!!on }).eq('id',id);
    if(r.error) throw r.error;
    loadFunding(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};

/* ===== Investment Matches (ai_matches) — curated pairs with a reason ===== */
async function loadInvMatches(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading matches…</div>';
  var esc=function(x){return (x==null?'':String(x)).replace(/[&<>"]/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch];});};
  try{
    var c=await window.PegSB.ready;
    var mRes=await c.from('ai_matches').select('*').order('sort',{ascending:true}).order('created_at',{ascending:false}).limit(300);
    if(mRes.error) throw mRes.error;
    var rows=mRes.data||[];
    window.__imRows=rows;
    var pub=rows.filter(function(r){return r.status==='published';}).length;
    var html='<div style="font-size:11.5px;color:var(--text3);max-width:78ch;margin:0 0 14px">Curated introductions shown publicly on <b>/investment-matches</b>. Pair a company that is raising with an investor whose thesis fits, and write <b>why they should meet</b>. Names stay masked publicly until <b>both</b> sides consent. Publish to make a match visible.</div>'+
      '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px">'+
        '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+rows.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">TOTAL</div></div>'+
        '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--green)">'+pub+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">PUBLISHED</div></div>'+
      '</div>';
    // create form
    html+='<div class="card" style="padding:16px 18px;margin-bottom:18px">'+
      '<div style="font-weight:600;font-size:14px;margin-bottom:10px">New match</div>'+
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">'+
        '<input id="im-co" placeholder="Company name *" style="padding:8px 10px;font-size:13px">'+
        '<input id="im-cosec" placeholder="Company sector (e.g. applied AI, health)" style="padding:8px 10px;font-size:13px">'+
        '<input id="im-inv" placeholder="Investor name *" style="padding:8px 10px;font-size:13px">'+
        '<input id="im-invf" placeholder="Investor firm" style="padding:8px 10px;font-size:13px">'+
      '</div>'+
      '<textarea id="im-why" placeholder="Why they should meet * — the specific fit: stage, check size, thesis, traction. Not just same sector." style="width:100%;margin-top:8px;padding:8px 10px;font-size:13px;min-height:64px"></textarea>'+
      '<div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap">'+
        '<label style="font-size:12px;color:var(--text2);display:flex;gap:5px;align-items:center"><input type="checkbox" id="im-cc"> company consented</label>'+
        '<label style="font-size:12px;color:var(--text2);display:flex;gap:5px;align-items:center"><input type="checkbox" id="im-ic"> investor consented</label>'+
        '<input id="im-sort" type="number" value="0" title="Sort (lower first)" style="width:70px;padding:6px 8px;font-size:12px">'+
        '<button class="btn btn-pri btn-sm" onclick="imCreate(false)">Save draft</button>'+
        '<button class="btn btn-pri btn-sm" onclick="imCreate(true)">Save &amp; publish</button>'+
      '</div></div>';
    if(!rows.length){ html+=adminEmpty('🤝','No matches yet','Create your first curated introduction above. A match goes up only when there is a real fit worth both sides’ time.'); }
    else{
      html+='<div>'+rows.map(function(m){
        var both=m.company_consent&&m.investor_consent;
        var stc={'draft':'var(--amber)','published':'var(--green)','archived':'var(--text3)'}[m.status]||'var(--text3)';
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-weight:600;color:var(--text);font-size:14px">'+esc(m.company_name)+' <span style="color:var(--text3)">+</span> '+esc(m.investor_firm||m.investor_name)+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+stc+'">· '+esc(m.status)+'</span> '+(both?'<span style="font-size:10px;color:var(--green)">✓ revealed</span>':'<span style="font-size:10px;color:var(--text3)">masked</span>')+'</div>'+
              '<div style="font-size:12.5px;color:var(--text2);margin-top:4px">'+esc(m.rationale)+'</div>'+
            '</div>'+
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">'+
              '<label style="font-size:11px;color:var(--text2);display:flex;gap:4px;align-items:center"><input type="checkbox" '+(m.company_consent?'checked':'')+' onclick="imConsent(\''+m.id+'\',\'company\',this.checked)"> co</label>'+
              '<label style="font-size:11px;color:var(--text2);display:flex;gap:4px;align-items:center"><input type="checkbox" '+(m.investor_consent?'checked':'')+' onclick="imConsent(\''+m.id+'\',\'investor\',this.checked)"> inv</label>'+
              (m.status==='published'?'<button class="btn btn-ghost btn-sm" onclick="imStatus(\''+m.id+'\',\'archived\')">Unpublish</button>':'<button class="btn btn-pri btn-sm" onclick="imStatus(\''+m.id+'\',\'published\')">Publish</button>')+
              '<button class="btn btn-ghost btn-sm" onclick="imDelete(\''+m.id+'\')">Delete</button>'+
            '</div>'+
          '</div></div>';
      }).join('')+'</div>';
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadInvMatches failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load matches. Apply the ai_restructure_surfaces migration.');
  }
}
window.imCreate=async function(publish){
  function gv(x){var el=document.getElementById(x);return el?(el.value||'').trim():'';}
  var co=gv('im-co'), inv=gv('im-inv'), why=gv('im-why');
  if(!co||!inv||!why){ alert('Company, investor and the reason are all required.'); return; }
  try{
    var c=await window.PegSB.ready;
    var row={ company_name:co, company_sector:gv('im-cosec')||null, investor_name:inv, investor_firm:gv('im-invf')||null,
      rationale:why, company_consent:document.getElementById('im-cc').checked, investor_consent:document.getElementById('im-ic').checked,
      sort:parseInt(gv('im-sort')||'0',10)||0, status:publish?'published':'draft' };
    var r=await c.from('ai_matches').insert(row);
    if(r.error) throw r.error;
    loadInvMatches(document.getElementById('apanel'));
  }catch(e){ alert('Could not save: '+((e&&e.message)||'error')); }
};
window.imConsent=async function(id,side,val){
  try{ var c=await window.PegSB.ready; var patch={}; patch[side==='company'?'company_consent':'investor_consent']=!!val;
    var r=await c.from('ai_matches').update(patch).eq('id',id); if(r.error) throw r.error; loadInvMatches(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
window.imStatus=async function(id,status){
  try{ var c=await window.PegSB.ready; var r=await c.from('ai_matches').update({status:status}).eq('id',id); if(r.error) throw r.error; loadInvMatches(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
window.imDelete=async function(id){
  if(!confirm('Delete this match? This cannot be undone.')) return;
  try{ var c=await window.PegSB.ready; var r=await c.from('ai_matches').delete().eq('id',id); if(r.error) throw r.error; loadInvMatches(document.getElementById('apanel'));
  }catch(e){ alert('Could not delete: '+((e&&e.message)||'error')); }
};
/* ===== Pegasus Direct Lending (deed of trust) ===== */
var DL_STAGES=['draft','open','funding','funded','closed'];
var DL_STAGE_COLOR={'draft':'var(--text3)','open':'var(--green)','funding':'var(--amber)','funded':'var(--blue,#235FA6)','closed':'var(--text3)'};
function dlNum(v){ if(v==null||v==='') return null; var n=parseFloat(String(v).replace(/[^0-9.\-]/g,'')); return isNaN(n)?null:n; }
function dlMoney(v){ if(v==null) return ''; return '$'+Number(v).toLocaleString('en-US'); }
function dlEcon(r){
  var yrs=(r.term_months?r.term_months/12:null);
  var br=(r.borrower_rate!=null?Number(r.borrower_rate):null);
  var op=(r.origination_points!=null?Number(r.origination_points):null);
  var ip=(r.investor_points!=null?Number(r.investor_points):null);
  var gross=(br!=null&&op!=null&&yrs)?(br+op/yrs):null;
  var net=(br!=null&&ip!=null&&yrs)?(br+ip/yrs):(r.investor_yield!=null?Number(r.investor_yield):null);
  function pct(x){ return x==null?'—':(Math.round(x*100)/100)+'%'; }
  return {gross:gross,net:net,brStr:pct(br),grossStr:pct(gross),netStr:pct(net)};
}
async function loadDirectLending(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading Direct Lending…</div>';
  var esc=diEsc;
  try{
    var c=await window.PegSB.ready;
    var r1=await c.from('dl_deals').select('*').order('created_at',{ascending:false}).limit(500);
    if(r1.error) throw r1.error;
    var r2=await c.from('dl_investor_interest').select('*').order('created_at',{ascending:false}).limit(500);
    var r3=await c.from('dl_borrower_requests').select('*').order('created_at',{ascending:false}).limit(500);
    var deals=r1.data||[], interest=(r2&&r2.data)||[], borrowers=(r3&&r3.data)||[];
    window.__dlDeals={}; deals.forEach(function(d){window.__dlDeals[d.id]=d;});
    function dcnt(st){return deals.filter(function(d){return (d.status||'draft')===st;}).length;}
    var html='<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--green)">'+dcnt('open')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">OPEN DEALS</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+deals.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">TOTAL DEALS</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--blue,#235FA6)">'+interest.filter(function(x){return (x.status||'new')==='new';}).length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">NEW INVESTOR INTEREST</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--amber)">'+borrowers.filter(function(x){return (x.status||'new')==='new';}).length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">NEW BORROWER REQUESTS</div></div>'+
    '</div>'+
    '<div class="banner bn-cancel" style="margin-bottom:12px"><div class="banner-msg">⚠ <span>Loan origination comp flows through the licensed brokerage (West Coast Capital Mortgage, NMLS 2817729 / DRE 01385024). Borrower pays all fees; investor pays none. One investor per trust deed is the clean path; fractionalizing one note across investors triggers DRE multi-lender rules and possible securities review. No guarantee of return; principal at risk. Clear DRE/DFPI before any live deal.</span></div></div>'+
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 12px">'+
      '<div style="font-size:12px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3)">Deals · investor sees net yield only</div>'+
      '<button class="btn btn-pri btn-sm" onclick="dlEdit(null)">+ Add deal</button>'+
    '</div>';

    if(!deals.length){ html+=adminEmpty('🏷️','No deals yet','Add a first-trust-deed opportunity. Only open or funding deals show on the public board.'); }
    else{
      html+='<div id="dl-list">'+deals.map(function(d){
        var status=d.status||'draft'; var sc=DL_STAGE_COLOR[status]||'var(--text3)';
        var e=dlEcon(d);
        var stageOpts=DL_STAGES.map(function(s){return '<option value="'+s+'"'+(s===status?' selected':'')+'>'+s+'</option>';}).join('');
        var meta=[d.property_type?esc(d.property_type):'',[d.city,d.state].filter(Boolean).map(esc).join(', '),d.lien_position?esc(d.lien_position):'',d.purpose?esc(d.purpose):''].filter(Boolean).join(' · ');
        var nums=[d.loan_amount!=null?('loan '+dlMoney(d.loan_amount)):'',d.ltv!=null?('LTV '+d.ltv+'%'):'',d.term_months?('term '+d.term_months+'mo'):'',d.min_investment!=null?('min '+dlMoney(d.min_investment)):''].filter(Boolean).join(' · ');
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-weight:600;color:var(--text);font-size:14.5px">'+esc(d.title)+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+sc+'">· '+esc(status)+'</span></div>'+
              (meta?'<div style="font-size:12px;color:var(--text2);margin-top:4px">'+meta+'</div>':'')+
              (nums?'<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+nums+'</div>':'')+
              '<div style="font-size:11.5px;margin-top:7px;display:flex;gap:14px;flex-wrap:wrap">'+
                '<span style="color:var(--text3)">borrower <b style="color:var(--text2)">'+e.brStr+'</b></span>'+
                '<span style="color:var(--text3)">gross <b style="color:var(--text2)">'+e.grossStr+'</b></span>'+
                '<span style="color:var(--text3)">net investor <b style="color:var(--green)">'+e.netStr+'</b></span>'+
                (d.origination_points!=null?'<span style="color:var(--text3)">pts '+d.origination_points+' (inv '+(d.investor_points!=null?d.investor_points:'0')+')</span>':'')+
              '</div>'+
              (d.summary?'<div style="font-size:12px;color:var(--text2);margin-top:7px">'+esc(d.summary)+'</div>':'')+
            '</div>'+
            '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-ghost btn-sm" onclick="dlEdit(\''+d.id+'\')">✎ Edit</button></div>'+
          '</div>'+
          '<div style="margin-top:10px;border-top:1px solid var(--line,#2224);padding-top:9px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">'+
            '<select id="dl-stage-'+d.id+'" onchange="dlStatus(\''+d.id+'\',this.value)" style="padding:6px 8px;font-size:12px">'+stageOpts+'</select>'+
            '<span style="font-size:11px;color:var(--text3)">open or funding = visible to investors on the public board</span>'+
          '</div>'+
        '</div>';
      }).join('')+'</div>';
    }

    // investor interest
    html+='<div style="font-size:12px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin:22px 0 10px">Investor interest</div>';
    if(!interest.length){ html+='<div style="font-size:12px;color:var(--text3);margin-bottom:8px">No investor interest yet.</div>'; }
    else{
      html+=interest.map(function(x){
        var st=x.status||'new';
        var opts=['new','reviewing','matched','invested','passed'].map(function(s){return '<option value="'+s+'"'+(s===st?' selected':'')+'>'+s+'</option>';}).join('');
        var deal=x.deal_id&&window.__dlDeals[x.deal_id]?window.__dlDeals[x.deal_id].title:'general';
        return '<div class="card" style="padding:12px 16px;margin-bottom:7px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start">'+
          '<div style="min-width:0;flex:1"><div style="font-size:13px;color:var(--text)"><b>'+esc(x.name||'Investor')+'</b> <span style="font-size:11px;color:var(--text3)">· '+esc(deal)+'</span></div>'+
          '<div style="font-size:11.5px;color:var(--text3);margin-top:3px">'+(x.email?('<a href="mailto:'+esc(x.email)+'" style="color:var(--blue,#235FA6)">'+esc(x.email)+'</a>'):'')+(x.phone?(' · '+esc(x.phone)):'')+(x.accredited?(' · accredited: '+esc(x.accredited)):'')+(x.amount_range?(' · '+esc(x.amount_range)):'')+'</div>'+
          (x.message?'<div style="font-size:12px;color:var(--text2);margin-top:5px">'+esc(x.message)+'</div>':'')+'</div>'+
          '<select onchange="dliStatus(\''+x.id+'\',this.value)" style="padding:5px 7px;font-size:12px">'+opts+'</select>'+
        '</div></div>';
      }).join('');
    }

    // borrower requests
    html+='<div style="font-size:12px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin:22px 0 10px">Borrower loan requests (CADeed intake)</div>';
    if(!borrowers.length){ html+='<div style="font-size:12px;color:var(--text3)">No borrower requests yet.</div>'; }
    else{
      html+=borrowers.map(function(x){
        var st=x.status||'new';
        var opts=['new','reviewing','underwriting','approved','declined'].map(function(s){return '<option value="'+s+'"'+(s===st?' selected':'')+'>'+s+'</option>';}).join('');
        var meta=[x.property_type?esc(x.property_type):'',[x.city,x.state].filter(Boolean).map(esc).join(', '),x.loan_amount!=null?('loan '+dlMoney(x.loan_amount)):'',x.purpose?esc(x.purpose):''].filter(Boolean).join(' · ');
        return '<div class="card" style="padding:12px 16px;margin-bottom:7px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start">'+
          '<div style="min-width:0;flex:1"><div style="font-size:13px;color:var(--text)"><b>'+esc(x.name||'Borrower')+'</b></div>'+
          '<div style="font-size:11.5px;color:var(--text3);margin-top:3px">'+(x.email?('<a href="mailto:'+esc(x.email)+'" style="color:var(--blue,#235FA6)">'+esc(x.email)+'</a>'):'')+(x.phone?(' · '+esc(x.phone)):'')+'</div>'+
          (meta?'<div style="font-size:11.5px;color:var(--text2);margin-top:4px">'+meta+'</div>':'')+
          (x.property_address?'<div style="font-size:11px;color:var(--text3);margin-top:3px">'+esc(x.property_address)+'</div>':'')+
          (x.message?'<div style="font-size:12px;color:var(--text2);margin-top:5px">'+esc(x.message)+'</div>':'')+'</div>'+
          '<select onchange="dlbStatus(\''+x.id+'\',this.value)" style="padding:5px 7px;font-size:12px">'+opts+'</select>'+
        '</div></div>';
      }).join('');
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadDirectLending failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load Direct Lending.');
  }
}
window.dlStatus=async function(id,status){
  try{ var c=await window.PegSB.ready; var r=await c.from('dl_deals').update({status:status}).eq('id',id); if(r.error) throw r.error; loadDirectLending(document.getElementById('apanel')); }
  catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
window.dliStatus=async function(id,status){
  try{ var c=await window.PegSB.ready; var r=await c.from('dl_investor_interest').update({status:status}).eq('id',id); if(r.error) throw r.error; loadDirectLending(document.getElementById('apanel')); }
  catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
window.dlbStatus=async function(id,status){
  try{ var c=await window.PegSB.ready; var r=await c.from('dl_borrower_requests').update({status:status}).eq('id',id); if(r.error) throw r.error; loadDirectLending(document.getElementById('apanel')); }
  catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
window.dlEditClose=function(){ var o=document.getElementById('dl-edit-ov'); if(o) o.remove(); };
window.dlEdit=function(id){
  var r=(id?(window.__dlDeals||{})[id]:null)||{};
  window.__dlEditId=id||null;
  var old=document.getElementById('dl-edit-ov'); if(old) old.remove();
  var ov=document.createElement('div'); ov.id='dl-edit-ov';
  ov.setAttribute('style','position:fixed;inset:0;background:rgba(5,8,13,.6);z-index:9600;display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto');
  var box=document.createElement('div');
  box.setAttribute('style','background:var(--bg,#0f1824);border:1px solid var(--line,#2a3647);border-radius:10px;max-width:720px;width:100%;padding:22px 22px 18px;box-shadow:0 20px 60px rgba(0,0,0,.5)');
  box.innerHTML='<div style="font-family:var(--serif,serif);font-size:19px;color:var(--text);margin-bottom:4px">'+(id?'Edit deal':'Add deal')+'</div><div style="font-size:11.5px;color:var(--text3);margin-bottom:14px">Internal economics (borrower rate, points) stay private. Investors only ever see net yield, LTV, term, type, city, loan amount and your summary.</div>';
  var fields=[
    ['title','Title *','input',''],
    ['property_type','Property type','select',['','SFR','Condo','Townhome','Multifamily 2-4','Multifamily 5+','Mixed-use','Commercial','Land']],
    ['lien_position','Lien position','select',['','First Trust Deed','Second Trust Deed']],
    ['city','City','input',''],
    ['state','State','input',''],
    ['purpose','Purpose','select',['','Purchase','Refinance','Bridge','Rehab / fix-and-flip','Construction','Cash-out']],
    ['loan_amount','Loan amount ($)','input',''],
    ['ltv','LTV (%)','input',''],
    ['term_months','Term (months)','input',''],
    ['min_investment','Min investment ($)','input',''],
    ['borrower_rate','Borrower rate (% annual)','input',''],
    ['origination_points','Origination points (total)','input',''],
    ['investor_points','Investor points','input',''],
    ['investor_yield','Investor net yield (% — optional, auto if blank)','input',''],
    ['funded_pct','Funded (%)','input',''],
    ['exit_strategy','Exit strategy','input',''],
    ['summary','Investor summary (public)','textarea',''],
    ['risk_notes','Risk notes (internal)','textarea',''],
    ['status','Status','select',DL_STAGES]
  ];
  var grid=document.createElement('div'); grid.setAttribute('style','display:grid;grid-template-columns:1fr 1fr;gap:10px');
  var longF={summary:1,risk_notes:1,exit_strategy:1,title:1};
  fields.forEach(function(f){
    var wrap=document.createElement('div'); if(longF[f[0]]) wrap.setAttribute('style','grid-column:1/-1');
    var lab=document.createElement('label'); lab.setAttribute('style','display:block;font-size:10.5px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.05em;color:var(--text3);margin:0 0 5px'); lab.textContent=f[1];
    var inp;
    if(f[2]==='select'){ inp=document.createElement('select'); f[3].forEach(function(o){ var op=document.createElement('option'); op.value=o; op.textContent=(o===''?'(none)':o); inp.appendChild(op); }); inp.value=(r[f[0]]!=null?String(r[f[0]]):(f[0]==='status'?'draft':(f[0]==='state'?'CA':''))); }
    else if(f[2]==='textarea'){ inp=document.createElement('textarea'); inp.setAttribute('style','min-height:58px'); inp.value=(r[f[0]]!=null?String(r[f[0]]):''); }
    else { inp=document.createElement('input'); inp.value=(r[f[0]]!=null?String(r[f[0]]):(f[0]==='state'?'CA':'')); }
    inp.id='dle-'+f[0];
    inp.setAttribute('style',(inp.getAttribute('style')||'')+';width:100%;padding:8px 10px;background:var(--bg2,#0a0f17);border:1px solid var(--line,#2a3647);color:var(--text,#f3efe6);border-radius:4px;font-size:13px;font-family:var(--sans,sans-serif)');
    wrap.appendChild(lab); wrap.appendChild(inp); grid.appendChild(wrap);
  });
  box.appendChild(grid);
  var err=document.createElement('div'); err.id='dle-err'; err.setAttribute('style','color:var(--red,#c0392b);font-size:12px;margin-top:10px;min-height:1px'); box.appendChild(err);
  var btns=document.createElement('div'); btns.setAttribute('style','display:flex;gap:8px;flex-wrap:wrap;margin-top:12px');
  btns.innerHTML='<button class="btn btn-pri btn-sm" onclick="dlSaveEdit()">Save deal</button><button class="btn btn-ghost btn-sm" style="margin-left:auto" onclick="dlEditClose()">Cancel</button>';
  box.appendChild(btns);
  ov.appendChild(box);
  ov.addEventListener('click',function(ev){ if(ev.target===ov) dlEditClose(); });
  document.body.appendChild(ov);
};
window.dlSaveEdit=async function(){
  function gv(k){var el=document.getElementById('dle-'+k);return el?(el.value||'').trim():'';}
  var err=document.getElementById('dle-err'); if(err) err.textContent='';
  var title=gv('title'); if(title.length<2){ if(err) err.textContent='Title is required.'; return; }
  var row={ title:title, property_type:gv('property_type')||null, lien_position:gv('lien_position')||null,
    city:gv('city')||null, state:gv('state')||null, purpose:gv('purpose')||null, exit_strategy:gv('exit_strategy')||null,
    summary:gv('summary')||null, risk_notes:gv('risk_notes')||null, status:gv('status')||'draft',
    loan_amount:dlNum(gv('loan_amount')), ltv:dlNum(gv('ltv')), term_months:dlNum(gv('term_months')),
    min_investment:dlNum(gv('min_investment')), borrower_rate:dlNum(gv('borrower_rate')),
    origination_points:dlNum(gv('origination_points')), investor_points:dlNum(gv('investor_points')),
    investor_yield:dlNum(gv('investor_yield')), funded_pct:dlNum(gv('funded_pct')) };
  try{
    var c=await window.PegSB.ready;
    var id=window.__dlEditId;
    var r = id ? await c.from('dl_deals').update(row).eq('id',id) : await c.from('dl_deals').insert(Object.assign({source:'manual'},row));
    if(r.error) throw r.error;
    dlEditClose();
    loadDirectLending(document.getElementById('apanel'));
  }catch(e){ if(err) err.textContent=(e&&e.message)||'Could not save.'; }
};

/* ===== Capital Metrics (CFO view, read-only, real numbers) ===== */
/* ===== Private Network capital leads (pn_investor_qualification) ===== */
var PNQ_STAGES=['new','reviewing','aligned','intro_made','closed'];
var PNQ_COLOR={'new':'var(--green)','reviewing':'var(--amber)','aligned':'var(--blue,#235FA6)','intro_made':'var(--violet,#8b7bd8)','closed':'var(--text3)'};
async function loadPnQualify(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading capital leads…</div>';
  var esc=diEsc;
  try{
    var c=await window.PegSB.ready;
    var res=await c.from('pn_investor_qualification').select('id,investor_type,country,investment_focus,preferred_markets,typical_allocation,investment_structure,investment_timeline,name,company,email,phone,message,area,status,created_at').order('created_at',{ascending:false}).limit(1000);
    if(res.error) throw res.error;
    var rows=res.data||[];
    function cnt(st){return rows.filter(function(r){return (r.status||'new')===st;}).length;}
    var html='<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--green)">'+cnt('new')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">NEW</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--amber)">'+cnt('reviewing')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">REVIEWING</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+rows.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">TOTAL</div></div>'+
    '</div>'+
    '<div style="font-size:11.5px;color:var(--text3);max-width:72ch;margin:0 0 14px">Investor qualification submissions from the Private Network page (international private capital for U.S. real estate). Informational relationship inquiries, not offers. Securities, OFAC and KYC review belong to the separate, gated process before any terms.</div>';
    if(!rows.length){ html+=adminEmpty('🌐','No capital leads yet','When someone submits the Private Network qualification form, it lands here.'); }
    else{
      html+='<div id="pnq-list">'+rows.map(function(r){
        var st=r.status||'new'; var sc=PNQ_COLOR[st]||'var(--text3)';
        var opts=PNQ_STAGES.map(function(s){return '<option value="'+s+'"'+(s===st?' selected':'')+'>'+s+'</option>';}).join('');
        var meta=[r.investor_type?esc(r.investor_type):'',r.country?esc(r.country):'',r.investment_focus?esc(r.investment_focus):'',r.preferred_markets?esc(r.preferred_markets):''].filter(Boolean).join(' · ');
        var meta2=[r.typical_allocation?('alloc '+esc(r.typical_allocation)):'',r.investment_structure?esc(r.investment_structure):'',r.investment_timeline?esc(r.investment_timeline):''].filter(Boolean).join(' · ');
        var mb='Hi '+((r.name||'there').split(' ')[0])+',%0D%0A%0D%0AThank you for your interest in Pegasus. ';
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-size:13.5px;color:var(--text)"><b>'+esc(r.name||'Investor')+'</b>'+(r.company?(' <span style="color:var(--text2);font-size:12.5px">· '+esc(r.company)+'</span>'):'')+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+sc+'">· '+esc(st)+'</span>'+(r.area?(' <span style="font-size:10px;color:var(--text3)">via '+esc(r.area)+'</span>'):'')+'</div>'+
              (meta?'<div style="font-size:12px;color:var(--text2);margin-top:5px">'+meta+'</div>':'')+
              (meta2?'<div style="font-size:11.5px;color:var(--text3);margin-top:4px">'+meta2+'</div>':'')+
              '<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+(r.email?('<a href="mailto:'+esc(r.email)+'?subject=Pegasus&body='+mb+'" style="color:var(--blue,#235FA6)">'+esc(r.email)+'</a>'):'')+(r.phone?(' · '+esc(r.phone)):'')+'</div>'+
              (r.message?'<div style="font-size:12px;color:var(--text2);margin-top:6px;padding:8px 10px;background:var(--bg2);border-radius:8px">'+esc(r.message)+'</div>':'')+
              '<div style="font-size:10px;color:var(--text3);margin-top:5px;font-family:var(--mono)">'+(r.created_at?esc(String(r.created_at).slice(0,10)):'')+'</div>'+
            '</div>'+
            (r.email?'<a class="btn btn-pri btn-sm" href="mailto:'+esc(r.email)+'?subject=Pegasus&body='+mb+'">✉ Reply</a>':'')+
          '</div>'+
          '<div style="margin-top:10px;border-top:1px solid var(--line,#2224);padding-top:9px"><select onchange="pnqStatus(\''+r.id+'\',this.value)" style="padding:6px 8px;font-size:12px">'+opts+'</select></div>'+
        '</div>';
      }).join('')+'</div>';
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadPnQualify failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load capital leads.');
  }
}
window.pnqStatus=async function(id,status){
  try{ var c=await window.PegSB.ready; var r=await c.from('pn_investor_qualification').update({status:status}).eq('id',id); if(r.error) throw r.error; loadPnQualify(document.getElementById('apanel')); }
  catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
async function loadCapitalMetrics(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading capital metrics…</div>';
  try{
    var c=await window.PegSB.ready;
    function cnt(table, build){
      var q=c.from(table).select('*',{count:'exact',head:true});
      if(build) q=build(q);
      return q.then(function(r){ return r.error?null:(r.count||0); });
    }
    var res=await Promise.all([
      cnt('pn_agents',function(q){return q.eq('status','active');}),      // 0 realtors/agents
      cnt('ai_startups',function(q){return q.eq('status','listed');}),    // 1 ai companies
      cnt('ai_investors'),                                                // 2 ai investors
      cnt('pn_capital_pipeline'),                                         // 3 capital leads
      cnt('deal_intel_signals',function(q){return q.eq('status','published');}), // 4 published signals
      cnt('funding_requests'),                                            // 5 funding apps
      cnt('ai_intro_requests')                                            // 6 intro requests
    ]);
    function n(v){ return (v==null)?'—':String(v); }
    var realtors=res[0]||0, companies=res[1]||0, investors=res[2]||0, capital=res[3]||0;
    var signals=res[4]||0, funding=res[5]||0, intros=res[6]||0;
    var participants=realtors+companies+investors+capital;
    var opportunities=signals+funding+intros;

    function tile(big,label,sub,color){
      return '<div class="card" style="padding:18px 20px;min-width:180px;flex:1">'+
        '<div style="font-size:30px;font-weight:800;color:'+(color||'var(--text)')+';letter-spacing:-.02em">'+big+'</div>'+
        '<div style="font-size:12px;color:var(--text2);font-weight:600;margin-top:2px">'+label+'</div>'+
        (sub?'<div style="font-size:11px;color:var(--text3);margin-top:6px;line-height:1.5">'+sub+'</div>':'')+
      '</div>';
    }
    function bar(cur,target){
      var pct=Math.max(0,Math.min(100, target?Math.round(cur/target*100):0));
      return '<div style="height:7px;border-radius:4px;background:var(--bg2);overflow:hidden;margin-top:8px"><div style="height:100%;width:'+pct+'%;background:linear-gradient(90deg,var(--blue,#235FA6),var(--green))"></div></div>';
    }

    var html='<div style="font-size:13px;color:var(--text2);max-width:72ch;margin:0 0 4px">CFO view. Real numbers from the live database, not targets. "Participants" counts everyone actually in the network across the directories; it is not capital available to Pegasus.</div>'+
      '<div style="font-size:11px;color:var(--text3);margin:0 0 16px">Updated live on load.</div>'+
      '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:10px">'+
        tile(n(participants),'Network participants','Realtors '+realtors+' · AI companies '+companies+' · Investors '+investors+' · Capital leads '+capital,'var(--text)')+
        tile(n(opportunities),'Confirmed opportunities','Published signals '+signals+' · Funding apps '+funding+' · Intro requests '+intros,'var(--blue,#235FA6)')+
        tile('—','Claimed capital','Not captured yet. Add a capital field at investor/funding intake to track this honestly.','var(--amber)')+
        tile('0','Funded deals','No closed, funded deals recorded yet. This is the only number that means real revenue.','var(--green)')+
      '</div>'+
      '<div class="banner bn-cancel" style="margin:4px 0 16px"><div class="banner-msg">⚠ <span>Member or participant assets are never Pegasus capital. Only "Funded deals" reflects real completed transactions. Nothing is presented as verified without documents, risk analysis and the required approvals.</span></div></div>'+
      '<div style="font-size:12px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin:0 0 10px">Long-term targets (aspirational, not current)</div>'+
      '<div class="card" style="padding:16px 20px;margin-bottom:9px"><div style="display:flex;justify-content:space-between;font-size:13px;color:var(--text)"><span>Verified participants</span><span>'+participants+' / 10,000</span></div>'+bar(participants,10000)+'</div>'+
      '<div class="card" style="padding:16px 20px;margin-bottom:9px"><div style="display:flex;justify-content:space-between;font-size:13px;color:var(--text)"><span>National coverage</span><span>target 50 states</span></div><div style="font-size:11px;color:var(--text3);margin-top:6px">State coverage not tracked yet; add a state field to profiles/investors to measure it.</div></div>'+
      '<div class="card" style="padding:16px 20px"><div style="display:flex;justify-content:space-between;font-size:13px;color:var(--text)"><span>Participant investable assets</span><span>target $20B</span></div><div style="font-size:11px;color:var(--text3);margin-top:6px">Aspirational reference only, never shown publicly as committed or available capital.</div></div>';
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadCapitalMetrics failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load capital metrics.');
  }
}

/* ===== Private Network capital pipeline (pn_capital_pipeline) ===== */
var PNC_STAGES=['new','drafted','contacted','replied','in_review','passed'];
var PNC_STAGE_COLOR={'new':'var(--text3)','drafted':'var(--amber)','contacted':'var(--blue,#235FA6)','replied':'var(--green)','in_review':'var(--violet,#8b7bd8)','passed':'var(--red,#c0392b)'};
var PNC_PRIO_COLOR={'HIGH':'var(--green)','MEDIUM':'var(--amber)','LOW–MEDIUM':'var(--amber)','LOW':'var(--text3)'};
async function loadCapitalPipeline(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading capital pipeline…</div>';
  var esc=diEsc;
  try{
    var c=await window.PegSB.ready;
    var res=await c.from('pn_capital_pipeline').select('id,candidate,base_location,classification,priority,relevance,evidence,source1,source2,contact_path,min_cheque,caveat,next_action,draft_subject,draft_body,draft_destination,status,owner,next_action_date,created_at').order('created_at',{ascending:true}).limit(500);
    if(res.error) throw res.error;
    var rows=res.data||[];
    window.__pncRows={}; rows.forEach(function(r){window.__pncRows[r.id]=r;});
    function cnt(st){return rows.filter(function(r){return (r.status||'new')===st;}).length;}
    var html='<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--text)">'+rows.length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">CAPITAL LEADS</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--green)">'+rows.filter(function(r){return r.priority==="HIGH";}).length+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">HIGH</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--amber)">'+cnt('drafted')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">DRAFTED</div></div>'+
      '<div class="card" style="padding:14px 18px"><div style="font-size:22px;font-weight:700;color:var(--blue,#235FA6)">'+cnt('contacted')+'</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">CONTACTED</div></div>'+
    '</div>'+
    '<div class="banner bn-cancel" style="margin-bottom:12px"><div class="banner-msg">⚠ <span>Private, internal only. Nothing here has been sent. Before any financial terms go out, clear the securities route (Reg D 506b/506c), OFAC, CFIUS and KYC/AML. Minimum cheques are unverified. Drafts are fit inquiries, not offers.</span></div></div>'+
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 14px">'+
      '<div style="font-size:11.5px;color:var(--text3);max-width:62ch">Outbound capital targets for Pegasus Private Network (US / California residential). Work each one, copy the draft, send it yourself, then move the status.</div>'+
      '<button class="btn btn-pri btn-sm" onclick="pncEdit(null)">+ Add lead</button>'+
    '</div>';

    if(!rows.length){ html+=adminEmpty('🏦','No capital leads yet','Research pipeline loads here.'); }
    else{
      html+='<div id="pnc-list">'+rows.map(function(r){
        var status=r.status||'new';
        var sc=PNC_STAGE_COLOR[status]||'var(--text3)';
        var pc=PNC_PRIO_COLOR[r.priority]||'var(--text3)';
        var stageOpts=PNC_STAGES.map(function(s){return '<option value="'+s+'"'+(s===status?' selected':'')+'>'+s+'</option>';}).join('');
        var meta=[r.classification?esc(r.classification):'',r.base_location?esc(r.base_location):'',r.min_cheque?('min: '+esc(r.min_cheque)):''].filter(Boolean).join(' · ');
        var links=[r.source1?('<a href="'+esc(r.source1)+'" target="_blank" rel="noopener" style="color:var(--blue,#235FA6)">source ↗</a>'):'',r.source2&&r.source2!==r.source1?('<a href="'+esc(r.source2)+'" target="_blank" rel="noopener" style="color:var(--blue,#235FA6)">source 2 ↗</a>'):''].filter(Boolean).join(' · ');
        return '<div class="card" style="padding:15px 18px;margin-bottom:9px">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
            '<div style="min-width:0;flex:1">'+
              '<div style="font-weight:600;color:var(--text);font-size:14.5px">'+esc(r.candidate)+' <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+pc+'">· '+esc(r.priority||'')+'</span> <span style="font-size:10px;font-family:var(--mono);text-transform:uppercase;color:'+sc+'">· '+esc(status)+'</span></div>'+
              (r.relevance?'<div style="font-size:12.5px;color:var(--text2);margin-top:4px">'+esc(r.relevance)+'</div>':'')+
              (meta?'<div style="font-size:11.5px;color:var(--text3);margin-top:5px">'+meta+'</div>':'')+
              (r.evidence?'<div style="font-size:11.5px;color:var(--text2);margin-top:6px;padding:8px 10px;background:var(--bg2);border-radius:8px">'+esc(r.evidence)+'</div>':'')+
              (r.caveat?'<div style="font-size:11px;color:var(--amber);margin-top:5px">caveat: '+esc(r.caveat)+'</div>':'')+
              (r.contact_path?'<div style="font-size:11.5px;color:var(--text3);margin-top:5px">contact: '+esc(r.contact_path)+'</div>':'')+
              (links?'<div style="font-size:11px;margin-top:4px">'+links+'</div>':'')+
              (r.next_action?'<div style="font-size:11.5px;color:var(--text2);margin-top:5px"><span style="color:var(--text3)">next:</span> '+esc(r.next_action)+'</div>':'')+
            '</div>'+
            '<div style="display:flex;gap:6px;flex-wrap:wrap">'+
              (r.draft_body?'<button class="btn btn-pri btn-sm" onclick="pncViewDraft(\''+r.id+'\')">✉ View draft</button>':'')+
              '<button class="btn btn-ghost btn-sm" onclick="pncEdit(\''+r.id+'\')">✎ Edit</button>'+
            '</div>'+
          '</div>'+
          '<div style="margin-top:10px;border-top:1px solid var(--line,#2224);padding-top:9px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">'+
            '<select id="pnc-stage-'+r.id+'" onchange="pncStage(\''+r.id+'\',this.value)" style="padding:6px 8px;font-size:12px">'+stageOpts+'</select>'+
            '<input id="pnc-owner-'+r.id+'" value="'+esc(r.owner||'')+'" placeholder="Owner" style="padding:6px 8px;font-size:12px;max-width:110px">'+
            '<input id="pnc-nad-'+r.id+'" type="date" value="'+(r.next_action_date?esc(r.next_action_date):'')+'" style="padding:6px 8px;font-size:12px">'+
            '<button class="btn btn-ghost btn-sm" onclick="pncSaveMeta(\''+r.id+'\')">Save</button>'+
          '</div>'+
        '</div>';
      }).join('')+'</div>';
    }
    p.innerHTML=html;
  }catch(e){
    console.error('[admin] loadCapitalPipeline failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load capital pipeline.');
  }
}
window.pncStage=async function(id,status){
  try{ var c=await window.PegSB.ready; var r=await c.from('pn_capital_pipeline').update({status:status}).eq('id',id); if(r.error) throw r.error; loadCapitalPipeline(document.getElementById('apanel')); }
  catch(e){ alert('Could not update: '+((e&&e.message)||'error')); }
};
window.pncSaveMeta=async function(id){
  function gv(x){var el=document.getElementById(x);return el?(el.value||'').trim():'';}
  try{ var c=await window.PegSB.ready; var r=await c.from('pn_capital_pipeline').update({ owner:gv('pnc-owner-'+id)||null, next_action_date:gv('pnc-nad-'+id)||null }).eq('id',id); if(r.error) throw r.error; loadCapitalPipeline(document.getElementById('apanel')); }
  catch(e){ alert('Could not save: '+((e&&e.message)||'error')); }
};
window.pncViewDraft=function(id){
  var r=(window.__pncRows||{})[id]; if(!r){ alert('Lead not found. Reload the tab.'); return; }
  var old=document.getElementById('di-draft-ov'); if(old) old.remove();
  var ov=document.createElement('div'); ov.id='di-draft-ov';
  ov.setAttribute('style','position:fixed;inset:0;background:rgba(5,8,13,.6);z-index:9600;display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto');
  var box=document.createElement('div');
  box.setAttribute('style','background:var(--bg,#0f1824);border:1px solid var(--line,#2a3647);border-radius:10px;max-width:640px;width:100%;padding:22px 22px 18px;box-shadow:0 20px 60px rgba(0,0,0,.5)');
  var head=document.createElement('div'); head.setAttribute('style','display:flex;justify-content:space-between;align-items:baseline;margin-bottom:12px');
  head.innerHTML='<div style="font-family:var(--serif,serif);font-size:19px;color:var(--text)">Outreach draft</div><div style="font-size:11px;color:var(--text3);font-family:var(--mono)">'+diEsc(r.candidate)+'</div>';
  box.appendChild(head);
  var note=document.createElement('div'); note.setAttribute('style','font-size:11.5px;color:var(--text3);margin-bottom:12px');
  note.textContent='Not sent. Send to: '+(r.draft_destination||'see contact path')+'. A fit inquiry, not an offer. Clear compliance before any terms.';
  box.appendChild(note);
  var subL=document.createElement('label'); subL.setAttribute('style','display:block;font-size:10.5px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin-bottom:5px'); subL.textContent='Subject';
  var subI=document.createElement('input'); subI.id='di-draft-sub'; subI.value=r.draft_subject||''; subI.setAttribute('style','width:100%;padding:9px 11px;margin-bottom:12px;background:var(--bg2,#0a0f17);border:1px solid var(--line,#2a3647);color:var(--text,#f3efe6);border-radius:4px;font-size:13px');
  box.appendChild(subL); box.appendChild(subI);
  var bodL=document.createElement('label'); bodL.setAttribute('style','display:block;font-size:10.5px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin-bottom:5px'); bodL.textContent='Body';
  var bodT=document.createElement('textarea'); bodT.id='di-draft-body'; bodT.value=r.draft_body||''; bodT.setAttribute('style','width:100%;min-height:260px;padding:11px;background:var(--bg2,#0a0f17);border:1px solid var(--line,#2a3647);color:var(--text,#f3efe6);border-radius:4px;font-size:13px;line-height:1.6;font-family:var(--sans,sans-serif)');
  box.appendChild(bodL); box.appendChild(bodT);
  var btns=document.createElement('div'); btns.setAttribute('style','display:flex;gap:8px;flex-wrap:wrap;margin-top:14px');
  btns.innerHTML='<button class="btn btn-pri btn-sm" onclick="diDraftCopy()">Copy</button>'+
    '<button class="btn btn-ghost btn-sm" style="margin-left:auto" onclick="diDraftClose()">Close</button>';
  box.appendChild(btns);
  ov.appendChild(box);
  ov.addEventListener('click',function(ev){ if(ev.target===ov) diDraftClose(); });
  document.body.appendChild(ov);
};
window.pncEditClose=function(){ var o=document.getElementById('pnc-edit-ov'); if(o) o.remove(); };
function pncValidUrl(v){ try{ var u=new window.URL(String(v)); return (u.protocol==='http:'||u.protocol==='https:'); }catch(e){ return false; } }
window.pncEdit=function(id){
  var r=(id?(window.__pncRows||{})[id]:null)||{};
  window.__pncEditId=id||null;
  var old=document.getElementById('pnc-edit-ov'); if(old) old.remove();
  var ov=document.createElement('div'); ov.id='pnc-edit-ov';
  ov.setAttribute('style','position:fixed;inset:0;background:rgba(5,8,13,.6);z-index:9600;display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto');
  var box=document.createElement('div');
  box.setAttribute('style','background:var(--bg,#0f1824);border:1px solid var(--line,#2a3647);border-radius:10px;max-width:680px;width:100%;padding:22px 22px 18px;box-shadow:0 20px 60px rgba(0,0,0,.5)');
  var head=document.createElement('div'); head.setAttribute('style','display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px');
  head.innerHTML='<div style="font-family:var(--serif,serif);font-size:19px;color:var(--text)">'+(id?'Edit capital lead':'Add capital lead')+'</div>';
  box.appendChild(head);
  var note=document.createElement('div'); note.setAttribute('style','font-size:11.5px;color:var(--text3);margin-bottom:14px');
  note.textContent='Evidence-backed records only. A valid source link is required. Nothing is sent from here.';
  box.appendChild(note);
  var fields=[
    ['candidate','Candidate *','input',''],
    ['classification','Classification *','input',''],
    ['priority','Priority','select',['','HIGH','MEDIUM','LOW–MEDIUM','LOW']],
    ['base_location','Base / location','input',''],
    ['min_cheque','Minimum cheque','input',''],
    ['source1','Source 1 URL *','input',''],
    ['source2','Source 2 URL','input',''],
    ['contact_path','Contact path','input',''],
    ['relevance','Pegasus relevance','textarea',''],
    ['evidence','Evidence','textarea',''],
    ['caveat','Caveat','textarea',''],
    ['next_action','Next action','input',''],
    ['draft_subject','Draft subject','input',''],
    ['draft_destination','Draft destination','input',''],
    ['draft_body','Draft body','textarea',''],
    ['status','Status','select',PNC_STAGES]
  ];
  var grid=document.createElement('div'); grid.setAttribute('style','display:grid;grid-template-columns:1fr 1fr;gap:10px');
  var isLong={relevance:1,evidence:1,caveat:1,draft_body:1};
  fields.forEach(function(f){
    var wrap=document.createElement('div');
    if(isLong[f[0]]||f[0]==='draft_subject'||f[0]==='draft_destination'||f[0]==='next_action'||f[0]==='contact_path') wrap.setAttribute('style','grid-column:1/-1');
    var lab=document.createElement('label'); lab.setAttribute('style','display:block;font-size:10.5px;font-family:var(--mono);text-transform:uppercase;letter-spacing:.05em;color:var(--text3);margin:0 0 5px'); lab.textContent=f[1];
    var inp;
    if(f[2]==='select'){ inp=document.createElement('select'); f[3].forEach(function(o){ var op=document.createElement('option'); op.value=o; op.textContent=(o===''?'(none)':o); inp.appendChild(op); }); inp.value=(r[f[0]]!=null?String(r[f[0]]):(f[0]==='status'?'new':'')); }
    else if(f[2]==='textarea'){ inp=document.createElement('textarea'); inp.setAttribute('style','min-height:60px'); inp.value=(r[f[0]]!=null?String(r[f[0]]):''); }
    else { inp=document.createElement('input'); inp.value=(r[f[0]]!=null?String(r[f[0]]):''); }
    inp.id='pnce-'+f[0];
    inp.setAttribute('style',(inp.getAttribute('style')||'')+';width:100%;padding:8px 10px;background:var(--bg2,#0a0f17);border:1px solid var(--line,#2a3647);color:var(--text,#f3efe6);border-radius:4px;font-size:13px;font-family:var(--sans,sans-serif)');
    wrap.appendChild(lab); wrap.appendChild(inp); grid.appendChild(wrap);
  });
  box.appendChild(grid);
  var err=document.createElement('div'); err.id='pnce-err'; err.setAttribute('style','color:var(--red,#c0392b);font-size:12px;margin-top:10px;min-height:1px'); box.appendChild(err);
  var btns=document.createElement('div'); btns.setAttribute('style','display:flex;gap:8px;flex-wrap:wrap;margin-top:12px');
  btns.innerHTML='<button class="btn btn-pri btn-sm" onclick="pncSaveEdit()">Save lead</button><button class="btn btn-ghost btn-sm" style="margin-left:auto" onclick="pncEditClose()">Cancel</button>';
  box.appendChild(btns);
  ov.appendChild(box);
  ov.addEventListener('click',function(ev){ if(ev.target===ov) pncEditClose(); });
  document.body.appendChild(ov);
};
window.pncSaveEdit=async function(){
  function gv(k){var el=document.getElementById('pnce-'+k);return el?(el.value||'').trim():'';}
  var err=document.getElementById('pnce-err'); if(err) err.textContent='';
  var candidate=gv('candidate'), classification=gv('classification'), source1=gv('source1'), source2=gv('source2');
  if(candidate.length<2){ if(err) err.textContent='Candidate is required.'; return; }
  if(classification.length<2){ if(err) err.textContent='Classification is required.'; return; }
  if(!pncValidUrl(source1)){ if(err) err.textContent='Source 1 must be a valid http(s) URL.'; return; }
  if(source2 && !pncValidUrl(source2)){ if(err) err.textContent='Source 2 must be a valid URL or left blank.'; return; }
  var row={ candidate:candidate, classification:classification, priority:gv('priority')||null, base_location:gv('base_location')||null,
    min_cheque:gv('min_cheque')||null, source1:source1, source2:source2||null, contact_path:gv('contact_path')||null,
    relevance:gv('relevance')||null, evidence:gv('evidence')||null, caveat:gv('caveat')||null, next_action:gv('next_action')||null,
    draft_subject:gv('draft_subject')||null, draft_destination:gv('draft_destination')||null, draft_body:gv('draft_body')||null,
    status:gv('status')||'new' };
  try{
    var c=await window.PegSB.ready;
    var id=window.__pncEditId;
    var r = id ? await c.from('pn_capital_pipeline').update(row).eq('id',id) : await c.from('pn_capital_pipeline').insert(Object.assign({source:'manual'},row));
    if(r.error) throw r.error;
    pncEditClose();
    loadCapitalPipeline(document.getElementById('apanel'));
  }catch(e){ if(err) err.textContent=(e&&e.message)||'Could not save.'; }
};
async function loadClaims(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading claims…</div>';
  try{
    var c=await window.PegSB.ready;
    var r=await c.rpc('get_entity_claims_pending');
    if(r.error) throw r.error;
    var rows=(r.data&&Array.isArray(r.data))?r.data:[];
    if(!rows.length){ p.innerHTML=adminEmpty('⚑','No pending claims','When a member claims a business, project, or event page, it appears here for review. Approving adds them as a manager of that page.'); return; }
    function e(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
    var TSEG={company:'business',capital_program:'business',fund:'fund',project:'project',showcase:'showcase',event:'event',property:'property'};
    window.__claimRows=rows;
    p.innerHTML='<div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">'+rows.length+' pending</div>'+
      rows.map(function(q){
        var pr=q.presence||{}, cm=q.claimant||{};
        var seg=TSEG[pr.presence_type]||'business';
        var pageLink=pr.slug?('/'+seg+'/'+encodeURIComponent(pr.slug)):'';
        var profLink=cm.slug?('/u/'+encodeURIComponent(cm.slug)):'';
        return '<div class="card" style="margin-bottom:12px"><div class="card-body">'+
          '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">'+
            '<div style="min-width:240px"><div style="font-size:9px;font-family:var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--blue-lt)">'+e(pr.presence_type||'page')+'</div>'+
            '<div style="font-size:15px;font-weight:600;color:var(--text)">'+(pageLink?'<a href="'+e(pageLink)+'" target="_blank" style="color:var(--text)">'+e(pr.name||'Page')+'</a>':e(pr.name||'Page'))+'</div>'+
            '<div style="font-size:12px;color:var(--text3);margin-top:4px">Claimed by '+(profLink?'<a href="'+e(profLink)+'" target="_blank" style="color:var(--blue)">'+e(cm.name||'Member')+'</a>':e(cm.name||'Member'))+(cm.role?(' · '+e(cm.role)):'')+(cm.email?(' · '+e(cm.email)):'')+'</div>'+
            (q.evidence?'<div style="font-size:12px;color:var(--text2);margin-top:6px;padding:8px 10px;background:var(--bg2);border-radius:8px">Evidence: '+e(q.evidence)+'</div>':'')+
            (q.contact_note?'<div style="font-size:11px;color:var(--text3);margin-top:4px">Contact: '+e(q.contact_note)+'</div>':'')+
            '</div>'+
            '<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end"><button class="btn btn-pri btn-sm" onclick="claimReview(\''+e(q.id)+'\',\'approved\')">Approve</button>'+
            '<button class="btn btn-ghost btn-sm" onclick="claimReview(\''+e(q.id)+'\',\'rejected\')">Reject</button></div>'+
          '</div></div></div>';
      }).join('');
  }catch(err){
    p.innerHTML='<div class="banner bn-cancel"><div class="banner-msg">🔴 <span>Could not load claims — apply migration 080 in Supabase. ('+((err&&err.message)||err)+')</span></div></div>';
  }
}
window.claimReview=async function(id,decision){
  var note=null;
  if(decision==='rejected'){ note=prompt('Reason for rejection (optional, shown to the claimant):')||null; }
  else { if(!confirm('Approve this claim? The claimant becomes a manager of this page.')) return; }
  try{
    var c=await window.PegSB.ready;
    var r=await c.rpc('review_entity_claim',{p_id:id,p_decision:decision,p_note:note});
    if(r.error) throw r.error;
    loadClaims(document.getElementById('apanel'));
  }catch(err){ alert('Could not update claim: '+((err&&err.message)||err)); }
};
async function loadUsers(p){
  p.innerHTML='<div style="padding:40px;text-align:center;color:var(--text3);font-size:12px">Loading members\u2026</div>';
  try{
    var c=await window.PegSB.ready;
    var res=await c.from('profiles')
      .select('id,full_name,role,profile_slug,location,company_name,verification_status,ambassador_status,is_featured,profile_completion,created_at')
      .not('full_name','is',null)
      .order('created_at',{ascending:false})
      .limit(500);
    if(res.error) throw res.error;
    var rows=res.data||[];
    if(!rows.length){ p.innerHTML=adminEmpty('\ud83d\udc65','No members yet','Members will appear here as people create profiles.'); return; }

    var search='<input id="usr-search" placeholder="Search by name, role, company\u2026" oninput="usrFilter()" style="width:100%;max-width:380px;padding:9px 13px;border:1px solid var(--border);border-radius:8px;background:var(--bg1);color:var(--text);font-size:13px;margin-bottom:14px">';
    var count='<div id="usr-count" style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">'+rows.length+' members</div>';

    window.__usrRows=rows;
    p.innerHTML=search+count+'<div id="usr-tbl"></div>';
    renderUserRows(rows);
  }catch(e){
    console.error('[admin] loadUsers failed:',e);
    p.innerHTML=adminErr((e&&e.message)||'Could not load members. Check that you are signed in as an admin and that RLS allows reading profiles.');
  }
}
function renderUserRows(rows){
  var host=document.getElementById('usr-tbl'); if(!host)return;
  if(!rows.length){ host.innerHTML='<div style="padding:24px;text-align:center;color:var(--text3);font-size:12px">No matches.</div>'; return; }
  function esc(x){return (x==null?'':String(x)).replace(/[&<>"]/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch];});}
  function vstatus(v){ if(v==='verified')return '<span style="color:var(--green)">\u2713 Verified</span>'; if(v==='pending')return '<span style="color:var(--amber)">Pending</span>'; return '<span style="color:var(--text3)">\u2014</span>'; }
  var head='<div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr>'+
    ['Name','Role','Company','Location','Status','Actions'].map(function(h){return '<th>'+h+'</th>';}).join('')+
    '</tr></thead><tbody>';
  // Delete is destructive: never offer it for the signed-in admin or for the
  // protected primary admin account.
  var SUPER_ADMIN_ID='751a15a1-01e9-4f21-a9c8-57f83f12bb82';
  var meId=(window.PegStore&&PegStore.get&&PegStore.get().profile&&PegStore.get().profile.id)||'';
  var body=rows.map(function(m){
    var link=m.profile_slug?'/u/'+m.profile_slug:'/public-profile.html?id='+m.id;
    var role=(m.role||'member').replace(/_/g,' ');
    var amb=m.ambassador_status?' <span title="Ambassador" style="color:var(--amber)">\u2b21</span>':'';
    var canDel=m.id&&m.id!==meId&&m.id!==SUPER_ADMIN_ID;
    var delBtn=canDel?' <button class="btn btn-ghost btn-sm" style="margin-left:6px;color:#c0392b;border-color:#c0392b" onclick="usrDelete(\''+esc(m.id)+'\')">Delete</button>':'';
    var featBtn='<button class="btn btn-ghost btn-sm" title="'+(m.is_featured?'Featured on the homepage — click to unfeature':'Feature on the homepage')+'" style="margin-right:6px;'+(m.is_featured?'color:var(--gold);border-color:var(--gold)':'')+'" onclick="usrFeature(\''+esc(m.id)+'\','+(m.is_featured?'false':'true')+')">'+(m.is_featured?'★ Featured':'☆ Feature')+'</button>';
    return '<tr>'+
      '<td style="font-weight:600;color:var(--text)">'+esc(m.full_name)+amb+(m.is_featured?' <span title="Featured" style="color:var(--gold)">★</span>':'')+'</td>'+
      '<td style="text-transform:capitalize;color:var(--text2)">'+esc(role)+'</td>'+
      '<td style="color:var(--text2)">'+esc(m.company_name||'\u2014')+'</td>'+
      '<td style="color:var(--text2)">'+esc(m.location||'\u2014')+'</td>'+
      '<td>'+vstatus(m.verification_status)+'</td>'+
      '<td style="white-space:nowrap">'+featBtn+'<a class="btn btn-ghost btn-sm" href="'+link+'">View \u2192</a> <a class="btn btn-ghost btn-sm" href="/profile-edit.html?id='+encodeURIComponent(m.id)+'" style="margin-left:6px">Edit \u2192</a>'+delBtn+'</td>'+
    '</tr>';
  }).join('');
  host.innerHTML=head+body+'</tbody></table></div>';
}
window.usrFilter=function(){
  var q=(document.getElementById('usr-search')||{}).value||'';
  q=q.toLowerCase().trim();
  var all=window.__usrRows||[];
  var f=!q?all:all.filter(function(m){
    return ((m.full_name||'')+' '+(m.role||'')+' '+(m.company_name||'')+' '+(m.location||'')).toLowerCase().indexOf(q)!==-1;
  });
  renderUserRows(f);
};
// Full account deletion (auth.users + cascade) — runs server-side via the
// delete-user Netlify Function, which re-verifies the caller is an admin using
// the service_role key. The frontend never sees that key.
window.usrDelete=async function(id){
  var all=window.__usrRows||[];
  var m=all.filter(function(x){return x.id===id;})[0]||{};
  var name=m.full_name||'this member';
  if(!confirm('Permanently delete '+name+'?\n\n'+
    'This removes their account, profile, and submissions, and frees their email to sign up again. '+
    'Messages they sent are kept but shown as from a removed member.\n\nThis cannot be undone.')) return;
  try{
    var c=await window.PegSB.ready;
    var sess=(await c.auth.getSession()).data.session;
    if(!sess){ alert('Your session expired — please sign in again.'); return; }
    var r=await fetch('/.netlify/functions/delete-user',{
      method:'POST',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+sess.access_token},
      body:JSON.stringify({user_id:id})
    });
    var d={}; try{ d=await r.json(); }catch(_){}
    if(!r.ok||!d.deleted){ alert('Delete failed: '+((d&&d.reason)||('HTTP '+r.status))); return; }
    window.__usrRows=all.filter(function(x){return x.id!==id;});
    usrFilter();
    var cnt=document.getElementById('usr-count'); if(cnt) cnt.textContent=window.__usrRows.length+' members';
  }catch(e){ alert('Delete failed: '+((e&&e.message)||e)); }
};
/* Homepage "featured member" flag (migration 066). Admin UPDATE on profiles is
   allowed by RLS (migration 039). */
window.usrFeature=async function(id,on){
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('profiles').update({is_featured:!!on}).eq('id',id);
    if(r.error) throw r.error;
    (window.__usrRows||[]).forEach(function(x){ if(x.id===id) x.is_featured=!!on; });
    usrFilter();
    if(window.Pegasus&&Pegasus.toast) Pegasus.toast(on?'\u2605':'\u2606','var(--green-dim)',on?'Featured on the homepage':'Removed from featured','');
  }catch(e){ alert('Could not update: '+((e&&e.message)||e)); }
};
function adminErr(msg){
  return '<div class="banner bn-cancel"><div class="banner-msg">\u26a0\ufe0f <span>'+(msg||'Query failed')+'</span></div></div>';
}
function aesc(x){return (x==null?'':String(x)).replace(/[&<>"']/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];});}
function aWhen(ts){ if(!ts) return '\u2014'; try{ return new Date(ts).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}); }catch(_){ return '\u2014'; } }
function aDate(ts){ if(!ts) return '\u2014'; try{ return new Date(ts).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}); }catch(_){ return '\u2014'; } }
/* Resolve user ids \u2192 {name, slug, link} for display in admin tables. */
async function namesFor(c, ids){
  var out={}; ids=(ids||[]).filter(function(x,i,a){ return x && a.indexOf(x)===i; });
  if(!ids.length) return out;
  try{
    var r=await c.from('profiles').select('id,full_name,profile_slug,company_name').in('id',ids.slice(0,500));
    (r.data||[]).forEach(function(p){ out[p.id]={name:p.full_name||'(no name)',slug:p.profile_slug,company:p.company_name,link:p.profile_slug?'/u/'+encodeURIComponent(p.profile_slug):'/public-profile.html?id='+encodeURIComponent(p.id)}; });
  }catch(_){}
  return out;
}
function userCell(map,id){ var u=map[id]; if(!u) return '<span style="color:var(--text3);font-family:var(--mono);font-size:11px">'+aesc((id||'').slice(0,8))+'\u2026</span>'; return '<a href="'+aesc(u.link)+'" target="_blank" style="color:var(--text);font-weight:600">'+aesc(u.name)+'</a>'+(u.company?'<div style="font-size:11px;color:var(--text3)">'+aesc(u.company)+'</div>':''); }
/* Horizontal bar list for the Analytics tab (real numbers, no demo data). */
function barList(items, color){
  items=items||[]; if(!items.length) return '<div style="font-size:12px;color:var(--text3);padding:6px 0">No data yet.</div>';
  var max=Math.max.apply(null,items.map(function(i){return Number(i.n)||0;}))||1;
  return items.map(function(i){ var n=Number(i.n)||0; return '<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:4px"><span style="text-transform:capitalize">'+aesc(String(i.k||i.m||'').replace(/_/g,' '))+'</span><span class="kv-v">'+n+'</span></div><div class="bar" style="margin:0"><div class="bar-f" style="width:'+Math.max(2,Math.round(n/max*100))+'%;background:'+(color||'var(--blue)')+'"></div></div></div>'; }).join('');
}
function adminLoading(label){
  return '<div style="text-align:center;padding:40px;color:var(--text3);font-size:12px">'+(label||'Loading\u2026')+'</div>';
}
function fmtMoney(n){ try { return Pegasus.fmt(n); } catch(_) { return '$'+Number(n||0).toLocaleString(); } }

async function loadSubscriptions(p){
  p.innerHTML = adminLoading('Loading subscriptions…');
  try {
    var c = await window.PegSB.ready;
    var res = await c.from('subscriptions')
      .select('user_id,tier,status,source,billing_cycle,trial_end,current_period_end,cancel_at_period_end,updated_at')
      .order('updated_at', { ascending: false })
      .limit(200);
    if (res.error) { p.innerHTML = adminErr(res.error.message); return; }
    var rows = res.data || [];
    if (!rows.length){
      p.innerHTML = adminEmpty('💳','No subscriptions yet',
        'Subscriptions appear here once members upgrade via an access code or Stripe.');
      return;
    }
    var names = await namesFor(c, rows.map(function(r){ return r.user_id; }));
    p.innerHTML = '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">'+rows.length+' subscription record(s)</div>'+tbl(
      ['Member','Tier','Status','Source','Expires','Updated'],
      rows.map(function(r){
        var exp = r.trial_end || r.current_period_end;
        var tierCls = r.tier==='gold' ? 'b-active' : r.tier==='pro' ? 'b-trial' : 'b-none';
        return [
          userCell(names, r.user_id),
          chip((r.tier||'—'), tierCls),
          chip((r.status||'active'), r.status==='active' ? 'b-active' : 'b-cancel'),
          (r.source||'—'),
          exp ? new Date(exp).toLocaleDateString() : '—',
          r.updated_at ? new Date(r.updated_at).toLocaleDateString() : '—'
        ];
      })
    );
  } catch(e){ p.innerHTML = adminErr(e.message); }
}

async function loadLenders(p){
  p.innerHTML = adminLoading('Loading lender appetites\u2026');
  try {
    var c = await window.PegSB.ready;
    var res = await c.from('lender_appetite_profiles')
      .select('id,user_id,name,loan_types,states,min_loan,max_loan,max_ltv,dscr_min,is_showcase,active,updated_at')
      .order('updated_at', { ascending: false })
      .limit(200);
    if (res.error) { p.innerHTML = adminErr(res.error.message); return; }
    var rows = res.data || [];
    if (!rows.length){
      p.innerHTML = adminEmpty('\ud83c\udfe6','No lender appetite profiles yet',
        'Lender profiles appear here once members publish their lending appetite (Lender Profile in the workspace).');
      return;
    }
    var names = await namesFor(c, rows.map(function(r){ return r.user_id; }));
    p.innerHTML = '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">'+rows.length+' profile(s) \u00b7 '+rows.filter(function(r){return r.active;}).length+' active</div>'+tbl(
      ['Lender','Member','Loan Types','States','Size Band','Max LTV','DSCR Min'],
      rows.map(function(r){
        return [
          Pegasus.esc(r.name||'\u2014')+(r.active?'':' '+chip('inactive','b-none'))+(r.is_showcase?' '+chip('showcase','b-trial'):''),
          userCell(names, r.user_id),
          Pegasus.esc((r.loan_types||[]).join(', ')) || '\u2014',
          Pegasus.esc((r.states||[]).join('/')) || '\u2014',
          fmtMoney(r.min_loan||0)+'\u2013'+fmtMoney(r.max_loan||0),
          (r.max_ltv||0)+'%',
          (r.dscr_min||'\u2014')
        ];
      })
    );
  } catch(e){ p.innerHTML = adminErr(e.message); }
}

async function loadSubmissions(p){
  p.innerHTML = adminLoading('Loading submissions\u2026');
  try {
    var c = await window.PegSB.ready;
    var res = await c.from('financing_requests')
      .select('id,user_id,loan_type,asset_type,amount,state,ltv,dscr,timeline,status,created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (res.error) { p.innerHTML = adminErr(res.error.message); return; }
    var rows = res.data || [];
    if (!rows.length){
      p.innerHTML = adminEmpty('\ud83d\udcdd','No submissions yet',
        'Financing requests from Growth Partners appear here as they are submitted.');
      return;
    }
    var names = await namesFor(c, rows.map(function(r){ return r.user_id; }));
    p.innerHTML = '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">'+rows.length+' request(s)</div>'+tbl(
      ['Submitted by','Type','Asset','Amount','State','LTV','DSCR','Timeline','Status','When'],
      rows.map(function(r){
        var statusCls = r.status==='matched' ? 'b-active' : (r.status==='matching' ? 'b-trial' : 'b-none');
        return [
          userCell(names, r.user_id),
          Pegasus.esc(r.loan_type||'\u2014'),
          Pegasus.esc(r.asset_type||'\u2014'),
          fmtMoney(r.amount||0),
          Pegasus.esc(r.state||'\u2014'),
          (r.ltv!=null?r.ltv+'%':'\u2014'),
          (r.dscr||'\u2014'),
          Pegasus.esc(r.timeline||'\u2014'),
          chip((r.status||'open'), statusCls),
          aDate(r.created_at)
        ];
      })
    );
  } catch(e){ p.innerHTML = adminErr(e.message); }
}

async function loadMatches(p){
  p.innerHTML = adminLoading('Loading match activity\u2026');
  try {
    var c = await window.PegSB.ready;
    var res = await c.from('match_results')
      .select('id,request_id,appetite_id,alignment,fit,created_at')
      .order('created_at', { ascending: false })
      .limit(50);
    if (res.error) { p.innerHTML = adminErr(res.error.message); return; }
    var rows = res.data || [];
    if (!rows.length){
      p.innerHTML = adminEmpty('\ud83c\udfaf','No match activity yet',
        'Match results between financing requests and lender appetites appear here once the match engine runs. '+
        'Today there are no lender appetite profiles to match against \u2014 see the Lender Profiles tab.');
      return;
    }
    p.innerHTML = tbl(
      ['Request','Appetite','Alignment','Fit','When'],
      rows.map(function(r){
        var fitCls = r.alignment>=80 ? 'b-active' : (r.alignment>=60 ? 'b-trial' : 'b-cancel');
        var when = r.created_at ? new Date(r.created_at).toLocaleString() : '\u2014';
        return [
          (r.request_id||'').slice(0,8),
          (r.appetite_id||'').slice(0,8),
          (r.alignment||0),
          chip((r.fit||'\u2014'), fitCls),
          when
        ];
      })
    );
  } catch(e){ p.innerHTML = adminErr(e.message); }
}

async function loadReview(p){
  p.innerHTML = adminLoading('Loading items requiring review\u2026');
  try {
    var c = await window.PegSB.ready;
    /* Aggregate items needing manual review. Currently sourced from
       trust_reviews pending queue. Other sources can be added as admin
       SELECT policies are added to the relevant tables. */
    var pendingReviews = await c.from('trust_reviews')
      .select('id,status,created_at,user_id')
      .eq('status','pending')
      .order('created_at', { ascending: false })
      .limit(50);
    var items = [];
    if (!pendingReviews.error && pendingReviews.data){
      pendingReviews.data.forEach(function(r){
        items.push([
          (r.user_id||'').slice(0,8),
          'Trust Review',
          'Pending review',
          'Med',
          '<a href="/admin-trust-reviews.html" class="link">Open queue</a>'
        ]);
      });
    }
    /* Pending page claims (migration 080) */
    try{
      var pc = await c.from('entity_claims').select('id,entity_type,claimant_name,created_at').eq('status','pending').order('created_at',{ascending:false}).limit(50);
      (pc.data||[]).forEach(function(q){
        items.push([ aesc(q.claimant_name||'Member'), 'Page claim \u00b7 '+aesc(q.entity_type||'page'), 'Awaiting approval', 'High', '<a href="#" class="link" onclick="aShow(\'Claims\');return false;">Open claims</a>' ]);
      });
    }catch(_){}
    if (!items.length){
      p.innerHTML = adminEmpty('\u2691','Nothing requires manual review',
        'Pending trust reviews and page claims are listed here when they need your decision.');
      return;
    }
    p.innerHTML = '<div class="banner bn-cancel"><div class="banner-msg">\u2691 <span>'+items.length+' item(s) require manual review.</span></div></div>'+
      tbl(['Item','Type','Flag','Priority','Action'], items);
  } catch(e){ p.innerHTML = adminErr(e.message); }
}

/* ── Deal Rooms — real rows (deal_rooms is readable by authenticated; nothing
   is fabricated). ───────────────────────────────────────────────────────── */
async function loadDealRooms(p){
  p.innerHTML = adminLoading('Loading deal rooms…');
  try{
    var c = await window.PegSB.ready;
    var res = await c.from('deal_rooms')
      .select('id,name,deal_type,amount,stage,workflow_state,status,alignment_score,location,visibility,owner_id,created_by,created_at')
      .order('created_at',{ascending:false}).limit(200);
    if (res.error) { p.innerHTML = adminErr(res.error.message); return; }
    var rows = res.data || [];
    if (!rows.length){ p.innerHTML = adminEmpty('◈','No deal rooms yet','Deal rooms appear here as members create them from their workspace.'); return; }
    var names = await namesFor(c, rows.map(function(r){ return r.owner_id || r.created_by; }));
    var STG=['Draft','Submitted','Reviewing','Matched','Docs Req','Term Sheet','Funded','Closed'];
    p.innerHTML = '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">'+rows.length+' deal room(s)</div>'+tbl(
      ['Deal Room','Owner','Type','Amount','Stage','Alignment','Location','Visibility','Created'],
      rows.map(function(d){
        var st = (typeof d.stage==='number' && STG[d.stage]) ? STG[d.stage] : (d.workflow_state || d.status || 'draft');
        return [
          '<span style="font-weight:600;color:var(--text)">'+aesc(d.name||'(untitled)')+'</span>',
          userCell(names, d.owner_id || d.created_by),
          aesc(d.deal_type||'—'),
          d.amount ? fmtMoney(d.amount) : '—',
          chip(aesc(st), st==='Closed'||st==='closed' ? 'b-none' : 'b-trial'),
          (d.alignment_score!=null ? d.alignment_score : '—'),
          aesc(d.location||'—'),
          aesc(d.visibility||'—'),
          aDate(d.created_at)
        ];
      }));
  }catch(e){ p.innerHTML = adminErr(e.message); }
}

/* ── Analytics — live numbers from admin_platform_stats() (migration 087). ── */
async function loadAnalytics(p){
  p.innerHTML = adminLoading('Computing platform analytics…');
  try{
    var c = await window.PegSB.ready;
    var r = await c.rpc('admin_platform_stats');
    if (r.error) throw r.error;
    var s = r.data || {};
    if (!s.ok){ p.innerHTML = adminErr(s.message || 'Not authorized.'); return; }
    var inv = s.invites || {};
    function stat(v,l,m,color){ return '<div class="stat" style="--accent:'+color+'"><div class="stat-v">'+aesc(v)+'</div><div class="stat-l">'+aesc(l)+'</div>'+(m?'<div class="stat-m" style="color:'+color+'">'+aesc(m)+'</div>':'')+'</div>'; }
    var months = s.members_by_month || [];
    var maxM = Math.max.apply(null, months.map(function(x){ return Number(x.n)||0; }).concat([1]));
    var monthBars = months.length
      ? '<div style="display:flex;gap:6px;align-items:flex-end;height:120px">'+months.map(function(x){ var n=Number(x.n)||0; return '<div title="'+aesc(x.m)+': '+n+'" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%"><div style="font-size:9px;font-family:var(--mono);color:var(--text3);text-align:center;margin-bottom:3px">'+n+'</div><div style="background:linear-gradient(180deg,var(--blue),var(--bg3));border-radius:3px 3px 0 0;height:'+Math.max(3,Math.round(n/maxM*85))+'%"></div><div style="font-size:8.5px;font-family:var(--mono);color:var(--text4);text-align:center;margin-top:4px;white-space:nowrap">'+aesc(x.m)+'</div></div>'; }).join('')+'</div>'
      : '<div style="font-size:12px;color:var(--text3)">No sign-ups in the last 12 months.</div>';
    function card(title, body){ return '<div class="card"><div class="card-head"><div class="card-title">'+title+'</div></div><div class="card-body">'+body+'</div></div>'; }
    p.innerHTML =
      '<div class="grid g4" style="margin-bottom:16px">'+
        stat(s.members_total||0,'Members','+'+(s.members_30d||0)+' in 30 days','var(--blue)')+
        stat(s.public_pages||0,'Public pages','Directory','var(--green)')+
        stat(s.feed_posts||0,'Feed posts',(s.feed_posts_7d||0)+' this week · '+(s.feed_likes||0)+' likes','var(--teal)')+
        stat(s.connections||0,'Connections','Member-to-member','var(--amber)')+
      '</div>'+
      '<div class="grid g4" style="margin-bottom:16px">'+
        stat(inv.total||0,'Invites sent','Email campaign','var(--text2)')+
        stat(inv.consented||0,'Said yes',(inv.total?Math.round((inv.consented||0)/inv.total*100):0)+'% of invited','var(--green)')+
        stat(inv.provisioned||0,'Profiles built','Concierge','var(--blue)')+
        stat((s.pending_claims||0)+(s.pending_reviews||0),'Pending review',(s.pending_claims||0)+' claims · '+(s.pending_reviews||0)+' trust','var(--amber)')+
      '</div>'+
      '<div class="grid g2" style="margin-bottom:16px">'+
        card('New members · last 12 months', monthBars)+
        card('Members by role', barList(s.members_by_role,'var(--blue)'))+
      '</div>'+
      '<div class="grid g2" style="margin-bottom:16px">'+
        card('Pages by type &amp; visibility', barList(s.presences_by_type,'var(--green)'))+
        card('Feed posts by type', barList(s.feed_by_type,'var(--teal)'))+
      '</div>'+
      '<div class="grid g2">'+
        card('Subscriptions by tier', barList(s.subscriptions_by_tier,'var(--gold)'))+
        card('Sign-ups by source', barList(s.signups_by_source,'var(--text2)'))+
      '</div>'+
      '<div style="font-size:10px;color:var(--text4);font-family:var(--mono);margin-top:12px">Computed '+aWhen(s.generated_at)+' · deal rooms '+(s.deal_rooms||0)+' · financing requests '+(s.financing_requests||0)+' · opportunities '+(s.opportunities||0)+'</div>';
  }catch(e){ p.innerHTML = adminErr((e&&e.message)||'Could not compute analytics. Apply supabase/087_admin_console.sql.'); }
}

/* ── Feed moderation — every post in the network feed (migration 086), with
   admin delete (delete_signal allows owner OR admin). ─────────────────────── */
var FEED_LBL={update:'Update',event:'Event',deal:'Deal / Offer',offering:'Offer',market_view:'Market view',project:'Project',story:'Story',referral:'Referral',working_on:'Working on',showcase:'Showcase',seeking_intro:'Seeking intro'};
async function loadFeedAdmin(p){
  p.innerHTML = adminLoading('Loading feed…');
  try{
    var c = await window.PegSB.ready;
    var r = await c.rpc('get_network_feed',{p_limit:50});
    if (r.error) throw r.error;
    var rows = r.data || [];
    if (!rows.length){ p.innerHTML = adminEmpty('◎','The feed is empty','Member posts appear here as they are published at <a href="/feed">/feed</a>. You can remove any post from this tab.'); return; }
    window.__feedRows = rows;
    p.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px">'+
        '<div style="font-size:11px;color:var(--text3);font-family:var(--mono)">Latest '+rows.length+' post(s) · <a href="/feed" target="_blank" style="color:var(--blue)">Open the feed →</a></div>'+
        '<a class="btn btn-ghost btn-sm" href="/feed" target="_blank">Post as admin</a>'+
      '</div>'+
      tbl(['Author','Type','Post','Likes','Posted','Actions'], rows.map(function(x){
        var who = '<a href="'+aesc(x.author_slug?'/u/'+encodeURIComponent(x.author_slug):'/public-profile.html?id='+x.user_id)+'" target="_blank" style="color:var(--text);font-weight:600">'+aesc(x.author_name)+'</a>'+(x.author_company?'<div style="font-size:11px;color:var(--text3)">'+aesc(x.author_company)+'</div>':'');
        var body = (x.title?'<div style="font-weight:600;color:var(--text)">'+aesc(x.title)+'</div>':'')+'<div style="max-width:420px;white-space:pre-wrap;word-break:break-word;font-size:12.5px;line-height:1.5">'+aesc((x.content||'').length>220?(x.content||'').slice(0,220)+'…':(x.content||''))+'</div>'+
          (x.event_at?'<div style="font-size:11px;color:var(--gold);margin-top:3px">📅 '+aesc(aWhen(x.event_at))+(x.event_location?' · '+aesc(x.event_location):'')+'</div>':'')+
          (x.link_url?'<div style="font-size:11px;margin-top:3px"><a href="'+aesc(x.link_url)+'" target="_blank" rel="noopener noreferrer nofollow" style="color:var(--blue)">↗ '+aesc(x.link_url.replace(/^https?:\/\//,'').slice(0,48))+'</a></div>':'')+
          (x.image_url?'<div style="font-size:11px;margin-top:3px"><a href="'+aesc(x.image_url)+'" target="_blank" rel="noopener noreferrer" style="color:var(--text3)">🖼 image</a></div>':'');
        return [ who, chip(aesc(FEED_LBL[x.signal_type]||x.signal_type||'update'), x.signal_type==='event'?'b-trial':'b-none'), body, String(x.like_count||0), aWhen(x.created_at),
          '<div style="white-space:nowrap"><a class="btn btn-ghost btn-sm" href="/feed?post='+aesc(x.id)+'" target="_blank">View</a> <button class="btn btn-ghost btn-sm" style="margin-left:6px;color:#c0392b;border-color:#c0392b" onclick="feedDelete(\''+aesc(x.id)+'\')">Delete</button></div>' ];
      }));
  }catch(e){ p.innerHTML = adminErr((e&&e.message)||'Could not load the feed. Apply supabase/086_network_feed.sql.'); }
}
window.feedDelete=async function(id){
  var x=(window.__feedRows||[]).filter(function(r){return r.id===id;})[0]||{};
  if(!confirm('Delete this post by '+(x.author_name||'a member')+'?\n\nIt is removed from the feed and from their profile. This cannot be undone.')) return;
  try{
    var c=await window.PegSB.ready;
    var r=await c.rpc('delete_signal',{p_id:id});
    if(r.error) throw r.error;
    if(!(r.data&&r.data.ok)){ alert('Could not delete this post.'); return; }
    loadFeedAdmin(document.getElementById('apanel'));
  }catch(e){ alert('Delete failed: '+((e&&e.message)||e)); }
};

/* ── Invites — the consent-first email campaign (pn_invite_consent, migration
   085). Read-only funnel + list; consented rows are provisioned automatically
   by the concierge-build function every 15 minutes. ────────────────────────── */
var INV_FILTER='all';
/* ── Deal Requests — deals sent through the Lender Matcher (/find-a-lender).
   admin_list_deal_requests is admin-only; every DB value is escaped. ── */
var DR_TYPES={residential_purchase:'Home purchase (1–4 units)',residential_refi:'Refinance (1–4 units)',dscr_rental:'DSCR / rental property',fix_flip:'Fix & flip',bridge:'Bridge loan',construction:'Construction',multifamily:'Multifamily (5+ units)',commercial:'Commercial real estate',sba_business:'SBA / business loan'};
function drDealSummary(d){
  d=d||{};
  var amt=Number(d.amount);
  var head=[DR_TYPES[d.type]||d.type||'Deal', amt>0?'$'+Math.round(amt).toLocaleString('en-US'):'', d.state||''].filter(Boolean).map(aesc).join(' · ');
  var more=[d.property,d.timeline].filter(Boolean).map(aesc).join(' · ');
  return '<div style="font-weight:600;color:var(--text)">'+head+'</div>'+
    (more?'<div style="font-size:11px;color:var(--text3);margin-top:2px">'+more+'</div>':'')+
    (d.notes?'<div style="font-size:11px;color:var(--text2);margin-top:4px;max-width:360px;white-space:pre-wrap;word-break:break-word">'+aesc(d.notes)+'</div>':'');
}
async function loadDealRequests(p){
  p.innerHTML = adminLoading('Loading deal requests…');
  try{
    var c = await window.PegSB.ready;
    var r = await c.rpc('admin_list_deal_requests',{p_limit:200});
    if (r.error) { p.innerHTML = adminErr(aesc(r.error.message)); return; }
    var rows = Array.isArray(r.data) ? r.data : [];
    if (!rows.length) { p.innerHTML = adminEmpty('◇','No deal requests yet','Deals members send to lenders from the Lender Matcher (/find-a-lender) appear here, with the lenders each one was sent to.'); return; }
    p.innerHTML = '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">'+rows.length+' most recent</div>'+
      tbl(['When','Requester','Deal','Shared?','Sent to'], rows.map(function(q){
        var targets=Array.isArray(q.targets)?q.targets:[];
        return [
          '<span style="white-space:nowrap">'+aesc(aWhen(q.created_at))+'</span>',
          '<div style="font-weight:600;color:var(--text)">'+aesc(q.requester||'Member')+'</div>'+(q.requester_email?'<div style="font-size:11px;color:var(--text3)">'+aesc(q.requester_email)+'</div>':''),
          drDealSummary(q.deal),
          q.share_contact?chip('Shared','b-active'):chip('Private','b-none'),
          '<div style="font-size:11px;color:var(--text2);max-width:280px">'+(targets.length?targets.map(aesc).join(', '):'—')+'</div>'
        ];
      }));
  }catch(e){ p.innerHTML = adminErr(aesc((e&&e.message)||'Could not load deal requests')); }
}
async function loadInvites(p){
  p.innerHTML = adminLoading('Loading invite campaign…');
  try{
    var c = await window.PegSB.ready;
    var res = await c.from('pn_invite_consent')
      .select('id,email,full_name,company,city,state,source,status,consented_at,opted_out_at,provisioned_at,profile_id,send_count,last_sent_at,created_at,delivery_status')
      .order('created_at',{ascending:false}).limit(6000);
    if (res.error) { p.innerHTML = adminErr(res.error.message); return; }
    var all = res.data || [];
    window.__invAll = all;
    // Rows queued for the global outreach but not yet emailed are not "invited" yet.
    var rows = all.filter(function(r){ return !!r.last_sent_at || r.status!=='invited'; });
    window.__invRows = rows;
    var queued = all.length - rows.length;
    var n=function(st){ return rows.filter(function(r){ return r.status===st; }).length; };
    var prov = rows.filter(function(r){ return !!r.provisioned_at; }).length;
    var lastSent = rows.reduce(function(m,r){ return (r.last_sent_at && (!m || r.last_sent_at>m)) ? r.last_sent_at : m; }, null);
    function stat(v,l,m,color){ return '<div class="stat" style="--accent:'+color+'"><div class="stat-v">'+v+'</div><div class="stat-l">'+l+'</div>'+(m?'<div class="stat-m" style="color:'+color+'">'+m+'</div>':'')+'</div>'; }
    var pills=[['all','All'],['consented','Said yes'],['invited','No response'],['opted_out','Opted out']].map(function(f){ return '<div class="toggle-opt '+(INV_FILTER===f[0]?'on':'')+'" style="font-size:11px" onclick="invFilter(\''+f[0]+'\')">'+f[1]+'</div>'; }).join('');
    /* Global outreach control (pn_settings 'outreach_global', run hourly by outreach-sender). */
    var ctl='';
    try{
      var st=await c.from('pn_settings').select('value').eq('key','outreach_global').maybeSingle();
      var s=st&&st.data&&st.data.value;
      if(s){
        window.__outreachSettings=s;
        var src=all.filter(function(r){ return r.source===s.source; });
        var sentN=src.filter(function(r){ return !!r.last_sent_at; }).length;
        var bounced=src.filter(function(r){ return r.delivery_status==='bounced'; }).length;
        var compl=src.filter(function(r){ return r.delivery_status==='complained'; }).length;
        var today=new Date().toISOString().slice(0,10);
        var sentToday=src.filter(function(r){ return r.last_sent_at && r.last_sent_at.slice(0,10)===today; }).length;
        var day=Math.floor((Date.now()-new Date(s.start_date+'T00:00:00Z').getTime())/864e5), cap=0;
        (s.ramp||[]).forEach(function(x){ if(day>=x.from_day) cap=x.cap; });
        ctl='<div class="card" style="margin-bottom:16px"><div class="card-body" style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">'+
          '<div style="flex:1;min-width:260px"><div style="font-weight:600;color:var(--text)">Global outreach '+(s.paused?chip('Paused','b-cancel'):chip('Running','b-active'))+'</div>'+
          '<div style="font-size:12px;color:var(--text3);margin-top:4px;line-height:1.5">'+(s.paused&&s.paused_reason?'Reason: '+aesc(s.paused_reason)+'<br>':'')+
          'Starts '+aesc(s.start_date)+' · today’s cap '+(day<0?0:cap)+' · sent today '+sentToday+' · window '+aesc((s.send_hours_utc||[]).join('–'))+' UTC<br>'+
          queued+' queued · '+sentN+' sent · '+bounced+' bounced'+(sentN?' ('+(100*bounced/sentN).toFixed(1)+'%)':'')+' · '+compl+' complaints · auto-pause at '+Math.round((s.max_bounce_rate||0.05)*100)+'% bounces</div></div>'+
          '<button class="btn '+(s.paused?'btn-pri':'btn-ghost')+' btn-sm" onclick="outreachToggle()">'+(s.paused?'Resume outreach':'Pause outreach')+'</button></div></div>';
      }
    }catch(_){}
    p.innerHTML = ctl+
      '<div class="grid g4" style="margin-bottom:16px">'+
        stat(rows.length,'Invited','Last send '+aDate(lastSent),'var(--text2)')+
        stat(n('consented'),'Said yes',(rows.length?Math.round(n('consented')/rows.length*100):0)+'% of invited','var(--green)')+
        stat(prov,'Profiles built','Concierge (auto, every 15 min)','var(--blue)')+
        stat(n('opted_out'),'Opted out','Suppressed from future sends','var(--amber)')+
      '</div>'+
      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px">'+
        '<div style="display:flex;gap:4px">'+pills+'</div>'+
        '<input id="inv-search" placeholder="Search name, email, company…" oninput="invRender()" style="flex:1;min-width:220px;max-width:360px;padding:8px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg1);color:var(--text);font-size:12.5px">'+
        '<button class="btn btn-ghost btn-sm" onclick="invExport()">↓ CSV</button>'+
      '</div>'+
      '<div id="inv-tbl"></div>'+
      '<div style="font-size:11px;color:var(--text3);margin-top:10px;line-height:1.5">Consent-first: a profile is only built after the invitee clicks <b>Yes</b> in the email. Opted-out addresses are never contacted again. Reminder sends are scheduled from the operations session, not from this screen.</div>';
    invRender();
  }catch(e){ p.innerHTML = adminErr((e&&e.message)||'Could not load invites. Apply supabase/087_admin_console.sql.'); }
}
window.outreachToggle=async function(){
  var s=window.__outreachSettings; if(!s) return;
  var next=!s.paused;
  if(!confirm(next?'Pause the global outreach? No further invitations will be sent until you resume.':'Resume the global outreach? Sending continues at the ramped daily cap inside the send window.')) return;
  s.paused=next; if(next){ s.paused_reason='paused by admin'; s.paused_at=new Date().toISOString(); } else { delete s.paused_reason; delete s.paused_at; }
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('pn_settings').update({value:s,updated_at:new Date().toISOString()}).eq('key','outreach_global');
    if(r.error) throw r.error;
    loadInvites(document.getElementById('apanel'));
  }catch(e){ alert('Could not update: '+((e&&e.message)||e)); }
};
window.invFilter=function(f){ INV_FILTER=f; var host=document.getElementById('apanel'); [].forEach.call(host.querySelectorAll('.toggle-opt'),function(el){ el.classList.toggle('on', el.getAttribute('onclick')==="invFilter('"+f+"')"); }); invRender(); };
window.invRender=function(){
  var host=document.getElementById('inv-tbl'); if(!host) return;
  var q=((document.getElementById('inv-search')||{}).value||'').toLowerCase().trim();
  var rows=(window.__invRows||[]).filter(function(r){ return INV_FILTER==='all' || r.status===INV_FILTER; })
    .filter(function(r){ return !q || ((r.full_name||'')+' '+(r.email||'')+' '+(r.company||'')+' '+(r.city||'')).toLowerCase().indexOf(q)!==-1; });
  if(!rows.length){ host.innerHTML='<div style="padding:24px;text-align:center;color:var(--text3);font-size:12px">No matches.</div>'; return; }
  var STC={consented:'b-active',invited:'b-none',opted_out:'b-cancel'}, STL={consented:'Said yes',invited:'No response',opted_out:'Opted out'};
  host.innerHTML='<div style="font-size:11px;color:var(--text3);margin-bottom:8px;font-family:var(--mono)">'+rows.length+' shown</div>'+tbl(
    ['Name','Email','Location','Status','Said yes','Profile','Sends','Last sent'],
    rows.map(function(r){
      return [
        '<span style="font-weight:600;color:var(--text)">'+aesc(r.full_name||'—')+'</span>'+(r.company?'<div style="font-size:11px;color:var(--text3)">'+aesc(r.company)+'</div>':''),
        '<span style="font-family:var(--mono);font-size:11.5px">'+aesc(r.email)+'</span>',
        aesc([r.city,r.state].filter(Boolean).join(', ')||'—'),
        chip(STL[r.status]||aesc(r.status), STC[r.status]||'b-none'),
        aWhen(r.consented_at),
        r.provisioned_at ? '<a href="/public-profile.html?id='+aesc(r.profile_id||'')+'" target="_blank" style="color:var(--green)">✓ built '+aesc(aDate(r.provisioned_at))+'</a>' : (r.status==='consented'?'<span style="color:var(--amber)">queued</span>':'—'),
        String(r.send_count||0),
        aWhen(r.last_sent_at)
      ];
    }));
};
window.invExport=function(){
  var rows=window.__invRows||[]; if(!rows.length) return;
  var cols=['full_name','email','company','city','state','status','consented_at','opted_out_at','provisioned_at','send_count','last_sent_at','source','created_at'];
  var csv=[cols.join(',')].concat(rows.map(function(r){ return cols.map(function(k){ var v=r[k]==null?'':String(r[k]); return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; }).join(','); })).join('\n');
  var a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'})); a.download='pegasus-invites-'+new Date().toISOString().slice(0,10)+'.csv'; document.body.appendChild(a); a.click(); a.remove();
};

/* ── Homepage "Event of the Month" editor (homepage_events; admin ALL via RLS
   045). The homepage shows the next active event by date. ──────────────────── */
async function loadHomepageEvent(p){
  p.innerHTML = adminLoading('Loading homepage events…');
  try{
    var c = await window.PegSB.ready;
    var res = await c.from('homepage_events').select('*').order('event_date',{ascending:false}).limit(50);
    if (res.error) { p.innerHTML = adminErr(res.error.message); return; }
    var rows = res.data || [];
    window.__hpeRows = rows;
    p.innerHTML =
      '<div class="grid g2" style="align-items:start">'+
        '<div class="card"><div class="card-head"><div class="card-title" id="hpe-form-title">New event</div></div><div class="card-body" id="hpe-form"></div></div>'+
        '<div class="card"><div class="card-head"><div class="card-title">Events ('+rows.length+')</div></div><div class="card-body" style="padding:0">'+
          (rows.length ? rows.map(function(e){
            return '<div style="display:flex;justify-content:space-between;gap:10px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--border)">'+
              '<div style="min-width:0"><div style="font-weight:600;color:var(--text);font-size:13px">'+aesc(e.title||'(untitled)')+' '+(e.active?chip('active','b-active'):chip('inactive','b-none'))+'</div>'+
              '<div style="font-size:11px;color:var(--text3);margin-top:2px">'+aesc(e.event_date||'no date')+(e.event_time?' · '+aesc(String(e.event_time).slice(0,5)):'')+(e.event_type?' · '+aesc(e.event_type):'')+(e.host?' · '+aesc(e.host):'')+'</div></div>'+
              '<div style="white-space:nowrap"><button class="btn btn-ghost btn-sm" onclick="hpeEdit(\''+aesc(e.id)+'\')">Edit</button> <button class="btn btn-ghost btn-sm" style="margin-left:4px" onclick="hpeToggle(\''+aesc(e.id)+'\','+(e.active?'false':'true')+')">'+(e.active?'Deactivate':'Activate')+'</button></div>'+
            '</div>';
          }).join('') : '<div style="padding:24px;text-align:center;color:var(--text3);font-size:12px">No homepage events yet.</div>')+
        '</div></div>'+
      '</div>'+
      '<div style="font-size:11px;color:var(--text3);margin-top:10px;line-height:1.5">The homepage shows the next <b>active</b> event by date (or the most recent active one if none is upcoming). Member-posted events live in the <a href="/feed?type=event" target="_blank" style="color:var(--blue)">Network Feed</a>.</div>';
    hpeForm(null);
  }catch(e){ p.innerHTML = adminErr(e.message); }
}
function hpeForm(e){
  e=e||{}; var host=document.getElementById('hpe-form'); if(!host) return;
  var t=document.getElementById('hpe-form-title'); if(t) t.textContent=e.id?'Edit event':'New event';
  function f(label,name,type,val,extra){ return '<label style="display:block;font-size:10px;font-family:var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--text3);margin:10px 0 4px">'+label+'</label>'+(type==='textarea'?'<textarea id="hpe-'+name+'" rows="3" style="width:100%;padding:9px 11px;border:1px solid var(--border);border-radius:8px;background:var(--bg1);color:var(--text);font-size:13px;font-family:inherit">'+aesc(val||'')+'</textarea>':'<input id="hpe-'+name+'" type="'+type+'" value="'+aesc(val||'')+'" '+(extra||'')+' style="width:100%;padding:9px 11px;border:1px solid var(--border);border-radius:8px;background:var(--bg1);color:var(--text);font-size:13px">'); }
  host.innerHTML=
    '<input type="hidden" id="hpe-id" value="'+aesc(e.id||'')+'">'+
    f('Title','title','text',e.title,'maxlength="140"')+
    '<div class="grid g2" style="gap:10px">'+f('Date','event_date','date',e.event_date)+f('Time','event_time','time',e.event_time?String(e.event_time).slice(0,5):'')+'</div>'+
    '<div class="grid g2" style="gap:10px">'+f('Type (e.g. Webinar)','event_type','text',e.event_type,'maxlength="60"')+f('Host','host','text',e.host,'maxlength="120"')+'</div>'+
    f('Speaker','speaker','text',e.speaker,'maxlength="120"')+
    f('Description','description','textarea',e.description)+
    '<div class="grid g2" style="gap:10px">'+f('Button label','cta_label','text',e.cta_label||'Register →','maxlength="40"')+f('Button link','cta_url','url',e.cta_url)+'</div>'+
    '<label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text2);margin:12px 0"><input type="checkbox" id="hpe-active" '+(e.active!==false?'checked':'')+'> Active (eligible to show on the homepage)</label>'+
    '<div style="display:flex;gap:8px"><button class="btn btn-pri btn-sm" onclick="hpeSave()">'+(e.id?'Save changes':'Create event')+'</button>'+(e.id?'<button class="btn btn-ghost btn-sm" onclick="hpeForm(null)">New event</button>':'')+'</div>'+
    '<div id="hpe-msg" style="font-size:11.5px;color:var(--text3);margin-top:8px;min-height:14px"></div>';
}
window.hpeForm=hpeForm;
window.hpeEdit=function(id){ var e=(window.__hpeRows||[]).filter(function(x){return x.id===id;})[0]; if(e){ hpeForm(e); var h=document.getElementById('hpe-form'); if(h) h.scrollIntoView({block:'nearest',behavior:'smooth'}); } };
window.hpeSave=async function(){
  var g=function(id){ var el=document.getElementById('hpe-'+id); return el?el.value.trim():''; };
  var msg=document.getElementById('hpe-msg');
  var obj={ title:g('title'), event_date:g('event_date')||null, event_time:g('event_time')||null, event_type:g('event_type')||null, host:g('host')||null, speaker:g('speaker')||null, description:g('description')||null, cta_label:g('cta_label')||null, cta_url:g('cta_url')||null, active:!!(document.getElementById('hpe-active')||{}).checked };
  if(!obj.title){ msg.textContent='Add a title.'; return; }
  if(obj.cta_url && !/^https?:\/\/|^\//i.test(obj.cta_url)){ msg.textContent='The button link must start with https:// or /'; return; }
  var id=g('id'); if(id) obj.id=id;
  try{
    var c=await window.PegSB.ready;
    var r=await c.from('homepage_events').upsert(obj).select('id');
    if(r.error) throw r.error;
    if(window.Pegasus&&Pegasus.toast) Pegasus.toast('✓','var(--green-dim)',id?'Event updated':'Event created','It shows on the homepage when active and upcoming.');
    loadHomepageEvent(document.getElementById('apanel'));
  }catch(e){ msg.textContent='Could not save: '+((e&&e.message)||e); }
};
window.hpeToggle=async function(id,on){
  try{ var c=await window.PegSB.ready; var r=await c.from('homepage_events').update({active:!!on}).eq('id',id); if(r.error) throw r.error; loadHomepageEvent(document.getElementById('apanel')); }
  catch(e){ alert('Could not update: '+((e&&e.message)||e)); }
};

/* ── Member Log — sign-up audit trail (member_log; admin read via RLS 045). ── */
async function loadMemberLog(p){
  p.innerHTML = adminLoading('Loading member log…');
  try{
    var c = await window.PegSB.ready;
    var res = await c.from('member_log').select('id,user_id,full_name,email,role,signup_method,access_code,tier,created_at').order('created_at',{ascending:false}).limit(300);
    if (res.error) { p.innerHTML = adminErr(res.error.message); return; }
    var rows = res.data || [];
    if (!rows.length){ p.innerHTML = adminEmpty('☰','No log entries yet','Every sign-up is recorded here with its method, access code, and tier.'); return; }
    p.innerHTML = '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-family:var(--mono)">'+rows.length+' most recent sign-up(s)</div>'+tbl(
      ['When','Name','Email','Role','Method','Access code','Tier',''],
      rows.map(function(r){ return [ aWhen(r.created_at), '<span style="font-weight:600;color:var(--text)">'+aesc(r.full_name||'—')+'</span>', '<span style="font-family:var(--mono);font-size:11.5px">'+aesc(r.email||'—')+'</span>', aesc((r.role||'—').replace(/_/g,' ')), aesc(r.signup_method||'—'), aesc(r.access_code||'—'), aesc(r.tier||'—'), r.user_id?'<a class="btn btn-ghost btn-sm" href="/public-profile.html?id='+aesc(r.user_id)+'" target="_blank">View</a>':'' ]; }));
  }catch(e){ p.innerHTML = adminErr(e.message); }
}

/* Platform Health manual: prepended above the live panel so the admin
   can see how to run a manual check and how to enable the weekly sweep. */
var HEALTH_MANUAL_HTML =
  '<div class="card" style="margin-bottom:16px;border:1px solid var(--border)">'+
    '<div class="card-head" style="padding:14px 18px;border-bottom:1px solid var(--border)">'+
      '<div class="card-title" style="font-weight:600">How to run the Platform Health check</div>'+
    '</div>'+
    '<div class="card-body" style="padding:18px;font-size:13px;line-height:1.6;color:var(--text2)">'+
      '<div style="margin-bottom:14px">'+
        '<div style="font-weight:600;color:var(--text);margin-bottom:4px">\u2022 Run a check now (manual)</div>'+
        'Scroll to the panel below and click <span style="font-family:var(--mono);background:var(--bg2);padding:2px 7px;border-radius:4px">\u21fa Re-run</span> '+
        '(or <span style="font-family:var(--mono);background:var(--bg2);padding:2px 7px;border-radius:4px">Run Health Check</span> if no checks have run yet). '+
        'The check tests Supabase connectivity, RLS policies, data integrity, link health, and recent uploads. Results are saved to the <code>health_reports</code> table and exportable as JSON/CSV.'+
      '</div>'+
      '<div style="margin-bottom:14px">'+
        '<div style="font-weight:600;color:var(--text);margin-bottom:4px">\u2022 Enable the weekly automated check (one-time setup)</div>'+
        'In Supabase \u2192 SQL Editor, run the contents of <code>supabase/schedule_health.sql</code>. '+
        'That schedules a <code>pg_cron</code> job to call the <code>scheduled-health-check</code> Netlify function once a week. '+
        'Once active, the panel below shows <em>"Watchdog active"</em> and the last automated run date. '+
        'If you ever see <em>"Automated weekly sweep last ran N days ago \u2014 pg_cron may be stopped"</em>, the cron job has stalled and needs to be re-scheduled.'+
      '</div>'+
      '<div>'+
        '<div style="font-weight:600;color:var(--text);margin-bottom:4px">\u2022 Export and share a report</div>'+
        'After a check completes, use <span style="font-family:var(--mono);background:var(--bg2);padding:2px 7px;border-radius:4px">\u2193 JSON</span>, '+
        '<span style="font-family:var(--mono);background:var(--bg2);padding:2px 7px;border-radius:4px">\u2193 CSV</span>, or '+
        '<span style="font-family:var(--mono);background:var(--bg2);padding:2px 7px;border-radius:4px">\u2295 Copy</span> in the panel below.'+
      '</div>'+
    '</div>'+
  '</div>';

/* ── AI Infrastructure & Energy — moderation + market intelligence ─────────── */
async function loadInfraModeration(p){
  p.innerHTML='<div style="padding:30px;color:var(--text3);font-size:12px">Loading infrastructure queue…</div>';
  var c; try{ c=await window.PegSB.ready; }catch(e){ p.innerHTML='<div class="banner bn-cancel"><div class="banner-msg">🔴 <span>Supabase unavailable.</span></div></div>'; return; }
  var st = window.__infraStatus || 'pending';
  var filters=['pending','verified','published','rejected','all'];
  var head='<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">'+filters.map(function(f){return '<div class="toggle-opt '+(f===st?'on':'')+'" style="font-size:11px" onclick="infraFilter(\''+f+'\')">'+f+'</div>';}).join('')+'</div>';
  var r=await c.rpc('admin_get_infra_queue',{p_status: st==='all'?null:st, p_limit:200});
  if(r&&r.error){ p.innerHTML=head+'<div class="banner bn-cancel"><div class="banner-msg">🔴 <span>'+aesc(r.error.message||'Error')+'</span></div></div>'; return; }
  var rows=(r&&r.data)||[];
  function money(n){ if(n==null)return''; n=Number(n); if(!isFinite(n)||n<=0)return''; if(n>=1e9)return '$'+(Math.round(n/1e8)/10)+'B'; if(n>=1e6)return '$'+(Math.round(n/1e5)/10)+'M'; return '$'+Math.round(n/1e3)+'K'; }
  var body = rows.length ? rows.map(function(x){
    var facts=[]; if(x.mw_capacity)facts.push(x.mw_capacity+' MW cap'); if(x.it_load_mw)facts.push(x.it_load_mw+' MW IT'); if(x.power_status)facts.push('power: '+x.power_status); if(x.acreage)facts.push(x.acreage+' ac'); if(x.building_sqft)facts.push(Number(x.building_sqft).toLocaleString()+' sqft'); if(x.price_disclosed&&(x.asking_price||x.budget))facts.push(money(x.asking_price||x.budget));
    var contact=[x.contact_name,x.contact_email,x.contact_phone].filter(Boolean).join(' · ');
    return '<div class="card" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">'+
      '<div style="flex:1;min-width:240px"><div style="font-size:9px;font-family:var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--text3)">'+aesc(x.category)+' · '+aesc(x.verification_status)+(x.transaction_type?' · '+aesc(x.transaction_type):'')+'</div>'+
      '<div style="font-size:15px;color:var(--text);font-weight:600;margin:3px 0">'+aesc(x.title)+'</div>'+
      '<div style="font-size:12px;color:var(--text3)">'+aesc([x.location,x.market].filter(Boolean).join(' · '))+'</div>'+
      (x.summary?'<div style="font-size:12.5px;color:var(--text2);margin-top:6px;line-height:1.5">'+aesc(x.summary)+'</div>':'')+
      (facts.length?'<div style="font-size:11.5px;color:var(--text2);margin-top:8px">'+aesc(facts.join('  ·  '))+'</div>':'')+
      '<div style="font-size:11.5px;color:var(--text2);margin-top:8px;padding:8px 10px;background:var(--bg2);border:1px solid var(--border);border-radius:8px"><b>Private (admin-only):</b> '+(contact?aesc(contact):'—')+(x.evidence_url?' · <a href="'+aesc(x.evidence_url)+'" target="_blank" rel="noopener">evidence ↗</a>':' · no evidence link')+'</div></div>'+
      '<div style="display:flex;flex-direction:column;gap:6px;min-width:150px">'+
        (x.verification_status!=='published'?'<button class="btn btn-pri btn-sm" onclick="infraModerate(\''+x.id+'\',\'published\')">Approve &amp; publish</button>':'<button class="btn btn-ghost btn-sm" onclick="infraModerate(\''+x.id+'\',\'pending\')">Unpublish</button>')+
        '<button class="btn btn-ghost btn-sm" onclick="infraModerate(\''+x.id+'\',\'rejected\')">Reject…</button>'+
        '<button class="btn btn-ghost btn-sm" onclick="infraHistory(\''+x.id+'\')">History</button>'+
        (x.slug?'<a class="btn btn-ghost btn-sm" href="/infrastructure/listing/'+encodeURIComponent(x.slug)+'" target="_blank">Preview</a>':'')+
      '</div></div><div id="infra-hist-'+x.id+'"></div></div>';
  }).join('') : adminEmpty('🏗','No '+st+' infrastructure listings','Submitted assets and requirements appear here for verification. Approve to publish, reject with a reason, or unpublish. Nothing publishes automatically.');
  p.innerHTML=head+body;
  loadInfraSignals(p);
}
window.infraFilter=function(f){ window.__infraStatus=f; loadInfraModeration(document.getElementById('apanel')); };
window.infraModerate=async function(id,status){
  var note=null;
  if(status==='rejected'){ note=prompt('Reason for rejection (sent to the lister):',''); if(note===null) return; }
  var c=await window.PegSB.ready;
  var r=await c.rpc('admin_moderate_infra',{p_id:id,p_status:status,p_note:note});
  if(r&&r.error){ alert('Failed: '+((r.error&&r.error.message)||'error')); return; }
  loadInfraModeration(document.getElementById('apanel'));
};
window.infraHistory=async function(id){
  var host=document.getElementById('infra-hist-'+id); if(!host) return;
  if(host.innerHTML){ host.innerHTML=''; return; }
  var c=await window.PegSB.ready; var r=await c.rpc('admin_get_infra_events',{p_id:id}); var ev=(r&&!r.error&&r.data)||[];
  host.innerHTML='<div style="margin-top:10px;border-top:1px solid var(--border);padding-top:10px;font-size:11.5px;color:var(--text2)">'+(ev.length?ev.map(function(e){return '<div style="padding:3px 0">'+aesc(String(e.created_at||'').replace('T',' ').slice(0,16))+' — <b>'+aesc(e.action)+'</b> '+aesc((e.from_status||'·')+'→'+(e.to_status||'·'))+(e.note?' · '+aesc(e.note):'')+'</div>';}).join(''):'No history yet.')+'</div>';
};
async function loadInfraSignals(p){
  var c=await window.PegSB.ready;
  var r=await c.from('infra_market_signals').select('*').order('created_at',{ascending:false}).limit(50);
  var rows=(r&&!r.error&&r.data)||[];
  var form='<div class="card" style="margin-top:22px"><div style="font-weight:600;color:var(--text);margin-bottom:6px">Market Intelligence — publish a public signal</div>'+
    '<div style="font-size:11.5px;color:var(--text3);margin-bottom:10px">Public, sourced market intelligence shown in the Market Intelligence section. These are context only and <b>never</b> become marketplace listings.</div>'+
    '<input id="sig_title" placeholder="Headline" style="width:100%;margin-bottom:6px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);color:var(--text)">'+
    '<textarea id="sig_summary" placeholder="Short summary (from public sources)" style="width:100%;min-height:50px;margin-bottom:6px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);color:var(--text)"></textarea>'+
    '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px"><input id="sig_source" placeholder="Source name" style="flex:1;min-width:120px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);color:var(--text)"><input id="sig_url" placeholder="Source URL" style="flex:2;min-width:160px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);color:var(--text)"><input id="sig_date" type="date" style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);color:var(--text)"></div>'+
    '<button class="btn btn-pri btn-sm" onclick="infraAddSignal()">Publish signal</button></div>';
  var list = rows.length ? '<div class="card" style="margin-top:12px">'+rows.map(function(s){return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;border-top:1px solid var(--border);padding:8px 0;font-size:12px"><div><b>'+aesc(s.title)+'</b> <span style="color:var(--text3)">'+aesc((s.source_name||'')+(s.signal_date?' · '+s.signal_date:''))+'</span> '+(s.is_published?'<span class="badge green">published</span>':'<span class="badge">draft</span>')+'</div><button class="btn btn-ghost btn-sm" onclick="infraToggleSignal(\''+s.id+'\','+(!s.is_published)+')">'+(s.is_published?'Unpublish':'Publish')+'</button></div>';}).join('')+'</div>' : '';
  p.insertAdjacentHTML('beforeend', form+list);
}
window.infraAddSignal=async function(){
  var c=await window.PegSB.ready;
  var payload={title:(document.getElementById('sig_title').value||'').trim(),summary:(document.getElementById('sig_summary').value||'').trim(),source_name:(document.getElementById('sig_source').value||'').trim(),source_url:(document.getElementById('sig_url').value||'').trim(),signal_date:document.getElementById('sig_date').value||null,is_published:true};
  if(!payload.title){ alert('Add a headline.'); return; }
  var r=await c.rpc('admin_create_infra_signal',{p:payload});
  if(r&&r.error){ alert('Failed: '+((r.error&&r.error.message)||'error')); return; }
  loadInfraModeration(document.getElementById('apanel'));
};
window.infraToggleSignal=async function(id,pub){ var c=await window.PegSB.ready; var r=await c.rpc('admin_set_infra_signal_published',{p_id:id,p_pub:pub}); if(r&&r.error){alert('Failed: '+((r.error&&r.error.message)||'error'));return;} loadInfraModeration(document.getElementById('apanel')); };

window.aShow=function(s){[...document.querySelectorAll('#atabs .toggle-opt')].forEach(e=>e.classList.toggle('on',e.textContent===s));const p=document.getElementById('apanel');
  if(s==='Dashboard'){ loadDashboard(p); return; }
  if(s==='Users'){ loadUsers(p); return; }
  if(s==='Pegasus AI'){ loadPegasusAI(p); return; }
  if(s==='Private Network'){ loadPrivateNetwork(p); return; }
  if(s==='Capital Pipeline'){ loadCapitalPipeline(p); return; }
  if(s==='Capital Metrics'){ loadCapitalMetrics(p); return; }
  if(s==='Direct Lending'){ loadDirectLending(p); return; }
  if(s==='PN Capital Leads'){ loadPnQualify(p); return; }
  if(s==='Intelligence'){ loadDealIntel(p); return; }
  if(s==='Investors'){ loadInvestors(p); return; }
  if(s==='AI Companies'){ loadAiStartups(p); return; }
  if(s==='Intro Requests'){ loadIntroRequests(p); return; }
  if(s==='Funding'){ loadFunding(p); return; }
  if(s==='Investment Matches'){ loadInvMatches(p); return; }
  if(s==='Claims'){ loadClaims(p); return; }
  if(s==='Deal Requests'){ loadDealRequests(p); return; }
  if(s==='Duplicates'){ loadDuplicates(p); return; }
  if(s==='Directory'){ loadDirectory(p); return; }
  if(s==='Infrastructure'){ loadInfraModeration(p); return; }
  if(s==='Subscriptions'){ loadSubscriptions(p); return; }
  if(s==='Feed'){ loadFeedAdmin(p); return; }
  if(s==='Invites'){ loadInvites(p); return; }
  if(s==='Homepage Event'){ loadHomepageEvent(p); return; }
  if(s==='Member Log'){ loadMemberLog(p); return; }
  if(s==='Deal Rooms'){ loadDealRooms(p); return; }
  if(s==='Lender Profiles'){ loadLenders(p); return; }
  if(s==='Growth Partner Submissions'){ loadSubmissions(p); return; }
  if(s==='Match Activity'){ loadMatches(p); return; }
  if(s==='Analytics'){ loadAnalytics(p); return; }
  if(s==='Access System'){
    if(window.PegAccessAdmin){ PegAccessAdmin.render(p); }
    else { p.innerHTML='<div class="banner bn-cancel"><div class="banner-msg">🔴 <span>access-admin.js not loaded.</span></div></div>'; }
    return;
  }
  if(s==='Platform Health'){
    if(window.PegHealth){
      /* How-to instructions ABOVE the live panel — admin can see how to
         run a check manually and how to enable the weekly automated sweep. */
      p.innerHTML = HEALTH_MANUAL_HTML;
      var live = document.createElement('div');
      p.appendChild(live);
      PegHealth.renderPanel(live);
    } else {
      p.innerHTML = HEALTH_MANUAL_HTML + '<div class="banner bn-cancel"><div class="banner-msg">⚠️ <span>health-monitor.js not loaded — the live panel below won\'t render. Check that the script tag is present in this page.</span></div></div>';
    }
    return;
  }
  if(s==='Manual Review'){ loadReview(p); return; }
  if(s==='Schema & Repair'){ loadSchemaRepair(p); return; }
};

/* ── Schema & Repair Center ───────────────────────────────────────────────────
   Calls the admin-only health_check_schema() RPC (migration 062) and renders a
   plain-English status for every required table, column, and RPC, with copy-able
   safe additive repair SQL for anything missing. Read-only: never auto-applies
   destructive changes. */
var REPAIR_SQL = {
  'notifications.kind':
    "-- Repair: add the missing notifications.kind column (safe, additive)\n"+
    "alter table public.notifications add column if not exists kind text;\n"+
    "update public.notifications set kind='info' where kind is null;\n"+
    "-- Or apply the full migration: supabase/061_notifications_kind_compat.sql",
  'notifications.title': "alter table public.notifications add column if not exists title text;",
  'notifications.body':  "alter table public.notifications add column if not exists body text;",
  'notifications.link':  "alter table public.notifications add column if not exists link text;",
  'notifications.read':  "alter table public.notifications add column if not exists read boolean default false;"
};
var FN_MIGRATION = {
  send_member_connection:'supabase/060_member_connections.sql (or 061 for the resilient version)',
  respond_member_connection:'supabase/060_member_connections.sql',
  get_my_connection_requests:'supabase/060_member_connections.sql',
  get_my_connections:'supabase/060_member_connections.sql',
  get_member_connections_for_profile:'supabase/060_member_connections.sql',
  get_connection_state_with:'supabase/060_member_connections.sql',
  count_connection_requests_new:'supabase/060_member_connections.sql',
  create_notification:'supabase/021_referrals_notifications.sql (or 061 for the resilient version)',
  create_opportunity:'supabase/054_opportunities.sql',
  create_engagement_request:'supabase/055_engagement_requests.sql',
  get_public_presentations:'supabase/058_public_presentations.sql',
  health_check_schema:'supabase/062_health_check_schema.sql'
};
var TABLE_MIGRATION = {
  member_connections:'supabase/060_member_connections.sql',
  engagement_requests:'supabase/055_engagement_requests.sql',
  opportunities:'supabase/054_opportunities.sql',
  presences:'supabase/047_presence_graph_foundation.sql',
  notifications:'supabase/021_referrals_notifications.sql'
};
function srEsc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function srPill(ok){ return ok
  ? '<span class="badge b-active">OK</span>'
  : '<span class="badge" style="background:#fdecea;color:#c0392b">Broken</span>'; }
window.srCopy=function(key){
  var sql = window.__SR_SQL && window.__SR_SQL[key];
  if(!sql) return;
  try{ if(navigator.clipboard) navigator.clipboard.writeText(sql); }catch(e){}
  if(window.Pegasus&&Pegasus.toast) Pegasus.toast('⧉','var(--green-dim)','Repair SQL copied','Paste it into Supabase → SQL Editor.');
};
async function loadSchemaRepair(p){
  p.innerHTML='<div class="card"><div class="card-body" style="padding:18px">'+
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">'+
      '<div><div style="font-family:var(--serif);font-size:18px;color:var(--text)">Schema &amp; Repair Center</div>'+
      '<div style="font-size:12.5px;color:var(--text3);margin-top:3px;max-width:640px">Detects missing tables, columns, and RPC functions this database depends on. Repairs are offered as safe, additive SQL you copy and run in Supabase — nothing is applied automatically.</div></div>'+
      '<button class="btn btn-pri btn-sm" onclick="loadSchemaRepair(document.getElementById(\'apanel\'))">Re-run Health Check</button>'+
    '</div></div></div>'+
    '<div id="srBody" style="margin-top:14px"><div class="card"><div class="card-body" style="padding:24px;text-align:center;color:var(--text3);font-size:12px">Running schema health check…</div></div></div>';
  var body=document.getElementById('srBody');
  window.__SR_SQL = {};
  try{
    var sb=await window.PegSB.ready;
    var r=await sb.rpc('health_check_schema');
    if(r.error) throw r.error;
    var rep=r.data||{};
    if(!rep.ok){
      body.innerHTML='<div class="banner bn-cancel"><div class="banner-msg">🔒 <span>'+srEsc(rep.message||'Not authorized.')+'</span></div></div>';
      return;
    }
    var html='';

    /* Summary */
    var broken=[];
    (rep.tables||[]).forEach(function(t){ if(!t.exists) broken.push('table '+t.name); });
    (rep.columns||[]).forEach(function(c){ if(!c.exists) broken.push('column '+c.table+'.'+c.column); });
    (rep.functions||[]).forEach(function(f){ if(!f.exists) broken.push('function '+f.name+'()'); });
    html += broken.length
      ? '<div class="banner bn-cancel" style="margin-bottom:14px"><div class="banner-msg">🔴 <span>'+broken.length+' issue'+(broken.length===1?'':'s')+' detected. Apply the suggested migrations below, then re-run.</span></div></div>'
      : '<div class="banner bn-active" style="margin-bottom:14px"><div class="banner-msg">🟢 <span>All required tables, columns, and functions are present. Pegasus is production-ready.</span></div></div>';

    /* Tables */
    html+='<div class="card" style="margin-bottom:12px"><div class="card-head"><div class="card-title">Database Tables</div></div><div class="card-body"><table class="tbl"><tbody>';
    (rep.tables||[]).forEach(function(t){
      var fix='';
      if(!t.exists){ var mig=TABLE_MIGRATION[t.name]||'the relevant migration'; fix='<div style="font-size:11px;color:var(--text3)">Apply '+srEsc(mig)+'</div>'; }
      html+='<tr><td style="font-family:var(--mono);font-size:12px">'+srEsc(t.name)+'</td><td>'+srPill(t.exists)+'</td><td>'+fix+'</td></tr>';
    });
    html+='</tbody></table></div></div>';

    /* Columns */
    html+='<div class="card" style="margin-bottom:12px"><div class="card-head"><div class="card-title">Columns</div></div><div class="card-body"><table class="tbl"><tbody>';
    (rep.columns||[]).forEach(function(c){
      var key=c.table+'.'+c.column; var fix='';
      if(!c.exists){
        var sql=REPAIR_SQL[key] || ('alter table public.'+c.table+' add column if not exists '+c.column+' text;');
        window.__SR_SQL[key]=sql;
        fix='<button class="btn btn-ghost btn-sm" onclick="srCopy(\''+key+'\')">Copy repair SQL</button>';
      }
      html+='<tr><td style="font-family:var(--mono);font-size:12px">'+srEsc(key)+'</td><td>'+srPill(c.exists)+'</td><td>'+fix+'</td></tr>';
    });
    html+='</tbody></table></div></div>';

    /* Functions */
    html+='<div class="card" style="margin-bottom:12px"><div class="card-head"><div class="card-title">RPC Functions</div></div><div class="card-body"><table class="tbl"><tbody>';
    (rep.functions||[]).forEach(function(f){
      var fix='';
      if(!f.exists){ var mig=FN_MIGRATION[f.name]||'the relevant migration'; fix='<div style="font-size:11px;color:var(--text3)">Apply '+srEsc(mig)+'</div>'; }
      html+='<tr><td style="font-family:var(--mono);font-size:12px">'+srEsc(f.name)+'()</td><td>'+srPill(f.exists)+'</td><td>'+fix+'</td></tr>';
    });
    html+='</tbody></table></div></div>';

    /* Feature readiness — derived from the checks above */
    function feat(name, ok){ return '<tr><td>'+srEsc(name)+'</td><td>'+srPill(ok)+'</td></tr>'; }
    function hasFn(n){ return (rep.functions||[]).some(function(f){return f.name===n&&f.exists;}); }
    function hasTbl(n){ return (rep.tables||[]).some(function(t){return t.name===n&&t.exists;}); }
    function hasCol(t,c){ return (rep.columns||[]).some(function(x){return x.table===t&&x.column===c&&x.exists;}); }
    html+='<div class="card"><div class="card-head"><div class="card-title">Feature Readiness</div></div><div class="card-body"><table class="tbl"><tbody>'+
      feat('Opportunity system', hasTbl('opportunities')&&hasFn('create_opportunity'))+
      feat('Engagement requests', hasTbl('engagement_requests')&&hasFn('create_engagement_request'))+
      feat('Connection requests', hasTbl('member_connections')&&hasFn('send_member_connection'))+
      feat('Notification system', hasTbl('notifications')&&hasCol('notifications','kind')&&hasFn('create_notification'))+
      feat('Public live strip', hasFn('get_recent_network_activity')&&hasFn('get_public_presentations'))+
      '</tbody></table></div></div>';

    body.innerHTML=html;
  }catch(e){
    body.innerHTML='<div class="banner bn-cancel"><div class="banner-msg">⚠️ <span>Could not run the schema health check'+
      ((e&&e.message)?': '+srEsc(e.message):'')+'. Apply <span style="font-family:var(--mono)">supabase/062_health_check_schema.sql</span> and try again.</span></div></div>';
  }
}
aShow('Dashboard');

});
