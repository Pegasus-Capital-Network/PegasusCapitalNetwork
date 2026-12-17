// Pegasus — invite consent capture (/yes and /unsubscribe).
// A tokenized link from the invite email. /yes records EXPLICIT consent to build
// a concierge profile; /unsubscribe opts the recipient out. Token = capability.

const ORIGIN="https://pegasuscapitalnetwork.com";
function env(name){return globalThis.Netlify?.env?.get(name)||"";}
function cfg(){
  const url=env("SUPABASE_URL"),key=env("SUPABASE_PUBLISHABLE_KEY");
  if(!url||!key) throw new Error("Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY");
  return {url:url.replace(/\/$/,""),key};
}
function esc(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
function cleanToken(v){const s=String(v||"").trim();return /^[A-Za-z0-9_-]{10,128}$/.test(s)?s:"";}
function cleanEmail(v){const s=String(v||"").trim().toLowerCase();return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)?s:"";}
async function rpc(fn,body){
  const {url,key}=cfg();
  const res=await fetch(url+"/rest/v1/rpc/"+fn,{
    method:"POST",
    headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Accept:"application/json"},
    body:JSON.stringify(body)
  });
  if(!res.ok) return {ok:false};
  try{return await res.json();}catch(_){return {ok:false};}
}
function page(title,heading,body){
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta name="robots" content="noindex,nofollow"><title>'+esc(title)+' — Pegasus Capital Network</title>'+
    '<link rel="stylesheet" href="/css/pegasus.css?v=20261216a"><link rel="icon" href="/assets/brand/favicon.ico">'+
    '<style>body{font-family:Arial,sans-serif;background:#0b1626;color:#f4f8fc;margin:0}.wrap{max-width:560px;margin:0 auto;padding:72px 24px;text-align:center}'+
    '.card{background:#101f36;border:1px solid #22344f;border-radius:18px;padding:40px 32px}h1{font-size:26px;margin:0 0 14px}p{color:#adbdd0;line-height:1.6;font-size:15px;margin:10px 0}'+
    'a.btn,button.btn{display:inline-block;margin-top:18px;background:#3a8fe8;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:10px;border:0;cursor:pointer;font-size:15px;font-family:inherit}'+
    '.mark{width:46px;height:46px;margin:0 auto 18px;display:block}</style></head><body><div class="wrap"><div class="card">'+
    '<img class="mark" src="/assets/brand/pegasus-symbol.svg" alt="Pegasus">'+
    '<h1>'+esc(heading)+'</h1>'+body+
    '</div><p style="color:#5b6573;font-size:12px;margin-top:22px">Pegasus Capital Network</p></div><script src="/js/pegasus-watermark.js" defer></script></body></html>';
}
function resp(html,status){return new Response(html,{status:status||200,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow"}});}

// Mail security scanners (Safe Links, Proofpoint, Mimecast…) open every link in
// an email within seconds of delivery. A GET must therefore never change state:
// GET renders a confirmation page; only the POST from its button (or an RFC 8058
// one-click List-Unsubscribe POST) records consent / opt-out.
function confirmForm(action,label,note){
  return '<form method="post" action="'+esc(action)+'" style="margin:0">'+
    '<button class="btn" type="submit">'+esc(label)+'</button></form>'+(note||'');
}

export default async (request)=>{
  const u=new URL(request.url);
  const isPost=request.method==="POST";
  const isOptOut=/\/(unsubscribe|no)\b/.test(u.pathname) || u.searchParams.get("action")==="unsubscribe";
  const token=cleanToken(u.searchParams.get("t")||u.searchParams.get("token"));
  const email=cleanEmail(u.searchParams.get("e")||u.searchParams.get("email"));
  const isDigest=u.searchParams.get("digest")==="1";
  const self=u.pathname+u.search;
  // Weekly digest opt-out (members): flag the profile; also stop invitations.
  if(isDigest && email){
    if(!isPost){
      return resp(page("Unsubscribe","Unsubscribe from the weekly digest?",
        '<p>You’ll stop receiving the weekly network digest. Your profile and account stay as they are.</p>'+
        confirmForm(self,"Unsubscribe")));
    }
    try{ await rpc("record_digest_optout_by_email",{p_email:email}); await rpc("record_invite_optout_by_email",{p_email:email}); }catch(_){}
    return resp(page("Unsubscribed","You’re unsubscribed from the weekly digest",
      '<p>You won’t receive the weekly network digest any more. Your profile and account are unchanged — you can still sign in and use the network as usual.</p>'+
      '<a class="btn" href="/feed">Back to the Network Feed</a>'));
  }
  if(!token && !email){
    return resp(page("Link not valid","This link isn’t valid",
      '<p>The link may be incomplete. Please use the button from your invitation email, or just create your profile directly.</p>'+
      '<a class="btn" href="/signup.html">Create my free profile</a>'),400);
  }
  const optoutFn=token?"record_invite_optout":"record_invite_optout_by_email";
  const arg=token?{p_token:token}:{p_email:email};
  try{
    if(isOptOut){
      if(!isPost){
        return resp(page("Unsubscribe","Unsubscribe from Pegasus invitations?",
          '<p>We won’t send you further invitations, and no profile will be created for you.</p>'+
          confirmForm(self,"Unsubscribe")));
      }
      await rpc(optoutFn,arg);
      if(email){ try{ await rpc("record_digest_optout_by_email",{p_email:email}); }catch(_){} }
      return resp(page("Unsubscribed","You’re unsubscribed",
        '<p>You won’t receive further invitations from Pegasus Capital Network. No profile will be created for you.</p>'));
    }
    if(!isPost){
      const unsub="/unsubscribe"+u.search;
      return resp(page("Build my profile","Build my free Pegasus profile?",
        '<p>Confirm and we’ll start a free Pegasus Capital Network profile for you, then email you a private link to review, complete, and publish it. Nothing is public until you activate it.</p>'+
        confirmForm(self,"Yes, build my profile",
          '<p style="margin-top:18px;font-size:13px">Not interested? <a href="'+esc(unsub)+'" style="color:#adbdd0">Unsubscribe</a></p>')));
    }
    const r=await rpc("confirm_invite_consent",token?{p_token:token}:{p_email:email});
    if(!r||r.ok!==true){
      return resp(page("Link not valid","We couldn’t confirm that link",
        '<p>The link may have expired or already been used. You can still create your profile directly — it only takes two minutes.</p>'+
        '<a class="btn" href="/signup.html">Create my free profile</a>'));
    }
    const name=String(r.name||"").trim();
    return resp(page("Thanks","Thanks"+(name?", "+esc(name.split(/\s+/)[0]):"")+"!",
      '<p>We’re setting up your free Pegasus Capital Network profile. Within about 15 minutes you’ll get an email with a private link to review, complete, and publish it — nothing goes live until you activate it.</p>'+
      '<p>Prefer to do it now?</p>'+
      '<a class="btn" href="/signup.html">Set it up myself</a>'));
  }catch(err){
    console.error("[invite-consent]",err);
    return resp(page("Try again","Something went wrong",
      '<p>Please try the link again shortly, or create your profile directly.</p>'+
      '<a class="btn" href="/signup.html">Create my free profile</a>'),503);
  }
};
