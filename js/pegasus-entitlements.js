/* PEGASUS v69 — Tier entitlements (UX gating mirror of server RLS)
 * Launch mode: 100% FREE Founding Member Access — zero paywalls across the platform.
 * Canonical internal DB keys: starter (Founding Member — Free), pro, gold (Institutional).
 * Aliases 'free' / 'founding' -> starter and 'institutional' -> gold are exposed for callers.
 */
(function(){
  const starter = {
    key:'starter', alias:'free', name:'Founding Member', layer:'100% Free During Launch',
    monthly:0, annual:0, dot:'#1f9d55', color:'var(--green)',
    limits:{ dealRooms:Infinity, aiQueries:Infinity, matchRequests:Infinity, matchEngine:'standard', analytics:'enhanced', featured:false, showcase:10, presences:5 }
  };
  const pro = {
    key:'pro', alias:'pro', name:'Founding Member (Pro)', layer:'100% Free During Launch',
    monthly:0, annual:0, dot:'#3A8FE8', color:'var(--blue-lt)',
    limits:{ dealRooms:Infinity, aiQueries:Infinity, matchRequests:Infinity, matchEngine:'standard', analytics:'enhanced', featured:false, showcase:10, presences:10 }
  };
  const gold = {
    key:'gold', alias:'institutional', name:'Founding Institutional', layer:'Full Network Access · Founding Perks',
    monthly:0, annual:0, dot:'#AA8926', color:'var(--gold)',
    limits:{ dealRooms:Infinity, aiQueries:Infinity, matchRequests:Infinity, matchEngine:'full', analytics:'institutional', featured:true, showcase:25, presences:25 }
  };

  window.PEG_TIERS = {
    starter: starter,
    free: starter,
    founding: starter,
    pro: pro,
    gold: gold,
    institutional: gold,
  };

  const foundingFeats = [
    ['Public professional profile & member directory', 1],
    ['Claim & manage your company presence page', 1],
    ['Unlimited NDA Deal Rooms (50MB private vault)', 1],
    ['DSCR, Fix & Flip, Bridge & Construction calculators', 1],
    ['Infrastructure Deal Monitor & weekly deal briefs', 1],
    ['Construction Inspections draw directory & booking', 1],
    ['Upcoming Events, Network Feed & AI Match Engine', 1],
    ['Eligible for complimentary 30-day Founding Spotlight', 1],
  ];

  window.PEG_FEATS = {
    starter: foundingFeats,
    free: foundingFeats,
    founding: foundingFeats,
    pro: foundingFeats,
    gold: foundingFeats,
    institutional: foundingFeats,
  };
})();
