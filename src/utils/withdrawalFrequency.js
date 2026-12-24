/**
 * Deterministic PRNG (Mulberry32) so Monte Carlo timing-risk results stay reproducible
 * and don't flicker when the user tweaks a fee or rate input.
 */
function createSeededRng(seed = 20260401) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function nextGaussian(rng) {
    let u = 0;
    let v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function buildMonthlyExpenseSchedule(inputs, monthsInBridge, baseYear) {
    const currentAge = parseFloat(inputs?.currentAge) || 50;
    const retStartAge = parseFloat(inputs?.retirementStartAge) || 60;
    const baseMonthly = Math.max(0, parseFloat(inputs?.monthlyNetIncomeDesired) || 0);
    const inflPct = Math.max(0, parseFloat(inputs?.inflationRate) || 0);
    const nominalModel = inputs?.inflationModel !== 'real';
    const overrides = inputs?.yearlyIncomeOverrides && typeof inputs.yearlyIncomeOverrides === 'object'
        ? inputs.yearlyIncomeOverrides
        : {};
    const hasOverrides = Object.keys(overrides).length > 0;
    const retStartYear = Math.round(baseYear + Math.max(0, retStartAge - currentAge));

    const schedule = new Float64Array(monthsInBridge);
    for (let m = 0; m < monthsInBridge; m++) {
        const calYear = retStartYear + Math.floor(m / 12);
        const ov = parseFloat(overrides[calYear]);
        if (hasOverrides && Number.isFinite(ov) && ov > 0) {
            schedule[m] = ov;
        } else {
            const yearsFromNow = Math.max(0, (retStartAge - currentAge) + m / 12);
            schedule[m] = nominalModel && inflPct > 0
                ? baseMonthly * Math.pow(1 + inflPct / 100, yearsFromNow)
                : baseMonthly;
        }
    }
    return schedule;
}

/**
 * Simulate a single bridge path under a given withdrawal frequency (`periodMonths`: 1, 2, 3, 6, 12)
 * or hybrid bucket strategy (`isHybrid: true`: monthly draw from safe bucket + quarterly refill from surplus
 * that pauses refills during >10% market drawdowns while safe bucket has funds).
 */
function simulatePath({
    startBalance,
    initBasisRatio,
    schedule,
    monthlyReturns, // Float64Array of length monthsInBridge
    safeMonthlyReturn,
    waitingCashMonthlyReturn,
    taxDecimal,
    feePerTrade,
    feePctDecimal,
    periodMonths,
    isHybrid = false,
    initialSafeBucket = 0,
}) {
    const n = schedule.length;
    if (n === 0) {
        return { endBalance: startBalance, totalFees: 0, totalTax: 0, tradeCount: 0, depleted: false };
    }

    let totalFees = 0;
    let totalTax = 0;
    let tradeCount = 0;
    let depleted = false;

    if (isHybrid) {
        const targetSafe = Math.max(
            initialSafeBucket > 0 ? initialSafeBucket : schedule[0] * 24,
            schedule[0] * 12
        );
        let safeBal = Math.min(startBalance, targetSafe);
        let surplusBal = Math.max(0, startBalance - safeBal);
        let surplusBasisRatio = initBasisRatio;
        let peakIndex = 1;
        let curIndex = 1;

        for (let m = 0; m < n; m++) {
            const r = monthlyReturns[m];
            curIndex *= (1 + r);
            if (curIndex > peakIndex) peakIndex = curIndex;
            const inDrawdown = (peakIndex - curIndex) / peakIndex > 0.10;

            // Quarterly refill of safe bucket from surplus (only when not in >10% drawdown, or if safe is low)
            if (m > 0 && m % 3 === 0 && surplusBal > 0) {
                const safeNeed = Math.max(0, targetSafe - safeBal);
                const mustRefill = safeBal < schedule[m] * 6;
                if (safeNeed > 0 && (!inDrawdown || mustRefill)) {
                    const profitShare = Math.max(0, 1 - surplusBasisRatio);
                    const effTax = profitShare * taxDecimal;
                    const denom = Math.max(0.05, 1 - effTax - feePctDecimal);
                    const grossNeeded = (safeNeed + feePerTrade) / denom;
                    const grossSell = Math.min(surplusBal, grossNeeded);
                    const fee = feePerTrade + grossSell * feePctDecimal;
                    const tax = Math.max(0, grossSell - fee) * effTax;
                    const netTransfer = Math.max(0, grossSell - fee - tax);

                    surplusBal = Math.max(0, surplusBal - grossSell);
                    safeBal += netTransfer;
                    totalFees += fee;
                    totalTax += tax;
                    tradeCount += 1;
                }
            }

            // Monthly living expense drawn from safe bucket (0 trade fee!)
            const need = schedule[m];
            if (safeBal >= need) {
                safeBal -= need;
            } else {
                const shortfall = need - safeBal;
                safeBal = 0;
                if (surplusBal > 0) {
                    const profitShare = Math.max(0, 1 - surplusBasisRatio);
                    const effTax = profitShare * taxDecimal;
                    const denom = Math.max(0.05, 1 - effTax - feePctDecimal);
                    const grossSell = Math.min(surplusBal, (shortfall + feePerTrade) / denom);
                    const fee = feePerTrade + grossSell * feePctDecimal;
                    const tax = Math.max(0, grossSell - fee) * effTax;
                    surplusBal = Math.max(0, surplusBal - grossSell);
                    totalFees += fee;
                    totalTax += tax;
                    tradeCount += 1;
                    if (grossSell - fee - tax + 1 < shortfall) depleted = true;
                } else {
                    depleted = true;
                }
            }

            // End-of-month growth
            safeBal *= (1 + safeMonthlyReturn);
            const preSurplus = surplusBal;
            surplusBal *= (1 + r);
            if (surplusBal > 0 && preSurplus > 0) {
                surplusBasisRatio = Math.max(0, Math.min(1, (preSurplus * surplusBasisRatio) / surplusBal));
            }
        }

        return {
            endBalance: Math.max(0, safeBal + surplusBal),
            totalFees,
            totalTax,
            tradeCount,
            depleted,
        };
    }

    // Standard periodic withdrawal: sell `periodMonths` of upcoming net expenses into waiting cash buffer
    let portfolio = startBalance;
    let basisRatio = initBasisRatio;
    let cashBuffer = 0;

    for (let m = 0; m < n; m++) {
        // At the start of each withdrawal period, top up cashBuffer for the next `periodMonths`
        if (m % periodMonths === 0) {
            const horizon = Math.min(n, m + periodMonths);
            let periodNeed = 0;
            for (let k = m; k < horizon; k++) periodNeed += schedule[k];
            const netToRaise = Math.max(0, periodNeed - cashBuffer);
            if (netToRaise > 0 && portfolio > 0) {
                const profitShare = Math.max(0, 1 - basisRatio);
                const effTax = profitShare * taxDecimal;
                const denom = Math.max(0.05, 1 - effTax - feePctDecimal);
                const grossNeeded = (netToRaise + feePerTrade) / denom;
                const grossSell = Math.min(portfolio, grossNeeded);
                const fee = feePerTrade + grossSell * feePctDecimal;
                const tax = Math.max(0, grossSell - fee) * effTax;
                const netRaised = Math.max(0, grossSell - fee - tax);

                portfolio = Math.max(0, portfolio - grossSell);
                cashBuffer += netRaised;
                totalFees += fee;
                totalTax += tax;
                tradeCount += 1;
            }
        }

        // Spend this month's expense from cashBuffer
        const need = schedule[m];
        if (cashBuffer >= need) {
            cashBuffer -= need;
        } else {
            cashBuffer = 0;
            depleted = true;
        }

        // Grow remaining cashBuffer at waiting cash rate & remaining portfolio at market return
        cashBuffer *= (1 + waitingCashMonthlyReturn);
        const prePort = portfolio;
        portfolio *= (1 + monthlyReturns[m]);
        if (portfolio > 0 && prePort > 0) {
            basisRatio = Math.max(0, Math.min(1, (prePort * basisRatio) / portfolio));
        }
    }

    return {
        endBalance: Math.max(0, portfolio + cashBuffer),
        totalFees,
        totalTax,
        tradeCount,
        depleted,
    };
}

function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
    return sorted[idx];
}

export const WITHDRAWAL_FREQUENCIES = [
    { id: 'monthly',    periodMonths: 1,  tradesPerYear: 12, labelHe: 'חודשית',          labelEn: 'Monthly',       isHybrid: false },
    { id: 'bimonthly',  periodMonths: 2,  tradesPerYear: 6,  labelHe: 'דו-חודשית',       labelEn: 'Bi-Monthly',    isHybrid: false },
    { id: 'quarterly',  periodMonths: 3,  tradesPerYear: 4,  labelHe: 'רבעונית',         labelEn: 'Quarterly',     isHybrid: false },
    { id: 'semiannual', periodMonths: 6,  tradesPerYear: 2,  labelHe: 'חצי-שנתית',       labelEn: 'Semi-Annual',   isHybrid: false },
    { id: 'annual',     periodMonths: 12, tradesPerYear: 1,  labelHe: 'שנתית',           labelEn: 'Annual',        isHybrid: false },
    { id: 'hybrid',     periodMonths: 3,  tradesPerYear: 4,  labelHe: 'היברידית (דלי בטוח + מילוי רבעוני)', labelEn: 'Hybrid (Safe Bucket + Quarterly Refill)', isHybrid: true },
];

/**
 * Run deterministic + Monte Carlo timing-risk comparison across withdrawal frequencies
 * during the user's bridge period (retirementStartAge -> retirementEndAge).
 */
export function runWithdrawalFrequencyAnalysis(inputs, accountResults, options = {}) {
    const retStartAge = parseFloat(inputs?.retirementStartAge) || 55;
    const retEndAge = parseFloat(inputs?.retirementEndAge) || 65;
    const monthsInBridge = Math.max(12, Math.round((retEndAge - retStartAge) * 12) || 60);

    const startBalance = Math.max(
        0,
        accountResults?.balanceAtRetirement ?? parseFloat(inputs?.currentSavings) ?? 0
    );
    const totalPrincipal = accountResults?._accumResult?.totalPrincipal ?? accountResults?.totalPrincipal ?? startBalance * 0.65;
    const initBasisRatio = startBalance > 0 ? Math.max(0, Math.min(1, totalPrincipal / startBalance)) : 1;

    const annualReturnPct = parseFloat(
        inputs?.enableBuckets ? (inputs?.bucketSurplusRate ?? inputs?.annualReturnRate) : inputs?.annualReturnRate
    ) || 6;
    const safeReturnPct = parseFloat(inputs?.bucketSafeRate) || 3;
    const waitingCashRatePct = Math.max(0, parseFloat(options.waitingCashRatePct) || 0);
    const feePerTrade = Math.max(0, parseFloat(options.feePerTrade) || 0);
    const feePct = Math.max(0, parseFloat(options.feePct) || 0);
    const volatilityPct = Math.max(0, Math.min(40, parseFloat(options.volatilityPct ?? 15) || 15));
    const numPaths = Math.max(50, Math.min(600, parseInt(options.numPaths, 10) || 300));

    const taxDecimal = Math.max(0, Math.min(0.5, (parseFloat(inputs?.taxRate) || 25) / 100));
    const feePctDecimal = feePct / 100;
    const detMonthlyReturn = Math.pow(1 + annualReturnPct / 100, 1 / 12) - 1;
    const safeMonthlyReturn = Math.pow(1 + safeReturnPct / 100, 1 / 12) - 1;
    const waitingCashMonthlyReturn = Math.pow(1 + waitingCashRatePct / 100, 1 / 12) - 1;

    const baseYear = new Date().getFullYear();
    const schedule = buildMonthlyExpenseSchedule(inputs, monthsInBridge, baseYear);
    const detReturns = new Float64Array(monthsInBridge).fill(detMonthlyReturn);

    // Pre-generate shared Monte Carlo monthly return paths (so every frequency faces the EXACT same markets!)
    const rng = createSeededRng(20261224);
    const muMonthly = Math.log(1 + annualReturnPct / 100) / 12;
    const sigmaMonthly = (volatilityPct / 100) / Math.sqrt(12);
    const drift = muMonthly - 0.5 * sigmaMonthly * sigmaMonthly;
    const mcPaths = [];
    for (let p = 0; p < numPaths; p++) {
        const arr = new Float64Array(monthsInBridge);
        for (let m = 0; m < monthsInBridge; m++) {
            arr[m] = Math.exp(drift + sigmaMonthly * nextGaussian(rng)) - 1;
        }
        mcPaths.push(arr);
    }

    const initialSafeBucket = inputs?.enableBuckets
        ? (parseFloat(inputs?.bucketSafeAmount) || Math.round(startBalance * 0.12))
        : Math.round(schedule[0] * 24);

    const rows = WITHDRAWAL_FREQUENCIES.map((freq) => {
        const det = simulatePath({
            startBalance,
            initBasisRatio,
            schedule,
            monthlyReturns: detReturns,
            safeMonthlyReturn,
            waitingCashMonthlyReturn,
            taxDecimal,
            feePerTrade,
            feePctDecimal,
            periodMonths: freq.periodMonths,
            isHybrid: freq.isHybrid,
            initialSafeBucket,
        });

        const mcEnds = new Array(numPaths);
        for (let p = 0; p < numPaths; p++) {
            mcEnds[p] = simulatePath({
                startBalance,
                initBasisRatio,
                schedule,
                monthlyReturns: mcPaths[p],
                safeMonthlyReturn,
                waitingCashMonthlyReturn,
                taxDecimal,
                feePerTrade,
                feePctDecimal,
                periodMonths: freq.periodMonths,
                isHybrid: freq.isHybrid,
                initialSafeBucket,
            }).endBalance;
        }
        mcEnds.sort((a, b) => a - b);

        return {
            ...freq,
            detEndBalance: Math.round(det.endBalance),
            totalFees: Math.round(det.totalFees),
            totalTax: Math.round(det.totalTax),
            tradeCount: det.tradeCount,
            mcP10: Math.round(percentile(mcEnds, 0.10)),
            mcP50: Math.round(percentile(mcEnds, 0.50)),
            mcP90: Math.round(percentile(mcEnds, 0.90)),
        };
    });

    const monthlyRow = rows[0];
    for (const r of rows) {
        r.deltaVsMonthly = r.detEndBalance - monthlyRow.detEndBalance;
        r.p10DeltaVsMonthly = r.mcP10 - monthlyRow.mcP10;
        r.p50DeltaVsMonthly = r.mcP50 - monthlyRow.mcP50;
        // Cash drag + early tax effect = total delta excluding direct fee difference
        const feeDiff = r.totalFees - monthlyRow.totalFees;
        r.cashDragAndTax = Math.round(-(r.deltaVsMonthly + feeDiff));
    }

    const standardRows = rows.filter((r) => !r.isHybrid);
    const bestDeterministic = standardRows.reduce((b, r) => (r.detEndBalance > b.detEndBalance ? r : b), standardRows[0]);
    const bestRiskAdjusted = rows.reduce((b, r) => (r.mcP10 > b.mcP10 ? r : b), rows[0]);

    return {
        bridgeYears: Math.round((monthsInBridge / 12) * 10) / 10,
        monthsInBridge,
        startBalance: Math.round(startBalance),
        annualReturnPct,
        safeReturnPct,
        waitingCashRatePct,
        feePerTrade,
        feePct,
        volatilityPct,
        rows,
        monthlyRow,
        bestDeterministic,
        bestRiskAdjusted,
    };
}
