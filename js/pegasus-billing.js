/* PEGASUS v69 — Founding Member Access & Billing Status UI (100% Free during launch) */
(function(){
  const P=window.Pegasus, TIERS=window.PEG_TIERS, FEATS=window.PEG_FEATS;
  const fmtDate=iso=>iso?new Date(iso).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'—';
  const days=iso=>iso?Math.max(0,Math.ceil((new Date(iso)-new Date())/864e5)):0;
  const normTier=t=>({free:'starter',founding:'starter',starter:'starter',pro:'pro',professional:'pro',gold:'gold',institutional:'gold'})[String(t||'starter').toLowerCase()]||'starter';
  const esc=s=>P&&P.esc?P.esc(s):String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

  function hasLegacyCustomer(s){
    return Boolean(s && s.stripe_customer_id && s.stripe_customer_id!=='cus_demo');
  }

  function stateBanner(){
    const s=P.session.subscription||{};
    if(s.status==='past_due' && hasLegacyCustomer(s)) return `<div class="banner bn-past"><div class="banner-msg">⚠ <span><b>Billing notice.</b> Open the Stripe Portal to review or cancel any prior subscription.</span></div><button class="btn btn-sm btn-ghost" onclick="PegBilling.portal()">Open Billing Portal →</button></div>`;
    if(s.status==='trialing' && hasLegacyCustomer(s)){const d=days(s.trial_end);const chargeDate=s.trial_end?fmtDate(s.trial_end):'your trial end date';return `<div class="banner bn-trial"><div class="banner-msg">🎁 <span><b>Trial active${d?` — ${d} day${d===1?'':'s'} left`:''}.</b> Manage or cancel anytime before ${chargeDate}.</span></div><button class="btn btn-sm btn-ghost" onclick="PegBilling.portal()">Manage →</button></div>`;}
    return '';
  }

  function membershipCard(){
    const s=P.session.subscription||{}, t=normTier(P.session.tier), m=TIERS[t]||TIERS.starter;
    const legacyCustomer=hasLegacyCustomer(s);
    return `<div class="card"><div class="card-head"><div class="card-title">⬢ Membership Access</div><span class="badge b-active">100% Free</span></div><div class="card-body">
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:16px">
        <div style="width:46px;height:46px;border-radius:12px;background:rgba(31,157,85,0.12);border:1px solid rgba(31,157,85,0.28);display:flex;align-items:center;justify-content:center;font-size:20px;color:var(--green,#1f9d55)">⬢</div>
        <div><div style="font-size:17px;font-family:var(--serif);font-weight:300">${esc(m.name||'Founding Member')}</div><div style="font-size:11px;color:var(--green,#1f9d55);font-family:var(--mono)">Founding Member Access · $0/mo · No card required</div></div></div>
      <div class="kv"><span class="kv-k">Current plan</span><span class="kv-v">Founding Member — 100% Free</span></div>
      <div class="kv"><span class="kv-k">Billing status</span><span class="kv-v">No credit card required · No active charges</span></div>
      <div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap">
        <a class="btn btn-pri" style="flex:1;justify-content:center" href="/featured">Apply for Free Founding Spotlight →</a>
        ${legacyCustomer?`<button class="btn btn-ghost" style="flex:1;justify-content:center" onclick="PegBilling.portal()">Manage Prior Billing</button>`:`<a class="btn btn-ghost" style="flex:1;justify-content:center" href="/dashboard.html">Open Workspace</a>`}
      </div></div></div>`;
  }

  function billingStatusCards(){
    const st=P.store?P.store.get():{};
    const isDemo=Boolean(P.session.demo || st.mode==='demo');
    const s=P.session.subscription||{};
    const legacyCustomer=!isDemo && hasLegacyCustomer(s);

    const pmBody = legacyCustomer
      ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px;background:var(--bg2);border:1px solid var(--border);border-radius:var(--r2)">
          <div>
            <div style="font-size:13px;font-weight:600;color:var(--text)">Prior Stripe billing profile found</div>
            <div style="font-size:11.5px;color:var(--text2);margin-top:3px">Pegasus Capital Network is 100% Free during launch. You can review or cancel any legacy billing record in Stripe.</div>
          </div>
          <button class="btn btn-ghost btn-sm" onclick="PegBilling.portal()">Open Stripe Portal →</button>
        </div>`
      : `<div style="padding:14px;background:var(--bg2);border:1px solid var(--border);border-radius:var(--r2);font-size:12.5px;color:var(--text2);line-height:1.55">
          <div style="font-weight:600;color:var(--text);margin-bottom:4px">No payment method required</div>
          Founding Member Access is <b>100% Free</b> during launch — zero credit card required and no recurring membership charges.
        </div>`;

    const invBody = legacyCustomer
      ? `<div style="padding:14px;background:var(--bg2);border:1px solid var(--border);border-radius:var(--r2);font-size:12.5px;color:var(--text2);line-height:1.55">
          <div style="font-weight:600;color:var(--text);margin-bottom:4px">Stripe Customer Portal</div>
          View any historical receipts or billing records directly in the Stripe Customer Portal.
          <div style="margin-top:12px"><button class="btn btn-ghost btn-sm" onclick="PegBilling.portal()">View Billing History in Stripe →</button></div>
        </div>`
      : `<div style="padding:14px;background:var(--bg2);border:1px solid var(--border);border-radius:var(--r2);font-size:12.5px;color:var(--text2);line-height:1.55">
          <div style="font-weight:600;color:var(--text);margin-bottom:4px">No active paid subscription or invoices</div>
          Your account has full Founding Member Access at <b>$0/month</b>. No invoices have been issued.
        </div>`;

    return `<div class="grid g2" style="margin-top:24px">
      <div class="card"><div class="card-head"><div class="card-title">Payment Method</div><span class="badge b-active">Not Required</span></div><div class="card-body">${pmBody}</div></div>
      <div class="card"><div class="card-head"><div class="card-title">Billing History &amp; Invoices</div>${legacyCustomer?'<span class="link" onclick="PegBilling.portal()">Stripe Portal →</span>':''}</div><div class="card-body">${invBody}</div></div>
    </div>`;
  }

  function dealRoomCard(){
    const u=P.session.usage||{rooms:0};
    return `<div class="stat" style="--accent:var(--green)"><div class="stat-ic">◈</div><div class="stat-v" style="font-size:18px;font-family:var(--serif);font-weight:300;color:var(--green)">Included Free</div><div class="stat-l">NDA Deal Rooms (50MB Vault)</div><div class="stat-m" style="color:var(--text3)">${u.rooms} active workspaces</div></div>`;
  }

  function aiCard(){
    const u=P.session.usage||{aiUsed:0};
    return `<div class="stat" style="--accent:var(--green)"><div class="stat-ic">🧠</div><div class="stat-v">${u.aiUsed} <small>queries</small></div><div class="stat-l">AI Intelligence · Founding Access</div><div class="stat-m" style="color:var(--green)">Included free during launch</div></div>`;
  }

  function matchCard(){
    return `<div class="stat" style="--accent:var(--blue)"><div class="stat-ic">◎</div><div class="stat-v" style="font-size:18px;font-family:var(--serif);font-weight:300;color:var(--blue-lt)">Active</div><div class="stat-l">Match Engine</div><div class="stat-m" style="color:var(--text3)">Founding Member access</div></div>`;
  }

  function plans(){
    const feats = (FEATS && FEATS.starter) || [];
    const st = P.store ? P.store.get() : {};
    const signedIn = st && st.mode === 'live' && st.user && st.user.id && st.user.id !== 'demo';
    return `<div class="grid g2" style="align-items:stretch">
      <div class="plan feat" style="margin:0">
        <div class="plan-tag pt-cur">100% Free During Launch</div>
        <div class="plan-name">Founding Member Access</div>
        <div class="plan-blurb">Full platform access — zero credit card required</div>
        <div class="plan-price">$0<sub>/mo</sub></div>
        <div class="plan-per">Free during launch · Founding Members keep early-adopter perks</div>
        <ul class="plan-feats">${feats.map(([f,on])=>`<li class="${on?'':'off'}">${esc(f)}</li>`).join('')}</ul>
        ${signedIn
          ? '<a class="plan-btn pb-cur" style="display:block;text-align:center;text-decoration:none" href="/dashboard.html">Active on Your Account — Open Workspace →</a>'
          : '<a class="plan-btn pb-sol" style="display:block;text-align:center;text-decoration:none" href="/signup.html">Join Free — No Credit Card Required →</a>'}
      </div>
      <div class="plan" style="margin:0;display:flex;flex-direction:column;justify-content:space-between">
        <div>
          <div class="plan-tag pt-pop">Complimentary · Apply Online</div>
          <div class="plan-name">Founding Spotlight &amp; Future Sponsor Tiers</div>
          <div class="plan-blurb">Visibility for active lenders, partners &amp; early contributors</div>
          <div class="plan-price">Free <sub style="font-size:13px">during launch</sub></div>
          <div class="plan-per">Optional Featured / Institutional sponsor plans will come later</div>
          <ul class="plan-feats">
            <li>Complimentary 30-day Featured Directory Spotlight</li>
            <li>Branded <code>/lend/:slug</code> Event QR &amp; deal intake</li>
            <li>Conference &amp; media barter-first co-marketing</li>
            <li>Founding Members keep early-adopter perks when paid options launch later</li>
          </ul>
        </div>
        <a class="plan-btn pb-out" style="display:block;text-align:center;text-decoration:none" href="/featured">Apply for Free Founding Spotlight →</a>
      </div>
    </div>`;
  }

  async function checkout(){
    P.toast('✓','var(--green-dim)','100% Free during launch','No credit card or checkout is needed — Founding Member Access is completely free right now.');
  }

  async function portal(){
    if(P.session.demo){ P.toast('⚙','var(--blue-dim)','Preview mode','Sign in on the live site to manage any prior billing record.'); return; }
    var st=P.store.get();
    var uid=st.user&&st.user.id;
    if(!uid||uid==='demo'){ P.toast('!','var(--amber-dim)','Sign in required','Please sign in first.'); return; }
    P.toast('⚙','var(--blue-dim)','Opening billing','Checking Stripe billing status…');
    try{
      var res=await fetch('/.netlify/functions/create-portal-session',{
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ userId:uid, origin:window.location.origin })
      });
      var data={}; try{ data=await res.json(); }catch(e){}
      if(res.status===409 || data.error==='no_customer'){
        P.toast('✓','var(--green-dim)','No billing account needed','Founding Member Access is 100% Free — no payment method is on file.');
        return;
      }
      if(!res.ok || !data.url) throw new Error(data.error || ('Billing portal unavailable (HTTP '+res.status+').'));
      window.location.href=data.url;
    }catch(e){
      console.error('[Billing] portal failed:', e);
      P.toast('✗','var(--red,#c0392b)','Could not open billing', (e&&e.message)||'Please try again');
    }
  }

  window.PegBilling={stateBanner,membershipCard,billingStatusCards,dealRoomCard,aiCard,matchCard,plans,checkout,portal};
})();
