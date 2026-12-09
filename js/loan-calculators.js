/* ============================================================================
   PEGASUS — Institutional Real Estate Loan Calculators (No-Login Public SEO)
   Covers: DSCR Rental, Fix & Flip, Bridge, and Ground-Up Construction.
   Pure calculation engine exposed on window.PegCalc for unit testing.
   ============================================================================ */
(function () {
  function num(v, fallback) {
    var n = typeof v === 'number' ? v : parseFloat(String(v || '').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? n : (fallback || 0);
  }
  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }
  function fmtUsd(n) {
    var v = Number(n);
    if (!Number.isFinite(v)) return '$0';
    var neg = v < 0;
    var abs = Math.round(Math.abs(v));
    return (neg ? '-$' : '$') + abs.toLocaleString('en-US');
  }
  function fmtPct(n, digits) {
    var v = Number(n);
    if (!Number.isFinite(v)) return '0%';
    var d = digits == null ? 1 : digits;
    return v.toFixed(d).replace(/\.0+$/, '') + '%';
  }
  function monthlyPI(principal, annualRatePct, years) {
    var p = Math.max(0, num(principal, 0));
    if (p <= 0) return 0;
    var r = Math.max(0, num(annualRatePct, 0)) / 100 / 12;
    var n = Math.max(1, Math.round(num(years, 30) * 12));
    if (r === 0) return p / n;
    var pow = Math.pow(1 + r, n);
    return (p * r * pow) / (pow - 1);
  }

  function calcDSCR(input) {
    var value = Math.max(0, num(input.propertyValue, 500000));
    var ltvPct = clamp(num(input.ltvPct, 75), 10, 90);
    var loanAmount = input.loanAmount != null && num(input.loanAmount, 0) > 0
      ? Math.max(0, num(input.loanAmount, 0))
      : Math.round(value * (ltvPct / 100));
    var actualLtv = value > 0 ? (loanAmount / value) * 100 : 0;
    var ratePct = clamp(num(input.ratePct, 7.25), 1, 20);
    var amort = String(input.amort || '30yr_fixed');
    var monthlyRent = Math.max(0, num(input.monthlyRent, 4200));
    var annualTaxes = Math.max(0, num(input.annualTaxes, 5400));
    var annualIns = Math.max(0, num(input.annualInsurance, 1800));
    var monthlyHoa = Math.max(0, num(input.monthlyHoa, 0));

    var monthlyDebt = 0;
    if (amort === '30yr_io') {
      monthlyDebt = loanAmount * (ratePct / 100 / 12);
    } else if (amort === '40yr_fixed') {
      monthlyDebt = monthlyPI(loanAmount, ratePct, 40);
    } else {
      monthlyDebt = monthlyPI(loanAmount, ratePct, 30);
    }
    var monthlyEscrow = annualTaxes / 12 + annualIns / 12 + monthlyHoa;
    var monthlyPitia = monthlyDebt + monthlyEscrow;
    var dscr = monthlyPitia > 0 ? monthlyRent / monthlyPitia : 0;
    var netCashFlow = monthlyRent - monthlyPitia;

    // Max loan at 1.25x DSCR given current rent, escrow, and rate
    var targetDebt = Math.max(0, monthlyRent / 1.25 - monthlyEscrow);
    var maxLoan125 = 0;
    if (targetDebt > 0) {
      if (amort === '30yr_io') {
        maxLoan125 = ratePct > 0 ? targetDebt / (ratePct / 100 / 12) : 0;
      } else {
        var yrs = amort === '40yr_fixed' ? 40 : 30;
        var unitPi = monthlyPI(1, ratePct, yrs);
        maxLoan125 = unitPi > 0 ? targetDebt / unitPi : 0;
      }
    }

    var tier = 'bridge';
    var tierLabel = 'Low DSCR — Bridge or Larger Down Payment Needed';
    if (dscr >= 1.25) {
      tier = 'strong';
      tierLabel = 'Strong Institutional DSCR Fit (1.25x+)';
    } else if (dscr >= 1.0) {
      tier = 'standard';
      tierLabel = 'Standard DSCR Fit (1.00x–1.24x)';
    } else if (dscr >= 0.75) {
      tier = 'stretch';
      tierLabel = 'Sub-1.0x / No-Ratio DSCR Program';
    }

    return {
      propertyValue: Math.round(value),
      loanAmount: Math.round(loanAmount),
      ltvPct: Number(actualLtv.toFixed(1)),
      ratePct: ratePct,
      amort: amort,
      monthlyDebt: Math.round(monthlyDebt),
      monthlyEscrow: Math.round(monthlyEscrow),
      monthlyPitia: Math.round(monthlyPitia),
      monthlyRent: Math.round(monthlyRent),
      netCashFlow: Math.round(netCashFlow),
      dscr: Number(dscr.toFixed(2)),
      maxLoan125: Math.round(maxLoan125),
      tier: tier,
      tierLabel: tierLabel,
    };
  }

  function calcFixFlip(input) {
    var purchase = Math.max(0, num(input.purchasePrice, 350000));
    var rehab = Math.max(0, num(input.rehabBudget, 95000));
    var arv = Math.max(0, num(input.arv, 580000));
    var purchaseLtcPct = clamp(num(input.purchaseLtcPct, 85), 50, 100);
    var rehabFundPct = clamp(num(input.rehabFundPct, 100), 0, 100);
    var ratePct = clamp(num(input.ratePct, 10.5), 3, 24);
    var pointsPct = clamp(num(input.pointsPct, 2), 0, 6);
    var holdMonths = clamp(num(input.holdMonths, 6), 1, 36);
    var sellCostPct = clamp(num(input.sellCostPct, 7), 0, 15);

    var totalProjectCost = purchase + rehab;
    var purchaseAdvance = Math.round(purchase * (purchaseLtcPct / 100));
    var rehabHoldback = Math.round(rehab * (rehabFundPct / 100));
    var totalLoan = purchaseAdvance + rehabHoldback;
    var ltarv = arv > 0 ? (totalLoan / arv) * 100 : 0;
    var ltc = totalProjectCost > 0 ? (totalLoan / totalProjectCost) * 100 : 0;

    var downPayment = Math.max(0, purchase - purchaseAdvance);
    var rehabEquity = Math.max(0, rehab - rehabHoldback);
    var originationFee = Math.round(totalLoan * (pointsPct / 100));
    var buyClosing = Math.round(purchase * 0.015);
    var cashAtClosing = downPayment + rehabEquity + originationFee + buyClosing;

    // Non-Dutch draw interest estimate: 100% of purchase advance + ~55% average rehab draw
    var avgDrawnBalance = purchaseAdvance + rehabHoldback * 0.55;
    var holdingInterest = Math.round(avgDrawnBalance * (ratePct / 100 / 12) * holdMonths);
    var sellingCosts = Math.round(arv * (sellCostPct / 100));
    var totalCosts = totalProjectCost + originationFee + buyClosing + holdingInterest + sellingCosts;
    var netProfit = Math.round(arv - totalCosts);
    var totalCashInvested = Math.max(1, cashAtClosing + holdingInterest);
    var roiPct = (netProfit / totalCashInvested) * 100;
    var annualizedRoiPct = holdMonths > 0 ? roiPct * (12 / holdMonths) : roiPct;

    var tier = 'strong';
    var tierLabel = 'Strong Flip Structure (≤ 70% LTARV)';
    if (ltarv > 75) {
      tier = 'stretch';
      tierLabel = 'High LTARV (' + fmtPct(ltarv, 1) + ') — Most Lenders Cap at 70–75%';
    } else if (ltarv > 70) {
      tier = 'standard';
      tierLabel = 'Standard Experienced-Flipper Leverage (70–75% LTARV)';
    }

    return {
      purchasePrice: Math.round(purchase),
      rehabBudget: Math.round(rehab),
      arv: Math.round(arv),
      totalProjectCost: Math.round(totalProjectCost),
      purchaseAdvance: purchaseAdvance,
      rehabHoldback: rehabHoldback,
      totalLoan: Math.round(totalLoan),
      ltarvPct: Number(ltarv.toFixed(1)),
      ltcPct: Number(ltc.toFixed(1)),
      cashAtClosing: Math.round(cashAtClosing),
      originationFee: originationFee,
      holdingInterest: holdingInterest,
      sellingCosts: sellingCosts,
      netProfit: netProfit,
      roiPct: Number(roiPct.toFixed(1)),
      annualizedRoiPct: Number(annualizedRoiPct.toFixed(1)),
      holdMonths: holdMonths,
      tier: tier,
      tierLabel: tierLabel,
    };
  }

  function calcBridge(input) {
    var asIs = Math.max(0, num(input.asIsValue, 2000000));
    var stabilized = Math.max(0, num(input.stabilizedValue, 2600000));
    var ltvPct = clamp(num(input.ltvPct, 75), 20, 90);
    var loanAmount = input.loanAmount != null && num(input.loanAmount, 0) > 0
      ? Math.max(0, num(input.loanAmount, 0))
      : Math.round(asIs * (ltvPct / 100));
    var ratePct = clamp(num(input.ratePct, 9.75), 3, 22);
    var pointsPct = clamp(num(input.pointsPct, 1.5), 0, 5);
    var termMonths = clamp(num(input.termMonths, 12), 3, 36);
    var reserveMonths = clamp(num(input.reserveMonths, 3), 0, termMonths);

    var asIsLtv = asIs > 0 ? (loanAmount / asIs) * 100 : 0;
    var stabLtv = stabilized > 0 ? (loanAmount / stabilized) * 100 : 0;
    var monthlyIO = Math.round(loanAmount * (ratePct / 100 / 12));
    var totalInterest = Math.round(monthlyIO * termMonths);
    var originationFee = Math.round(loanAmount * (pointsPct / 100));
    var interestReserve = Math.round(monthlyIO * reserveMonths);
    var netProceeds = Math.max(0, loanAmount - originationFee - interestReserve);
    var totalCapitalCost = totalInterest + originationFee;

    var tier = 'strong';
    var tierLabel = 'Institutional Bridge Leverage (≤ 75% As-Is LTV)';
    if (asIsLtv > 80) {
      tier = 'stretch';
      tierLabel = 'High As-Is LTV — Secondary Collateral or Mezzanine Likely Needed';
    } else if (asIsLtv > 75) {
      tier = 'standard';
      tierLabel = 'Stretch Bridge Leverage (75–80% As-Is LTV)';
    }

    return {
      asIsValue: Math.round(asIs),
      stabilizedValue: Math.round(stabilized),
      loanAmount: Math.round(loanAmount),
      asIsLtvPct: Number(asIsLtv.toFixed(1)),
      stabilizedLtvPct: Number(stabLtv.toFixed(1)),
      monthlyIO: monthlyIO,
      totalInterest: totalInterest,
      originationFee: originationFee,
      interestReserve: interestReserve,
      netProceeds: Math.round(netProceeds),
      totalCapitalCost: Math.round(totalCapitalCost),
      termMonths: termMonths,
      tier: tier,
      tierLabel: tierLabel,
    };
  }

  function calcConstruction(input) {
    var landValue = Math.max(0, num(input.landValue, 450000));
    var hardSoftBudget = Math.max(0, num(input.buildBudget, 1350000));
    var completedValue = Math.max(0, num(input.completedValue, 2450000));
    var ltcPct = clamp(num(input.ltcPct, 80), 40, 90);
    var ratePct = clamp(num(input.ratePct, 10.25), 4, 22);
    var pointsPct = clamp(num(input.pointsPct, 1.75), 0, 5);
    var buildMonths = clamp(num(input.buildMonths, 14), 4, 36);
    var avgDrawPct = clamp(num(input.avgDrawPct, 55), 35, 100);

    var totalCost = landValue + hardSoftBudget;
    var loanAmount = Math.round(totalCost * (ltcPct / 100));
    var completedLtv = completedValue > 0 ? (loanAmount / completedValue) * 100 : 0;
    var borrowerEquity = Math.max(0, totalCost - loanAmount);
    var originationFee = Math.round(loanAmount * (pointsPct / 100));
    var interestCarry = Math.round(loanAmount * (avgDrawPct / 100) * (ratePct / 100 / 12) * buildMonths);
    var allInCost = totalCost + originationFee + interestCarry;
    var devProfit = Math.round(completedValue - allInCost);
    var profitMarginPct = completedValue > 0 ? (devProfit / completedValue) * 100 : 0;

    var tier = 'strong';
    var tierLabel = 'Bankable Ground-Up Structure (≤ 70% Completed LTV)';
    if (completedLtv > 75) {
      tier = 'stretch';
      tierLabel = 'Tight Completed LTV (' + fmtPct(completedLtv, 1) + ') — Consider Additional Equity';
    } else if (completedLtv > 70) {
      tier = 'standard';
      tierLabel = 'Standard Private Construction Box (70–75% Completed LTV)';
    }

    return {
      landValue: Math.round(landValue),
      buildBudget: Math.round(hardSoftBudget),
      completedValue: Math.round(completedValue),
      totalCost: Math.round(totalCost),
      loanAmount: loanAmount,
      ltcPct: ltcPct,
      completedLtvPct: Number(completedLtv.toFixed(1)),
      borrowerEquity: Math.round(borrowerEquity),
      originationFee: originationFee,
      interestCarry: interestCarry,
      devProfit: devProfit,
      profitMarginPct: Number(profitMarginPct.toFixed(1)),
      buildMonths: buildMonths,
      tier: tier,
      tierLabel: tierLabel,
    };
  }

  function buildScenarioUrl(kind, res, extra) {
    var ex = extra || {};
    var qs = new URLSearchParams();
    var state = String(ex.state || '').trim().toUpperCase();
    var asset = String(ex.asset || 'SFR').trim();
    if (/^[A-Z]{2}$/.test(state)) qs.set('state', state);
    if (asset) qs.set('asset', asset);

    if (kind === 'dscr') {
      qs.set('source', 'calc_dscr');
      qs.set('type', 'dscr_rental');
      qs.set('amount', String(res.loanAmount));
      qs.set('asis', String(res.propertyValue));
      qs.set('pp', String(res.propertyValue));
      qs.set('exit', 'rent');
      qs.set(
        'notes',
        'DSCR Calculator summary: ' +
          fmtUsd(res.loanAmount) +
          ' loan (' +
          fmtPct(res.ltvPct, 1) +
          ' LTV) on ' +
          fmtUsd(res.propertyValue) +
          ' property. Est. rent ' +
          fmtUsd(res.monthlyRent) +
          '/mo vs PITIA ' +
          fmtUsd(res.monthlyPitia) +
          '/mo = ' +
          res.dscr.toFixed(2) +
          'x DSCR.'
      );
    } else if (kind === 'fix-and-flip') {
      qs.set('source', 'calc_flip');
      qs.set('type', 'fix_flip');
      qs.set('amount', String(res.totalLoan));
      qs.set('pp', String(res.purchasePrice));
      qs.set('arv', String(res.arv));
      qs.set('rrem', String(res.rehabBudget));
      qs.set('exit', 'sale');
      qs.set(
        'notes',
        'Fix & Flip Calculator summary: ' +
          fmtUsd(res.totalLoan) +
          ' total loan (' +
          fmtPct(res.ltarvPct, 1) +
          ' LTARV, ' +
          fmtPct(res.ltcPct, 1) +
          ' LTC). Purchase ' +
          fmtUsd(res.purchasePrice) +
          ' + Rehab ' +
          fmtUsd(res.rehabBudget) +
          ' -> ARV ' +
          fmtUsd(res.arv) +
          ' (' +
          res.holdMonths +
          ' mo hold).'
      );
    } else if (kind === 'bridge') {
      qs.set('source', 'calc_bridge');
      qs.set('type', 'bridge');
      qs.set('amount', String(res.loanAmount));
      qs.set('asis', String(res.asIsValue));
      if (res.stabilizedValue > 0) qs.set('arv', String(res.stabilizedValue));
      qs.set('exit', ex.exit === 'sale' ? 'sale' : 'refinance');
      qs.set(
        'notes',
        'Bridge Calculator summary: ' +
          fmtUsd(res.loanAmount) +
          ' bridge loan (' +
          fmtPct(res.asIsLtvPct, 1) +
          ' As-Is LTV, ' +
          fmtPct(res.stabilizedLtvPct, 1) +
          ' Stabilized LTV), ' +
          res.termMonths +
          ' mo I/O term, est. ' +
          fmtUsd(res.monthlyIO) +
          '/mo.'
      );
    } else {
      qs.set('source', 'calc_construction');
      qs.set('type', 'construction');
      qs.set('amount', String(res.loanAmount));
      qs.set('pp', String(res.landValue));
      qs.set('rrem', String(res.buildBudget));
      qs.set('arv', String(res.completedValue));
      qs.set('exit', ex.exit === 'refinance' ? 'refinance' : 'sale');
      qs.set(
        'notes',
        'Construction Calculator summary: ' +
          fmtUsd(res.loanAmount) +
          ' construction loan (' +
          fmtPct(res.ltcPct, 1) +
          ' LTC, ' +
          fmtPct(res.completedLtvPct, 1) +
          ' Completed LTV). Land ' +
          fmtUsd(res.landValue) +
          ' + Build ' +
          fmtUsd(res.buildBudget) +
          ' -> Completed ' +
          fmtUsd(res.completedValue) +
          ' (' +
          res.buildMonths +
          ' mo).'
      );
    }
    return '/scenario-intake.html?' + qs.toString();
  }

  window.PegCalc = {
    calcDSCR: calcDSCR,
    calcFixFlip: calcFixFlip,
    calcBridge: calcBridge,
    calcConstruction: calcConstruction,
    buildScenarioUrl: buildScenarioUrl,
    monthlyPI: monthlyPI,
    fmtUsd: fmtUsd,
    fmtPct: fmtPct,
  };
})();
