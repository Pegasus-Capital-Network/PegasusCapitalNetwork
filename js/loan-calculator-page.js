
(function(){
  if (window.Pegasus && typeof Pegasus.mountPublic === 'function') {
    Pegasus.boot(function(){ Pegasus.mountPublic(''); });
  }
  var C = window.PegCalc;
  if (!C) return;

  var STATES = ['CA','TX','FL','NY','AZ','CO','GA','NC','WA','NJ','PA','TN','IL','OH','MI','VA','MD','MA','NV','UT','SC','AL','AK','AR','CT','DE','DC','HI','ID','IN','IA','KS','KY','LA','ME','MN','MS','MO','MT','NE','NH','NM','ND','OK','OR','RI','SD','VT','WV','WI','WY'];
  var ASSETS = ['SFR','2-4 Units','Multifamily','Commercial','Mixed-Use','Land'];

  var META = {
    'dscr': {
      loanUrl: '/loans/dscr-rental',
      loanLabel: 'Browse DSCR rental lenders'
    },
    'fix-and-flip': {
      loanUrl: '/loans/fix-and-flip',
      loanLabel: 'Browse Fix & Flip lenders'
    },
    'bridge': {
      loanUrl: '/loans/bridge',
      loanLabel: 'Browse Bridge lenders'
    },
    'construction': {
      loanUrl: '/loans/new-construction',
      loanLabel: 'Browse Construction lenders'
    }
  };

  var STATE = {
    dscr: { propertyValue: 550000, ltvPct: 75, ratePct: 7.25, amort: '30yr_fixed', monthlyRent: 4500, annualTaxes: 5800, annualInsurance: 1800, monthlyHoa: 0, state: 'FL', asset: 'SFR' },
    'fix-and-flip': { purchasePrice: 350000, rehabBudget: 95000, arv: 585000, purchaseLtcPct: 85, rehabFundPct: 100, ratePct: 10.5, pointsPct: 2, holdMonths: 6, sellCostPct: 7, state: 'TX', asset: 'SFR' },
    bridge: { asIsValue: 2000000, stabilizedValue: 2650000, ltvPct: 75, ratePct: 9.75, pointsPct: 1.5, termMonths: 12, reserveMonths: 3, exit: 'refinance', state: 'CA', asset: 'Multifamily' },
    construction: { landValue: 450000, buildBudget: 1350000, completedValue: 2450000, ltcPct: 80, ratePct: 10.25, pointsPct: 1.75, buildMonths: 14, avgDrawPct: 55, exit: 'sale', state: 'CA', asset: 'SFR' }
  };

  function detectInitialTab(){
    var p = (location.pathname || '').toLowerCase();
    var q = new URLSearchParams(location.search || '').get('tab') || '';
    var cand = q.toLowerCase();
    if (!cand) {
      if (p.indexOf('fix-and-flip') !== -1 || p.indexOf('flip') !== -1) cand = 'fix-and-flip';
      else if (p.indexOf('bridge') !== -1) cand = 'bridge';
      else if (p.indexOf('construction') !== -1) cand = 'construction';
      else if (p.indexOf('dscr') !== -1) cand = 'dscr';
    }
    return Object.prototype.hasOwnProperty.call(META, cand) ? cand : 'dscr';
  }

  var activeTab = document.body.getAttribute('data-calculator') || detectInitialTab();
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];}); }
  function stOpts(sel){ return STATES.map(function(s){ return '<option value="'+s+'"'+(s===sel?' selected':'')+'>'+s+'</option>'; }).join(''); }
  function asOpts(sel){ return ASSETS.map(function(a){ return '<option value="'+esc(a)+'"'+(a===sel?' selected':'')+'>'+esc(a)+'</option>'; }).join(''); }

  function renderInputs(){
    var s = STATE[activeTab];
    var el = document.getElementById('lc-inputs');
    var html = '';
    if (activeTab === 'dscr') {
      html = '<div class="lc-sect">DSCR Property &amp; Loan Inputs</div><div class="lc-fgrid">'
        + numField('propertyValue', 'Property value / purchase ($)', s.propertyValue, 10000)
        + rangeField('ltvPct', 'Target LTV (%)', s.ltvPct, 40, 85, 1, s.ltvPct + '%')
        + numField('monthlyRent', 'Gross monthly rent ($)', s.monthlyRent, 100)
        + numField('ratePct', 'Interest rate (%)', s.ratePct, 0.125)
        + '<div class="lc-field"><label class="lc-label" for="f_amort">Amortization</label><select class="lc-select" id="f_amort" data-k="amort">'
          + '<option value="30yr_fixed"'+(s.amort==='30yr_fixed'?' selected':'')+'>30-Year Fixed (P&amp;I)</option>'
          + '<option value="30yr_io"'+(s.amort==='30yr_io'?' selected':'')+'>30-Year (10-Yr Interest Only)</option>'
          + '<option value="40yr_fixed"'+(s.amort==='40yr_fixed'?' selected':'')+'>40-Year Fixed (P&amp;I)</option>'
        + '</select></div>'
        + numField('annualTaxes', 'Annual property taxes ($)', s.annualTaxes, 250)
        + numField('annualInsurance', 'Annual insurance ($)', s.annualInsurance, 100)
        + numField('monthlyHoa', 'Monthly HOA / dues ($)', s.monthlyHoa, 25)
        + '<div class="lc-field"><label class="lc-label" for="f_state">Property state</label><select class="lc-select" id="f_state" data-k="state">'+stOpts(s.state)+'</select></div>'
        + '<div class="lc-field"><label class="lc-label" for="f_asset">Property type</label><select class="lc-select" id="f_asset" data-k="asset">'+asOpts(s.asset)+'</select></div>'
        + '</div>';
    } else if (activeTab === 'fix-and-flip') {
      html = '<div class="lc-sect">Fix &amp; Flip Acquisition &amp; Rehab Inputs</div><div class="lc-fgrid">'
        + numField('purchasePrice', 'Purchase price ($)', s.purchasePrice, 10000)
        + numField('rehabBudget', 'Rehab / renovation budget ($)', s.rehabBudget, 5000)
        + numField('arv', 'After-Repair Value / ARV ($)', s.arv, 10000)
        + rangeField('purchaseLtcPct', 'Purchase financing (%)', s.purchaseLtcPct, 60, 95, 5, s.purchaseLtcPct + '%')
        + rangeField('rehabFundPct', 'Rehab funded (%)', s.rehabFundPct, 50, 100, 10, s.rehabFundPct + '%')
        + numField('ratePct', 'Interest rate (%, I/O)', s.ratePct, 0.25)
        + numField('pointsPct', 'Origination points (%)', s.pointsPct, 0.25)
        + numField('holdMonths', 'Hold period (months)', s.holdMonths, 1)
        + numField('sellCostPct', 'Selling &amp; closing costs (% ARV)', s.sellCostPct, 0.5)
        + '<div class="lc-field"><label class="lc-label" for="f_state">Property state</label><select class="lc-select" id="f_state" data-k="state">'+stOpts(s.state)+'</select></div>'
        + '<div class="lc-field"><label class="lc-label" for="f_asset">Property type</label><select class="lc-select" id="f_asset" data-k="asset">'+asOpts(s.asset)+'</select></div>'
        + '</div>';
    } else if (activeTab === 'bridge') {
      html = '<div class="lc-sect">Bridge Acquisition / Refinance Inputs</div><div class="lc-fgrid">'
        + numField('asIsValue', 'As-is property value ($)', s.asIsValue, 50000)
        + numField('stabilizedValue', 'Stabilized / exit value ($)', s.stabilizedValue, 50000)
        + rangeField('ltvPct', 'Target As-Is LTV (%)', s.ltvPct, 40, 85, 1, s.ltvPct + '%')
        + numField('ratePct', 'Interest rate (%, I/O)', s.ratePct, 0.25)
        + numField('pointsPct', 'Origination points (%)', s.pointsPct, 0.25)
        + numField('termMonths', 'Loan term (months)', s.termMonths, 3)
        + numField('reserveMonths', 'Interest reserve (months)', s.reserveMonths, 1)
        + '<div class="lc-field"><label class="lc-label" for="f_exit">Exit strategy</label><select class="lc-select" id="f_exit" data-k="exit">'
          + '<option value="refinance"'+(s.exit==='refinance'?' selected':'')+'>Refinance (Perm / DSCR)</option>'
          + '<option value="sale"'+(s.exit==='sale'?' selected':'')+'>Sale</option>'
        + '</select></div>'
        + '<div class="lc-field"><label class="lc-label" for="f_state">Property state</label><select class="lc-select" id="f_state" data-k="state">'+stOpts(s.state)+'</select></div>'
        + '<div class="lc-field"><label class="lc-label" for="f_asset">Property type</label><select class="lc-select" id="f_asset" data-k="asset">'+asOpts(s.asset)+'</select></div>'
        + '</div>';
    } else {
      html = '<div class="lc-sect">Ground-Up Construction Inputs</div><div class="lc-fgrid">'
        + numField('landValue', 'Land value / purchase ($)', s.landValue, 25000)
        + numField('buildBudget', 'Hard + soft build budget ($)', s.buildBudget, 25000)
        + numField('completedValue', 'Completed value / ARV ($)', s.completedValue, 50000)
        + rangeField('ltcPct', 'Target Loan-to-Cost / LTC (%)', s.ltcPct, 50, 90, 5, s.ltcPct + '%')
        + numField('ratePct', 'Interest rate (%)', s.ratePct, 0.25)
        + numField('pointsPct', 'Origination points (%)', s.pointsPct, 0.25)
        + numField('buildMonths', 'Construction timeline (months)', s.buildMonths, 1)
        + numField('avgDrawPct', 'Average draw utilization (%)', s.avgDrawPct, 5)
        + '<div class="lc-field"><label class="lc-label" for="f_state">Property state</label><select class="lc-select" id="f_state" data-k="state">'+stOpts(s.state)+'</select></div>'
        + '<div class="lc-field"><label class="lc-label" for="f_asset">Property type</label><select class="lc-select" id="f_asset" data-k="asset">'+asOpts(s.asset)+'</select></div>'
        + '</div>';
    }
    el.innerHTML = html;
    el.querySelectorAll('input,select').forEach(function(inp){
      inp.addEventListener('input', onInputChange);
      inp.addEventListener('change', onInputChange);
    });
  }

  function numField(key, label, val, step){
    return '<div class="lc-field"><label class="lc-label" for="f_'+key+'">'+label+'</label>'
      + '<input class="lc-input" id="f_'+key+'" data-k="'+key+'" type="number" step="'+(step||1)+'" value="'+esc(val)+'"></div>';
  }
  function rangeField(key, label, val, min, max, step, disp){
    return '<div class="lc-field"><label class="lc-label" for="f_'+key+'"><span>'+label+'</span><b id="rv_'+key+'">'+esc(disp)+'</b></label>'
      + '<input class="lc-range" id="f_'+key+'" data-k="'+key+'" type="range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+esc(val)+'"></div>';
  }

  function onInputChange(e){
    var el = e.target;
    var k = el.getAttribute('data-k');
    if (!k) return;
    var s = STATE[activeTab];
    s[k] = (el.tagName === 'SELECT') ? el.value : parseFloat(el.value || '0');
    var rv = document.getElementById('rv_' + k);
    if (rv) rv.textContent = (s[k] || 0) + '%';
    renderResults();
  }

  function renderResults(){
    var s = STATE[activeTab];
    var m = META[activeTab];
    var res, heroK, heroV, metrics, ctaSummary;

    if (activeTab === 'dscr') {
      res = C.calcDSCR(s);
      heroK = 'Debt Service Coverage Ratio (DSCR)';
      heroV = res.dscr.toFixed(2) + 'x';
      metrics = [
        [C.fmtUsd(res.loanAmount), 'Loan amount (' + C.fmtPct(res.ltvPct, 1) + ' LTV)'],
        [C.fmtUsd(res.monthlyPitia) + '/mo', 'Total monthly PITIA'],
        [C.fmtUsd(res.netCashFlow) + '/mo', 'Estimated net cash flow'],
        [C.fmtUsd(res.maxLoan125), 'Max loan @ 1.25x DSCR']
      ];
      ctaSummary = 'Send your ' + C.fmtUsd(res.loanAmount) + ' DSCR scenario (' + res.dscr.toFixed(2) + 'x DSCR · ' + s.state + ') to matching lenders.';
    } else if (activeTab === 'fix-and-flip') {
      res = C.calcFixFlip(s);
      heroK = 'Projected Net Profit · ' + C.fmtPct(res.roiPct, 1) + ' ROI';
      heroV = C.fmtUsd(res.netProfit);
      metrics = [
        [C.fmtUsd(res.totalLoan), 'Total loan (' + C.fmtPct(res.ltarvPct, 1) + ' LTARV)'],
        [C.fmtUsd(res.cashAtClosing), 'Estimated cash at closing'],
        [C.fmtPct(res.ltcPct, 1), 'Loan-to-Cost (LTC)'],
        [C.fmtUsd(res.holdingInterest), 'Est. interest (' + res.holdMonths + ' mo)']
      ];
      ctaSummary = 'Match your ' + C.fmtUsd(res.totalLoan) + ' fix & flip loan (' + C.fmtPct(res.ltarvPct, 1) + ' LTARV · ' + s.state + ') with active lenders.';
    } else if (activeTab === 'bridge') {
      res = C.calcBridge(s);
      heroK = 'Estimated Monthly Interest-Only Payment';
      heroV = C.fmtUsd(res.monthlyIO) + '/mo';
      metrics = [
        [C.fmtUsd(res.loanAmount), 'Bridge loan (' + C.fmtPct(res.asIsLtvPct, 1) + ' As-Is LTV)'],
        [C.fmtUsd(res.netProceeds), 'Est. net proceeds after reserve & pts'],
        [C.fmtPct(res.stabilizedLtvPct, 1), 'Stabilized / exit LTV'],
        [C.fmtUsd(res.totalCapitalCost), 'Total interest + points (' + res.termMonths + ' mo)']
      ];
      ctaSummary = 'Match your ' + C.fmtUsd(res.loanAmount) + ' bridge loan (' + C.fmtPct(res.asIsLtvPct, 1) + ' LTV · ' + s.state + ') with active bridge lenders.';
    } else {
      res = C.calcConstruction(s);
      heroK = 'Estimated Construction Loan';
      heroV = C.fmtUsd(res.loanAmount);
      metrics = [
        [C.fmtPct(res.completedLtvPct, 1), 'Completed LTV (' + C.fmtPct(res.ltcPct, 1) + ' LTC)'],
        [C.fmtUsd(res.borrowerEquity), 'Borrower equity required'],
        [C.fmtUsd(res.interestCarry), 'Est. draw-weighted interest'],
        [C.fmtUsd(res.devProfit), 'Projected dev profit (' + C.fmtPct(res.profitMarginPct, 1) + ')']
      ];
      ctaSummary = 'Match your ' + C.fmtUsd(res.loanAmount) + ' construction project (' + C.fmtPct(res.ltcPct, 1) + ' LTC · ' + s.state + ') with active lenders.';
    }

    var scenarioUrl = C.buildScenarioUrl(activeTab, res, { state: s.state, asset: s.asset, exit: s.exit });
    var out = document.getElementById('lc-results');
    out.innerHTML =
      '<div class="lc-hero-stat">'
        + '<div class="lc-hero-k">' + esc(heroK) + '</div>'
        + '<div class="lc-hero-v">' + esc(heroV) + '</div>'
        + '<span class="lc-badge ' + esc(res.tier) + '">' + esc(res.tierLabel) + '</span>'
      + '</div>'
      + '<div class="lc-metrics">'
        + metrics.map(function(row){ return '<div class="lc-m"><b>'+esc(row[0])+'</b><span>'+esc(row[1])+'</span></div>'; }).join('')
      + '</div>'
      + '<div class="lc-cta-box">'
        + '<div class="lc-cta-t">Ready to see real lender quotes?</div>'
        + '<div class="lc-cta-s">' + esc(ctaSummary) + ' Free · no referral fees · all numbers pre-filled.</div>'
        + '<a class="lc-cta-btn" id="lc-match-cta" href="' + esc(scenarioUrl) + '">Match this deal with active lenders →</a>'
        + '<div class="lc-links">'
          + '<a href="' + esc(m.loanUrl) + '">' + esc(m.loanLabel) + ' →</a>'
          + ((activeTab === 'fix-and-flip' || activeTab === 'construction') ? '<a href="/inspections">Find draw inspector by ZIP →</a>' : '')
          + '<a href="/lenders">Explore lender directory →</a>'
        + '</div>'
      + '</div>';
  }


  renderInputs();
  renderResults();
})();
