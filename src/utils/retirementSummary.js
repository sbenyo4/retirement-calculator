import { calculateRetirementProjection, isNominalModel } from './calculator';
import { HISTORICAL_CRASH_PRESETS } from './scenarioUtils';
import { getRetirementStartYear, buildCrashScenario } from './safeBucketRecommendation';
import { toMonthly, effectiveIsFixed, isBudgetItemPaused } from '../components/budget/budgetUtils';
import { getMonthsBetweenAges, getProjectedYear } from './dateUtils';
import { EVENT_TYPES } from '../constants';
import { getCalendarYearForMonth, isPlanFunded } from './calculators/helpers.js';
import { findMonthlyWithdrawalForTargetEndBalance, runProjectionWithGoalSeek } from './calculators/goalSeek.js';
import { MONTE_CARLO_ITERATIONS, prepareMonteCarloInputs, runMonteCarloPaths, summarizeMonteCarloResults } from './monteCarlo.js';
import { runHistoricalBacktest } from './historicalBacktest.js';

/**
 * The plan after a 30% market drop tomorrow. The loss comes off the accrued gain first: the money that was
 * paid in is unchanged, so less of what is left is taxable.
 */
function applyTomorrowCrash(inputs) {
    const savings = Math.max(0, parseFloat(inputs.currentSavings) || 0);
    const exempt = Math.max(0, parseFloat(inputs.taxExemptSavings) || 0);
    const gain = Math.min(savings, Math.max(0, parseFloat(inputs.initialRealGain) || 0));
    const savingsAfter = Math.round(savings * 0.7);
    return {
        ...inputs,
        currentSavings: savingsAfter,
        taxExemptSavings: Math.round(exempt * 0.7),
        initialRealGain: Math.max(0, gain - (savings - savingsAfter)),
        scenarioEnabled: false,
    };
}

/**
 * Sweeps every possible crash start year (from current year through bridge end year)
 * for each of the 4 historical crash presets and reports the TRUE worst-case year per crash.
 */
export function computeCrashResilienceSummary(inputs) {
    if (!inputs) return { crashes: [], survivedCount: 0, totalCount: 0, worstCrash: null };

    const nowYear = new Date().getFullYear();
    const retStartYear = getRetirementStartYear(inputs);
    const endYearRaw = getProjectedYear(inputs.retirementEndAge, inputs.currentAge, inputs.birthdate, inputs.manualAge);
    const sweepStart = Math.min(nowYear, retStartYear);
    const sweepEnd = Math.max(
        retStartYear,
        Number.isFinite(endYearRaw) ? Math.min(endYearRaw, sweepStart + 35) : retStartYear + 10
    );

    const crashes = HISTORICAL_CRASH_PRESETS.map((preset) => {
        let worst = null;

        for (let yr = sweepStart; yr <= sweepEnd; yr++) {
            const scenario = buildCrashScenario(preset, yr);
            const res = calculateRetirementProjection({
                ...inputs,
                scenarioEnabled: true,
                scenario,
            });
            const endBalance = res?.balanceAtEnd ?? 0;
            const ranOut = !isPlanFunded(res);
            const ranOutAtAge = res?.ranOutAtAge ?? null;

            const isWorse =
                !worst ||
                (ranOut && !worst.ranOut) ||
                (ranOut && worst.ranOut && (ranOutAtAge ?? Infinity) < (worst.ranOutAtAge ?? Infinity)) ||
                (!ranOut && !worst.ranOut && endBalance < worst.endBalance);

            if (isWorse) {
                worst = {
                    endBalance,
                    ranOut,
                    ranOutAtAge,
                    worstStartYear: yr,
                };
            }
        }

        return {
            id: preset.id,
            he: preset.he,
            en: preset.en,
            endBalance: worst?.endBalance ?? 0,
            survived: !(worst?.ranOut ?? true),
            ranOutAtAge: worst?.ranOutAtAge ?? null,
            worstStartYear: worst?.worstStartYear ?? retStartYear,
        };
    });

    // 5th crash scenario: immediate -30% crash tomorrow morning (before retirement)
    {
        const tomorrowRes = calculateRetirementProjection(applyTomorrowCrash(inputs));
        const endBalance = tomorrowRes?.balanceAtEnd ?? 0;
        const ranOut = !isPlanFunded(tomorrowRes);
        crashes.push({
            id: 'tomorrow30',
            he: 'מפולת מחר (-30%)',
            en: 'Tomorrow Crash (-30%)',
            endBalance,
            survived: !ranOut,
            ranOutAtAge: tomorrowRes?.ranOutAtAge ?? null,
            worstStartYear: nowYear,
            isTomorrowCrash: true,
        });
    }

    const survivedCount = crashes.filter((c) => c.survived).length;
    const worstCrash = crashes.reduce((worst, cur) => {
        if (!worst) return cur;
        if (!cur.survived && worst.survived) return cur;
        if (cur.survived && !worst.survived) return worst;
        if (!cur.survived && !worst.survived) {
            return (cur.ranOutAtAge ?? Infinity) < (worst.ranOutAtAge ?? Infinity) ? cur : worst;
        }
        return cur.endBalance < worst.endBalance ? cur : worst;
    }, null);

    return {
        crashes,
        survivedCount,
        totalCount: crashes.length,
        worstCrash,
    };
}

/**
 * Computes a tornado-style ranking of which single parameter changes move
 * balanceAtEnd the most (sorted descending by total impact spread).
 */
export function computeTopSensitivityDrivers(inputs, baselineEndBalance) {
    if (!inputs || !Number.isFinite(baselineEndBalance)) return [];

    const curAge = parseFloat(inputs.currentAge) || 40;
    const retStart = parseFloat(inputs.retirementStartAge) || 60;
    const retEnd = parseFloat(inputs.retirementEndAge) || 65;
    const retRate = parseFloat(inputs.annualReturnRate) || 0;
    const infRate = parseFloat(inputs.inflationRate) || 0;
    const desired = parseFloat(inputs.monthlyNetIncomeDesired) || 0;
    const contrib = parseFloat(inputs.monthlyContribution) || 0;
    const hasBuckets = Boolean(inputs.enableBuckets);
    const parsedSurplusRate = parseFloat(inputs.bucketSurplusRate);
    const surplusRate = Number.isFinite(parsedSurplusRate) ? parsedSurplusRate : retRate;
    const parsedSafeRate = parseFloat(inputs.bucketSafeRate);
    const safeRate = Number.isFinite(parsedSafeRate) ? parsedSafeRate : retRate;

    // One probe that the engine rejects counts as "no change" instead of dropping every driver
    const evalEnd = (patch) => {
        let res;
        try {
            res = calculateRetirementProjection({ ...inputs, ...patch }, null, { skipRequiredCapitalSearch: true });
        } catch {
            return baselineEndBalance;
        }
        return Number.isFinite(res?.balanceAtEnd) ? res.balanceAtEnd : baselineEndBalance;
    };

    const shiftRatesMap = (map, delta) => {
        if (!map || typeof map !== 'object') return map;
        const next = {};
        for (const [k, v] of Object.entries(map)) {
            const num = parseFloat(v);
            next[k] = Number.isFinite(num) ? num + delta : v;
        }
        return next;
    };

    const shiftOverridesMap = (map, delta) => {
        if (!map || typeof map !== 'object') return map;
        const next = {};
        for (const [k, v] of Object.entries(map)) {
            const num = parseFloat(v);
            next[k] = Number.isFinite(num) && num > 0 ? Math.max(1, num + delta) : v;
        }
        return next;
    };

    const drivers = [];

    // 1. Return rate (±1%) — also shifts variableRates / safeVariableRates / surplusVariableRates when enabled
    {
        const vrEnabled = Boolean(inputs.variableRatesEnabled);
        const upPatch = {
            annualReturnRate: retRate + 1,
            ...(hasBuckets ? { bucketSurplusRate: surplusRate + 1, bucketSafeRate: safeRate + 1 } : {}),
            ...(vrEnabled && inputs.variableRates ? { variableRates: shiftRatesMap(inputs.variableRates, 1) } : {}),
            ...(vrEnabled && hasBuckets && inputs.safeVariableRates ? { safeVariableRates: shiftRatesMap(inputs.safeVariableRates, 1) } : {}),
            ...(vrEnabled && hasBuckets && inputs.surplusVariableRates ? { surplusVariableRates: shiftRatesMap(inputs.surplusVariableRates, 1) } : {}),
        };
        const downPatch = {
            annualReturnRate: Math.max(-5, retRate - 1),
            ...(hasBuckets ? { bucketSurplusRate: Math.max(-5, surplusRate - 1), bucketSafeRate: Math.max(-5, safeRate - 1) } : {}),
            ...(vrEnabled && inputs.variableRates ? { variableRates: shiftRatesMap(inputs.variableRates, -1) } : {}),
            ...(vrEnabled && hasBuckets && inputs.safeVariableRates ? { safeVariableRates: shiftRatesMap(inputs.safeVariableRates, -1) } : {}),
            ...(vrEnabled && hasBuckets && inputs.surplusVariableRates ? { surplusVariableRates: shiftRatesMap(inputs.surplusVariableRates, -1) } : {}),
        };
        const up = evalEnd(upPatch) - baselineEndBalance;
        const down = evalEnd(downPatch) - baselineEndBalance;
        drivers.push({
            id: 'return',
            he: 'תשואה שנתית (±1%)',
            en: 'Annual return (±1%)',
            upside: up,
            downside: down,
            spread: Math.abs(up) + Math.abs(down),
        });
    }

    // 2. Monthly spending (±₪2,000) — shifts both monthlyNetIncomeDesired and any yearlyIncomeOverrides
    if (desired > 0) {
        const step = 2000;
        const hasOverrides = inputs.yearlyIncomeOverrides && typeof inputs.yearlyIncomeOverrides === 'object' && Object.keys(inputs.yearlyIncomeOverrides).length > 0;
        const up = evalEnd({
            monthlyNetIncomeDesired: Math.max(1, desired - step),
            ...(hasOverrides ? { yearlyIncomeOverrides: shiftOverridesMap(inputs.yearlyIncomeOverrides, -step) } : {}),
        }) - baselineEndBalance;
        const down = evalEnd({
            monthlyNetIncomeDesired: desired + step,
            ...(hasOverrides ? { yearlyIncomeOverrides: shiftOverridesMap(inputs.yearlyIncomeOverrides, step) } : {}),
        }) - baselineEndBalance;
        drivers.push({
            id: 'spending',
            he: 'הוצאה חודשית (±₪2,000)',
            en: 'Monthly spending (±₪2,000)',
            upside: up,
            downside: down,
            spread: Math.abs(up) + Math.abs(down),
        });
    }

    // 3. Retirement start age (+1 yr / One More Year, and -1 yr when room exists)
    if (getMonthsBetweenAges(retStart + 1, retEnd) > 0) {
        const up = evalEnd({ retirementStartAge: retStart + 1 }) - baselineEndBalance;
        const earlierDelta = Math.min(1, Math.max(0, retStart - curAge));
        const hasEarlier = earlierDelta >= 0.25;
        const down = hasEarlier
            // Rounded to 0.1 but never below the current age (53.74 would round to 53.7, before today)
            ? evalEnd({ retirementStartAge: Math.max(curAge, Math.round((retStart - earlierDelta) * 10) / 10) }) - baselineEndBalance
            : 0;
        const symmetric = Math.abs(earlierDelta - 1) < 0.05;
        // Less than a year left: the "earlier" side is only the remaining months, so say so
        const earlierMonths = Math.round(earlierDelta * 12);
        drivers.push({
            id: 'retAge',
            he: symmetric
                ? 'גיל פרישה (±שנה)'
                : hasEarlier ? `גיל פרישה (+שנה / −${earlierMonths} ח׳)` : 'עוד שנת עבודה (+1 ש׳)',
            en: symmetric
                ? 'Retirement age (±1 yr)'
                : hasEarlier ? `Retirement age (+1 yr / −${earlierMonths} mo)` : 'One More Year (+1 yr)',
            upside: up,
            downside: down,
            spread: Math.abs(up) + Math.abs(down),
        });
    }

    // 4. Inflation (±0.5%). Inflation is not lowered below 0, so at 0% (returns entered in real
    // terms) only the +0.5% side exists — the label says so instead of showing a "+0" side.
    // Legacy real model only: in the nominal model the account amount barely depends on inflation
    // (it only indexes the tax basis), so an inflation bar there would mislead.
    if (!isNominalModel(inputs)) {
        const lower = Math.max(0, infRate - 0.5);
        const lowerBy = Math.round((infRate - lower) * 100) / 100;
        const up = lowerBy > 0 ? evalEnd({ inflationRate: lower }) - baselineEndBalance : 0;
        const down = evalEnd({ inflationRate: infRate + 0.5 }) - baselineEndBalance;
        const sideLabel = lowerBy >= 0.5 ? '±0.5%' : lowerBy > 0 ? `+0.5% / −${lowerBy}%` : '+0.5%';
        drivers.push({
            id: 'inflation',
            he: `אינפלציה (${sideLabel})`,
            en: `Inflation (${sideLabel})`,
            upside: up,
            downside: down,
            spread: Math.abs(up) + Math.abs(down),
        });
    }

    // 5. Monthly contribution (±₪2,000) if still accumulating
    if (retStart - curAge >= 0.25) {
        const step = 2000;
        const up = evalEnd({ monthlyContribution: contrib + step }) - baselineEndBalance;
        const down = evalEnd({ monthlyContribution: Math.max(0, contrib - step) }) - baselineEndBalance;
        drivers.push({
            id: 'contribution',
            he: 'הפקדה חודשית (±₪2,000)',
            en: 'Monthly contribution (±₪2,000)',
            upside: up,
            downside: down,
            spread: Math.abs(up) + Math.abs(down),
        });
    }

    // Most influential first: the largest single-direction change (what the longest bar shows),
    // then the total range as a tie-breaker.
    return drivers
        .map((d) => ({ ...d, impact: Math.max(Math.abs(d.upside), Math.abs(d.downside)) }))
        .filter((d) => d.spread > 100)
        .sort((a, b) => (b.impact - a.impact) || (b.spread - a.spread));
}

/**
 * Evaluates "One More Year" syndrome: delaying retirementStartAge by +1 year
 * vs the current plan — end balance gain, 4% monthly income boost, and crash resilience gain.
 */
export function computeOneMoreYearAnalysis(inputs, baselineResults, baseCrashSummary = null) {
    if (!inputs) return null;
    const retStart = parseFloat(inputs.retirementStartAge) || 0;
    const retEnd = parseFloat(inputs.retirementEndAge) || 0;
    if (retStart + 1 >= retEnd) return null;

    const delayedAge = Math.round((retStart + 1) * 10) / 10;
    const delayedInputs = { ...inputs, retirementStartAge: delayedAge };
    const delayedRes = calculateRetirementProjection(delayedInputs);

    const baseEnd = baselineResults?.balanceAtEnd ?? 0;
    const delayedEnd = delayedRes?.balanceAtEnd ?? 0;
    const endBalanceGain = delayedEnd - baseEnd;
    const endBalanceGainPct = baseEnd > 0 ? (endBalanceGain / baseEnd) * 100 : null;
    const parsedInterestRate = parseFloat(inputs.pensionInterestRate);
    const interestRate = Number.isFinite(parsedInterestRate) ? parsedInterestRate : 4;
    const totalYearsToEnd = Math.max(0, retEnd - (parseFloat(inputs.currentAge) || 0));
    const inflationPct = parseFloat(inputs.inflationRate) || 0;
    // Deflate nominal endBalanceGain to today's real shekels when in the nominal model so monthlyPerpetualGain is real
    const endBalanceGainReal = (inputs.inflationModel !== 'real' && inflationPct > 0 && baselineResults?.valueView !== 'today')
        ? endBalanceGain / Math.pow(1 + inflationPct / 100, totalYearsToEnd)
        : endBalanceGain;
    const monthlyPerpetualGain = Math.round((endBalanceGainReal * (interestRate / 100)) / 12);

    const baseCrash = baseCrashSummary || computeCrashResilienceSummary(inputs);
    const delayedCrash = computeCrashResilienceSummary(delayedInputs);
    const worstCrashGain = (delayedCrash.worstCrash?.endBalance ?? 0) - (baseCrash.worstCrash?.endBalance ?? 0);

    const baseRanOut = !isPlanFunded(baselineResults);
    const allSurvivedBefore = baseCrash.totalCount > 0 && baseCrash.survivedCount === baseCrash.totalCount;
    const verdict = baseRanOut || delayedCrash.survivedCount > baseCrash.survivedCount
        ? 'protective'
        : allSurvivedBefore
            ? 'optional'
            : 'helpful';

    return {
        currentRetAge: retStart,
        delayedRetAge: delayedAge,
        baseEndBalance: baseEnd,
        delayedEndBalance: delayedEnd,
        endBalanceGain,
        endBalanceGainPct,
        monthlyPerpetualGain,
        interestRate,
        survivedBefore: baseCrash.survivedCount,
        survivedAfter: delayedCrash.survivedCount,
        totalCrashes: baseCrash.totalCount,
        worstCrashNameHe: baseCrash.worstCrash?.he || '',
        worstCrashNameEn: baseCrash.worstCrash?.en || '',
        worstCrashGain,
        verdict,
    };
}

/**
 * Computes FIRE readiness, Safe Withdrawal Rate (4% rule), real purchasing power,
 * break-even return rate (Margin of Safety), Coast FIRE status, and guaranteed pension floor.
 */
export function computeFireAndSafetyMetrics(inputs, results, budgetSummary = null, pensionAtOfficial = null) {
    if (!inputs || !results) return null;

    const currentAge = parseFloat(inputs.currentAge) || 0;
    const retStartAge = parseFloat(inputs.retirementStartAge) || 0;
    const retEndAge = parseFloat(inputs.retirementEndAge) || 0;
    const currentSavings = parseFloat(inputs.currentSavings) || 0;
    const annualReturnRate = parseFloat(inputs.annualReturnRate) || 0;
    const inflationRate = parseFloat(inputs.inflationRate) || 0;
    const desiredMonthly = parseFloat(inputs.monthlyNetIncomeDesired) || 0;

    const balanceAtRetirement = Math.max(0, results.balanceAtRetirement ?? 0);
    const endBalance = results.balanceAtEnd ?? 0;
    const avgGrossMonthly = Math.max(0, results.averageGrossWithdrawal ?? results.initialGrossWithdrawal ?? 0);
    const avgNetMonthly = Math.max(0, results.averageNetWithdrawal ?? results.initialNetWithdrawal ?? 0);
    const initialGrossMonthly = Math.max(0, results.initialGrossWithdrawal ?? avgGrossMonthly);

    const yearsToRetire = Math.max(0, retStartAge - currentAge);
    const bridgeYears = Math.max(0, retEndAge - retStartAge);
    const totalYearsToEnd = Math.max(0, retEndAge - currentAge);

    // 1. Safe Withdrawal Rate (SWR) vs 4% Rule — uses average withdrawal across retirement
    // (matches ResultsDashboard and accurately reflects variable budgets / temporary income)
    const grossAnnualWithdrawal = avgGrossMonthly * 12;
    const netAnnualWithdrawal = avgNetMonthly * 12;
    const swrGrossPct = balanceAtRetirement > 0 ? (grossAnnualWithdrawal / balanceAtRetirement) * 100 : 0;
    const swrNetPct = balanceAtRetirement > 0 ? (netAnnualWithdrawal / balanceAtRetirement) * 100 : 0;
    const initialSwrGrossPct = balanceAtRetirement > 0 ? ((initialGrossMonthly * 12) / balanceAtRetirement) * 100 : 0;
    const fourPctMonthlyGross = Math.round((balanceAtRetirement * 0.04) / 12);
    const runwayYearsAtZeroReal = grossAnnualWithdrawal > 0
        ? Math.round((balanceAtRetirement / grossAnnualWithdrawal) * 10) / 10
        : null;

    let swrStatus = 'safe'; // 'perpetual' | 'safe' | 'bridge_ok' | 'aggressive'
    if (balanceAtRetirement <= 0) swrStatus = desiredMonthly > 0 ? 'aggressive' : 'perpetual';
    else if (swrGrossPct <= 3.5) swrStatus = 'perpetual';
    else if (swrGrossPct <= 4.0) swrStatus = 'safe';
    else if (swrGrossPct <= 5.0 && bridgeYears <= 15) swrStatus = 'bridge_ok';
    else swrStatus = 'aggressive';

    // 2. Real Purchasing Power (today's shekels) at retirement & at bridge end
    // In the nominal model (when results are in account view, not already deflated to 'today'),
    // deflate balanceAtRetirement and endBalance by CPI to today's real purchasing power.
    const needsDeflation = inputs.inflationModel !== 'real' && inflationRate > 0 && results.valueView !== 'today';
    const deflatorToRet = Math.pow(1 + inflationRate / 100, yearsToRetire);
    const deflatorToEnd = Math.pow(1 + inflationRate / 100, totalYearsToEnd);
    const realBalanceAtRetirement = Math.round(needsDeflation ? balanceAtRetirement / deflatorToRet : balanceAtRetirement);
    const realEndBalance = Math.round(needsDeflation ? endBalance / deflatorToEnd : endBalance);
    const realPreservationPct = realBalanceAtRetirement > 0
        ? Math.round((realEndBalance / realBalanceAtRetirement) * 100)
        : 0;
    const nominalDesiredAtEnd = Math.round(desiredMonthly * deflatorToEnd);

    // 3. FIRE Number (25x annual desired net spending in TODAY's real shekels) & Coast FIRE
    // Planned spending: the budget's average over the retirement years (it reflects per-year
    // changes such as spending that drops or rises with age); otherwise the income target.
    const effectiveMonthlySpending = budgetSummary?.hasData && budgetSummary.budgetAvg > 0
        ? budgetSummary.budgetAvg
        : (budgetSummary?.targetAvg > 0 ? budgetSummary.targetAvg : desiredMonthly);
    // Savings are compared in today's shekels, so the budget is taken before its growth with inflation
    const fireMonthlySpending = budgetSummary?.hasData && budgetSummary.today?.budgetAvg > 0
        ? budgetSummary.today.budgetAvg
        : effectiveMonthlySpending;
    const fireNumber = Math.round(fireMonthlySpending * 12 * 25);
    const firePctToday = fireNumber > 0 ? Math.round((currentSavings / fireNumber) * 100) : 0;
    const firePctAtRetirement = fireNumber > 0 ? Math.round((realBalanceAtRetirement / fireNumber) * 100) : 0;

    // Coast FIRE check: if monthlyContribution = 0 from today, does portfolio still survive to retEndAge?
    let isCoastFire = false;
    if (yearsToRetire > 0.1) {
        const coastRes = calculateRetirementProjection({ ...inputs, monthlyContribution: 0 });
        isCoastFire = isPlanFunded(coastRes);
    } else {
        isCoastFire = isPlanFunded(results);
    }

    const fireTier = firePctToday >= 100
        ? 'full_fire_now'
        : firePctAtRetirement >= 100
            ? (isCoastFire ? 'coast_to_full' : 'full_at_retire')
            : isCoastFire
                ? 'coast_fire'
                : 'building';

    // 4. Break-even Annual Return Rate (binary search for minimum constant return where balanceAtEnd >= 0)
    // Uses constant rate override (disabling variableRates for a clean single-number floor)
    let breakEvenReturn = null;
    {
        const evalAtRate = (r) => {
            const parsedSafe = parseFloat(inputs.bucketSafeRate);
            const safeR = Number.isFinite(parsedSafe) ? Math.min(r, parsedSafe) : r;
            const res = calculateRetirementProjection({
                ...inputs,
                annualReturnRate: r,
                variableRatesEnabled: false,
                scenarioEnabled: false,
                ...(inputs.enableBuckets ? { bucketSurplusRate: r, bucketSafeRate: safeR } : {}),
            });
            return isPlanFunded(res);
        };
        let lo = -2;
        let hi = 15;
        if (evalAtRate(lo)) {
            breakEvenReturn = lo;
        } else if (evalAtRate(hi)) {
            for (let i = 0; i < 12; i++) {
                const mid = (lo + hi) / 2;
                if (evalAtRate(mid)) hi = mid;
                else lo = mid;
            }
            breakEvenReturn = Math.round(hi * 10) / 10;
        }
    }
    const returnMarginOfSafety = breakEvenReturn !== null
        ? Math.round((annualReturnRate - breakEvenReturn) * 10) / 10
        : null;

    // Reuse the funded zero-balance spending target. The portfolio's average
    // withdrawal can differ because it only covers spending after other income.
    const maxSustainableMonthly = results.withdrawalAtZero === undefined
        ? findMonthlyWithdrawalForTargetEndBalance(inputs, 0)
        : results.withdrawalAtZero?.monthlySpendingTarget ?? null;
    const spendingHeadroom = maxSustainableMonthly !== null
        ? Math.round(maxSustainableMonthly - effectiveMonthlySpending)
        : null;

    // 6. Guaranteed Pension Floor at official retirement age (67)
    const pensionNet = Math.max(0, pensionAtOfficial?.netMonthly || 0);
    const fixedExpenses = budgetSummary?.fixedMonthly > 0 ? budgetSummary.fixedMonthly : null;
    const pensionCoversTargetPct = effectiveMonthlySpending > 0 ? Math.round((pensionNet / effectiveMonthlySpending) * 100) : null;
    const pensionCoversFixedPct = fixedExpenses ? Math.round((pensionNet / fixedExpenses) * 100) : null;

    return {
        swrGrossPct: Math.round(swrGrossPct * 100) / 100,
        swrNetPct: Math.round(swrNetPct * 100) / 100,
        initialSwrGrossPct: Math.round(initialSwrGrossPct * 100) / 100,
        swrStatus,
        fourPctMonthlyGross,
        initialGrossMonthly: Math.round(initialGrossMonthly),
        runwayYearsAtZeroReal,
        bridgeYears: Math.round(bridgeYears * 10) / 10,
        fireMonthlySpending,
        fireNumber,
        firePctToday,
        firePctAtRetirement,
        isCoastFire,
        fireTier,
        realBalanceAtRetirement,
        realEndBalance,
        realPreservationPct,
        inflationRate,
        nominalDesiredAtEnd,
        breakEvenReturn,
        returnMarginOfSafety,
        maxSustainableMonthly,
        spendingHeadroom,
        pensionNet,
        pensionCoversTargetPct,
        pensionCoversFixedPct,
    };
}

/**
 * Evaluates Safe/Surplus bucket allocation and whether the current bucket setup
 * (or having no buckets) is optimal vs the alternative in normal & worst-crash conditions.
 */
export function computeBucketHealthSummary(inputs, results, crashSummary = null) {
    if (!inputs || !results) return null;

    const enabled = Boolean(inputs.enableBuckets);
    const balanceAtRetirement = Math.max(0, results.balanceAtRetirement ?? 0);
    const requiredCapital = Math.max(0, results.requiredCapitalAtRetirement ?? 0);
    const annualGross = Math.max(0, (results.initialGrossWithdrawal ?? 0) * 12);
    const survivedAll = crashSummary ? (crashSummary.totalCount > 0 && crashSummary.survivedCount === crashSummary.totalCount) : true;
    const worstCrash = crashSummary?.worstCrash || null;

    if (!enabled) {
        return {
            enabled: false,
            safeAmount: 0,
            surplusAmount: balanceAtRetirement,
            safePct: 0,
            surplusPct: 100,
            safeYearsCoverage: 0,
            normalDeltaVsNoBuckets: 0,
            worstCrashDeltaVsNoBuckets: 0,
            status: survivedAll ? 'good_without' : 'consider_buckets',
        };
    }

    const hasCustomSafe = inputs.bucketSafeAmount !== null && inputs.bucketSafeAmount !== undefined && inputs.bucketSafeAmount !== '';
    const autoSafe = Math.max(0, results.safeBucketAutoRequired ?? requiredCapital);
    const safeAmount = hasCustomSafe
        ? Math.min(balanceAtRetirement, Math.max(0, Number(inputs.bucketSafeAmount) || 0))
        : Math.min(balanceAtRetirement, autoSafe);
    const surplusAmount = Math.max(0, balanceAtRetirement - safeAmount);
    const safePct = balanceAtRetirement > 0 ? Math.round((safeAmount / balanceAtRetirement) * 100) : 0;
    const surplusPct = Math.max(0, 100 - safePct);
    const safeYearsCoverage = annualGross > 0 ? Math.round((safeAmount / annualGross) * 10) / 10 : 0;
    const surplusYearsCoverage = annualGross > 0 ? Math.round((surplusAmount / annualGross) * 10) / 10 : 0;

    // Compare current bucket setup vs 0 safe bucket (normal + worst crash at its worstStartYear)
    const zeroBucketInputs = { ...inputs, enableBuckets: false };
    const zeroNormalRes = calculateRetirementProjection(zeroBucketInputs);
    const normalDeltaVsNoBuckets = Math.round((results.balanceAtEnd ?? 0) - (zeroNormalRes?.balanceAtEnd ?? 0));

    let worstCrashDeltaVsNoBuckets = 0;
    if (worstCrash) {
        if (worstCrash.isTomorrowCrash) {
            const zeroCrashRes = calculateRetirementProjection(applyTomorrowCrash(zeroBucketInputs));
            worstCrashDeltaVsNoBuckets = Math.round((worstCrash.endBalance ?? 0) - (zeroCrashRes?.balanceAtEnd ?? 0));
        } else {
            const preset = HISTORICAL_CRASH_PRESETS.find((p) => p.id === worstCrash.id);
            if (preset) {
                const scenario = buildCrashScenario(preset, worstCrash.worstStartYear);
                const zeroCrashRes = calculateRetirementProjection({
                    ...zeroBucketInputs,
                    scenarioEnabled: true,
                    scenario,
                });
                worstCrashDeltaVsNoBuckets = Math.round((worstCrash.endBalance ?? 0) - (zeroCrashRes?.balanceAtEnd ?? 0));
            }
        }
    }

    let status = 'balanced'; // 'good' | 'balanced' | 'overallocated' | 'underprotected'
    if (!survivedAll) {
        status = 'underprotected';
    } else if (worstCrashDeltaVsNoBuckets > 25_000) {
        status = 'good';
    } else if (safeAmount > 0 && worstCrashDeltaVsNoBuckets <= 0 && normalDeltaVsNoBuckets < -25_000) {
        status = 'overallocated';
    } else {
        status = 'balanced';
    }

    return {
        enabled: true,
        safeAmount: Math.round(safeAmount),
        surplusAmount: Math.round(surplusAmount),
        safePct,
        surplusPct,
        safeYearsCoverage,
        surplusYearsCoverage,
        normalDeltaVsNoBuckets,
        worstCrashDeltaVsNoBuckets,
        status,
    };
}

const trackActiveInYear = (track, year) => {
    if (!track?.endDate) return true;
    const endYr = parseInt(String(track.endDate).split('-')[0], 10);
    return Number.isNaN(endYr) ? true : endYr >= year;
};

/**
 * Resolves budget items for a given calendar year (mirrors BudgetPlanner.getResolvedItemsForYear):
 * filters expired loan tracks, applies continuous growth/endYear, and merges yearAmounts overrides.
 */
export function resolveBudgetItemsForYear(items = [], yearAmounts = {}, targetYear, baseYear = new Date().getFullYear()) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const safeYearAmounts = yearAmounts && typeof yearAmounts === 'object' ? yearAmounts : {};

    let result = [];
    if (targetYear <= baseYear) {
        const yearData = safeYearAmounts[targetYear] || {};
        result = items.map((item) => {
            if (item.type === 'loan') {
                return { ...item, tracks: (item.tracks || []).filter((tr) => trackActiveInYear(tr, targetYear)) };
            }
            const override = yearData[item.id];
            return override ? { ...item, ...override } : item;
        });
    } else {
        let prevYearItems = items.map((item) => {
            if (item.type === 'loan') {
                return { ...item, tracks: (item.tracks || []).filter((tr) => trackActiveInYear(tr, baseYear)) };
            }
            const override = safeYearAmounts[baseYear]?.[item.id];
            return override ? { ...item, ...override } : item;
        });

        for (let y = baseYear + 1; y <= targetYear; y++) {
            const categoryTotals = {};
            prevYearItems.forEach((item) => {
                if (!isBudgetItemPaused(item) && item.type !== 'loan') {
                    const monthly = item.frequency === 'annual' ? (item.amount || 0) / 12 : (item.amount || 0);
                    categoryTotals[item.categoryId] = (categoryTotals[item.categoryId] || 0) + monthly;
                }
            });

            prevYearItems = prevYearItems.map((prevItem, idx) => {
                const baseItem = items[idx];
                if (baseItem.type === 'loan') {
                    return { ...baseItem, tracks: (baseItem.tracks || []).filter((tr) => trackActiveInYear(tr, y)) };
                }

                let nextItem = { ...prevItem };
                if (baseItem.isContinuous) {
                    if (baseItem.endYear && y > baseItem.endYear) {
                        nextItem.amount = 0;
                    } else {
                        let growth = 0;
                        if (baseItem.growthType === 'fixed') {
                            growth = baseItem.growthValue || 0;
                        } else if (baseItem.growthType === 'percent') {
                            growth = (prevItem.amount || 0) * ((baseItem.growthValue || 0) / 100);
                        } else if (baseItem.growthType === 'categoryPercent') {
                            const catTotalMonthly = categoryTotals[baseItem.categoryId] || 0;
                            const catTotalForFreq = nextItem.frequency === 'annual' ? catTotalMonthly * 12 : catTotalMonthly;
                            growth = catTotalForFreq * ((baseItem.growthValue || 0) / 100);
                        }
                        nextItem.amount = Math.round((prevItem.amount || 0) + growth);
                    }
                }

                const override = safeYearAmounts[y]?.[baseItem.id];
                if (override) {
                    if (baseItem.isContinuous) {
                        const { amount: _a, frequency: _f, ...restOverride } = override;
                        nextItem = { ...nextItem, ...restOverride };
                    } else {
                        nextItem = { ...nextItem, ...override };
                    }
                }

                return nextItem;
            });
        }
        result = prevYearItems;
    }

    return result.filter((item) => {
        const baseItem = items.find((i) => i.id === item.id);
        if (!baseItem) return true;
        if (baseItem.type === 'loan' && (baseItem.tracks || []).length > 0 && (item.tracks || []).length === 0) return false;
        if (baseItem.isContinuous && baseItem.endYear && targetYear > baseItem.endYear) return false;
        return true;
    });
}

function sumResolvedMonthly(resolvedItems) {
    let total = 0;
    let fixed = 0;
    let variable = 0;
    for (const item of resolvedItems) {
        if (!item || isBudgetItemPaused(item) || item.status === 'inactive') continue;
        const m = item.type === 'loan'
            ? (item.tracks || []).reduce((s, tr) => s + (tr.amount || 0), 0)
            : toMonthly(item) || 0;
        total += m;
        if (effectiveIsFixed(item)) fixed += m;
        else variable += m;
    }
    return { total, fixed, variable };
}

/**
 * Summarizes persisted BudgetPlanner data across both the current year and all retirement bridge years,
 * accounting for per-year budget changes (loan payoffs, yearAmounts, continuous growth) AND
 * variable retirement income overrides (inputs.yearlyIncomeOverrides).
 */
/**
 * Calendar years of the retirement period and how many projection months fall in each
 * (same month indexing as the projection; boundary years can be partial).
 * Returns an empty Map when ages are missing or invalid.
 */
export function getRetirementMonthsByYear(inputs, baseYear = new Date().getFullYear(), baseMonth = new Date().getMonth() + 1) {
    const monthsByYear = new Map();
    const monthsToRetirement = getMonthsBetweenAges(inputs?.currentAge, inputs?.retirementStartAge);
    const retirementMonths = getMonthsBetweenAges(inputs?.retirementStartAge, inputs?.retirementEndAge);
    if (monthsToRetirement === null || retirementMonths === null) return monthsByYear;
    if (monthsToRetirement >= 0 && retirementMonths > 0 && monthsToRetirement + retirementMonths <= 120 * 12) {
        for (let month = 1; month <= retirementMonths; month++) {
            const year = getCalendarYearForMonth(monthsToRetirement + month, baseYear, baseMonth);
            monthsByYear.set(year, (monthsByYear.get(year) || 0) + 1);
        }
    }
    return monthsByYear;
}

/**
 * Builds per-year monthly withdrawal amounts based on persisted BudgetPlanner data,
 * with an optional percentage buffer (e.g. +10% above budget expenses).
 * Saved per-year retirement totals (including retirement mode adjustments) take precedence
 * when available; otherwise resolves items/loans/overrides for each year.
 */
export function buildBudgetIncomeByYear(
    budgetData,
    years = [],
    { bufferPct = 0, baseYear = new Date().getFullYear(), inflationRate = 0 } = {}
) {
    const items = Array.isArray(budgetData?.items) ? budgetData.items : [];
    const yearAmounts = budgetData?.yearAmounts || {};
    const savedYearTotals = budgetData?.retirementYearTotals && typeof budgetData.retirementYearTotals === 'object'
        ? budgetData.retirementYearTotals
        : null;
    const active = items.filter((it) => it && !isBudgetItemPaused(it) && it.status !== 'inactive');

    if (active.length === 0 || !Array.isArray(years) || years.length === 0) {
        return {
            hasBudget: false,
            byYear: {},
            rawByYear: {},
            avgRaw: 0,
            avgWithBuffer: 0,
            usesSavedRetirementTotals: false,
        };
    }

    const parsedBuffer = parseFloat(bufferPct);
    const safeBuffer = Number.isFinite(parsedBuffer) ? Math.max(-50, Math.min(200, parsedBuffer)) : 0;
    const multiplier = 1 + safeBuffer / 100;
    const safeInflation = Number.isFinite(Number(inflationRate)) && Number(inflationRate) > 0
        ? Number(inflationRate)
        : 0;

    const rawByYear = {};
    const byYear = {};
    let rawSum = 0;
    let bufferedSum = 0;
    let count = 0;
    let usesSavedRetirementTotals = false;

    // Find the last saved retirement year total so post-bridge pension years (e.g. beyond the saved
    // retirementEndYear in RetirementJourneyView) carry forward the retirement-mode budget instead of
    // suddenly dropping retirement adjustments (`effectiveRetirementAdj`) at an arbitrary year.
    let maxSavedYear = -Infinity;
    let lastSavedTotal = NaN;
    if (savedYearTotals) {
        for (const [yrKey, val] of Object.entries(savedYearTotals)) {
            const yrNum = parseInt(yrKey, 10);
            const numVal = parseFloat(val);
            if (Number.isFinite(yrNum) && Number.isFinite(numVal) && numVal >= 0 && yrNum > maxSavedYear) {
                maxSavedYear = yrNum;
                lastSavedTotal = numVal;
            }
        }
    }

    for (const rawYear of years) {
        const y = parseInt(rawYear, 10);
        if (!Number.isFinite(y)) continue;

        const savedTotal = savedYearTotals ? parseFloat(savedYearTotals[y]) : NaN;
        let budgetAmount;
        if (Number.isFinite(savedTotal) && savedTotal >= 0) {
            budgetAmount = savedTotal;
            usesSavedRetirementTotals = true;
        } else if (Number.isFinite(lastSavedTotal) && y > maxSavedYear) {
            budgetAmount = lastSavedTotal;
            usesSavedRetirementTotals = true;
        } else {
            const resolvedY = resolveBudgetItemsForYear(items, yearAmounts, y, baseYear);
            budgetAmount = sumResolvedMonthly(resolvedY).total;
        }

        if (Number.isFinite(budgetAmount) && budgetAmount > 0) {
            const inflatedAmount = safeInflation > 0
                ? budgetAmount * Math.pow(1 + safeInflation, Math.max(0, y - baseYear))
                : budgetAmount;
            const rawRounded = Math.round(inflatedAmount);
            const bufferedRounded = Math.max(1, Math.round(inflatedAmount * multiplier));
            rawByYear[y] = rawRounded;
            byYear[y] = bufferedRounded;
            rawSum += rawRounded;
            bufferedSum += bufferedRounded;
            count += 1;
        }
    }

    return {
        hasBudget: count > 0,
        byYear,
        rawByYear,
        avgRaw: count > 0 ? Math.round(rawSum / count) : 0,
        avgWithBuffer: count > 0 ? Math.round(bufferedSum / count) : 0,
        usesSavedRetirementTotals,
    };
}

/**
 * Compares the user's current retirement projection against withdrawing strictly
 * according to the per-year budget plan (with its chosen percentage buffer).
 */
export function comparePlanWithBudget(inputs, budgetPlan) {
    if (!inputs || !budgetPlan?.hasBudget) return null;
    try {
        const hasTargetEnd = inputs.targetEndBalance !== '' && inputs.targetEndBalance != null && !isNaN(parseFloat(inputs.targetEndBalance));
        const baseline = hasTargetEnd
            ? runProjectionWithGoalSeek(inputs).projection
            : calculateRetirementProjection(inputs, null, { skipNI: true });

        const fastOpts = baseline?._accumResult
            ? { precomputedAccum: baseline._accumResult, skipValidation: true, skipNI: true }
            : { skipValidation: true, skipNI: true };

        const budgetProj = calculateRetirementProjection({
            ...inputs,
            withdrawalStrategy: 'fixed',
            yearlyIncomeOverrides: { ...budgetPlan.byYear },
            targetEndBalance: '',
        }, null, fastOpts);

        const baseEnd = baseline?.balanceAtEnd ?? 0;
        const budgetEnd = budgetProj?.balanceAtEnd ?? 0;
        const baseReq = baseline?.requiredCapitalAtRetirement ?? 0;
        const budgetReq = budgetProj?.requiredCapitalAtRetirement ?? 0;
        const baseSurplus = baseline?.surplus ?? 0;
        const budgetSurplus = budgetProj?.surplus ?? 0;
        const baseAvgNet = baseline?.averageNetWithdrawal ?? 0;
        const budgetAvgNet = budgetProj?.averageNetWithdrawal ?? 0;

        return {
            baseline: {
                balanceAtEnd: baseEnd,
                ranOutAtAge: baseline?.ranOutAtAge ?? null,
                requiredCapitalAtRetirement: baseReq,
                surplus: baseSurplus,
                averageNetWithdrawal: baseAvgNet,
            },
            budget: {
                balanceAtEnd: budgetEnd,
                ranOutAtAge: budgetProj?.ranOutAtAge ?? null,
                requiredCapitalAtRetirement: budgetReq,
                surplus: budgetSurplus,
                averageNetWithdrawal: budgetAvgNet,
            },
            delta: {
                balanceAtEnd: budgetEnd - baseEnd,
                requiredCapitalAtRetirement: budgetReq - baseReq,
                surplus: budgetSurplus - baseSurplus,
                averageNetWithdrawal: budgetAvgNet - baseAvgNet,
            },
        };
    } catch {
        return null;
    }
}

/**
 * Annual rate the budget screen projects expenses with: the plan's inflation, or a country default when none
 * is set (same rule as the budget screen). Decimal (0.025 = 2.5%).
 */
/** Default spending goal: expenses at or below this share of the monthly withdrawal (the user can change it) */
export const BUDGET_TARGET_RATIO = 0.75;

export function budgetInflationRate(inputs) {
    // Only the inflation set in the parameters (0 = no budget inflation anywhere)
    const r = parseFloat(inputs?.inflationRate) || 0;
    return r > 0 ? r / 100 : 0;
}

/**
 * Budget vs target per retirement year. With options.inflationRate (decimal) > 0, budget amounts (entered in
 * today's prices) are grown by that rate to each year — the leading figures — and the same summary in
 * today's prices is attached as `today`. The target (withdrawal) is never inflated: it is fixed as entered.
 * options.targetRatio: the spending goal as a share of the withdrawal (default BUDGET_TARGET_RATIO); years above it
 * are marked overRatio.
 */
export function summarizeBudgetData(budgetData, desiredMonthlyOrInputs = 0, baseYear = new Date().getFullYear(), baseMonth = new Date().getMonth() + 1, options = {}) {
    const rate = options?.inflationRate > 0 ? options.inflationRate : 0;
    const ratio = options?.targetRatio > 0 ? options.targetRatio : BUDGET_TARGET_RATIO;
    // yearsAhead: the inputs describe the plan as it will start that many years from now
    const yearsAhead = Math.max(0, Math.round(options?.yearsAhead) || 0);
    const main = summarizeBudgetCore(budgetData, desiredMonthlyOrInputs, baseYear, baseMonth, rate, ratio, yearsAhead);
    main.inflationRate = rate;
    // Prices of the day the plan starts (today, unless yearsAhead is set)
    main.today = rate > 0
        ? summarizeBudgetCore(budgetData, desiredMonthlyOrInputs, baseYear, baseMonth, 0, ratio, yearsAhead, Math.pow(1 + rate, yearsAhead))
        : null;
    return main;
}

/**
 * Break-even inflation for the budget: the yearly inflation (expenses grow from today's prices, the target stays
 * fixed) at which spending first goes above the target.
 *  - firstYearRate / firstYear: lowest rate that makes at least one retirement year exceed the target, and that year
 *    (0 = already above the target without inflation; null = no rate can do it, e.g. only the current year left).
 *  - totalRate: rate at which the total over all years turns negative (0 = already; null = not below 50%).
 */
export function budgetBreakEvenInflation(budgetData, inputs, baseYear = new Date().getFullYear(), baseMonth = new Date().getMonth() + 1, { ratio = 1 } = {}) {
    const today = summarizeBudgetCore(budgetData, inputs, baseYear, baseMonth, 0);
    if (!today.hasData || today.yearlyComparison.length === 0) return null;
    let firstYearRate = null;
    let firstYear = null;
    for (const r of today.yearlyComparison) {
        const n = Math.max(0, r.year - baseYear);
        // With ratio < 1 the line is a share of the target (e.g. 70%), not the target itself
        const limit = r.targetMonthly * ratio;
        let rate;
        if (r.budgetMonthly > limit) rate = 0;
        else if (n === 0 || r.budgetMonthly <= 0) continue;
        else rate = Math.pow(limit / r.budgetMonthly, 1 / n) - 1;
        if (firstYearRate === null || rate < firstYearRate) {
            firstYearRate = rate;
            firstYear = r.year;
        }
    }
    // The all-years total is measured against the full target only
    if (ratio !== 1) return { firstYearRate, firstYear, totalRate: undefined };
    let totalRate;
    if (today.totalDiff < 0) totalRate = 0;
    else if (summarizeBudgetCore(budgetData, inputs, baseYear, baseMonth, 0.5).totalDiff >= 0) totalRate = null;
    else {
        let lo = 0;
        let hi = 0.5;
        for (let i = 0; i < 40; i++) {
            const mid = (lo + hi) / 2;
            if (summarizeBudgetCore(budgetData, inputs, baseYear, baseMonth, mid).totalDiff < 0) hi = mid;
            else lo = mid;
        }
        totalRate = hi;
    }
    return { firstYearRate, firstYear, totalRate };
}

function summarizeBudgetCore(budgetData, desiredMonthlyOrInputs, baseYear, baseMonth, inflationRate, targetRatio = BUDGET_TARGET_RATIO, yearsAhead = 0, priceFactor = 1) {
    const isInputsObj = desiredMonthlyOrInputs && typeof desiredMonthlyOrInputs === 'object';
    const inputs = isInputsObj ? desiredMonthlyOrInputs : null;
    const baseTarget = isInputsObj
        ? (parseFloat(inputs.monthlyNetIncomeDesired) || 0)
        : (parseFloat(desiredMonthlyOrInputs) || 0);

    const items = Array.isArray(budgetData?.items) ? budgetData.items : [];
    const yearAmounts = budgetData?.yearAmounts || {};
    // Per-year totals saved by the budget screen (incl. retirement adjustments) take precedence
    const savedYearTotals = budgetData?.retirementYearTotals && typeof budgetData.retirementYearTotals === 'object'
        ? budgetData.retirementYearTotals
        : null;
    const active = items.filter((it) => it && !isBudgetItemPaused(it) && it.status !== 'inactive');

    // Current year snapshot
    const resolvedNow = resolveBudgetItemsForYear(items, yearAmounts, baseYear, baseYear);
    const nowSums = sumResolvedMonthly(resolvedNow);

    // Use the same month indices as the retirement projection. A boundary
    // calendar year can have only a few withdrawal months, or none at all.
    const hasAges = getMonthsBetweenAges(inputs?.currentAge, inputs?.retirementStartAge) !== null
        && getMonthsBetweenAges(inputs?.retirementStartAge, inputs?.retirementEndAge) !== null;
    // A call with only a spending number describes the current budget.
    const monthsByYear = hasAges
        ? getRetirementMonthsByYear(inputs, baseYear, baseMonth)
        : new Map([[baseYear, 12]]);

    const overrides = inputs?.yearlyIncomeOverrides && typeof inputs.yearlyIncomeOverrides === 'object'
        ? inputs.yearlyIncomeOverrides
        : {};

    const yearlyComparison = [];
    let overrideYearsCount = 0;
    let monthsCount = 0;
    let targetTotal = 0;
    let budgetTotal = 0;
    // Running total of (target − budget) × months: the money left over (or missing) by the end of each year, without returns
    let cumulativeDiff = 0;
    for (const [y, months] of monthsByYear) {
        const ovVal = parseFloat(overrides[y]);
        const hasOverride = Number.isFinite(ovVal) && ovVal > 0 && Math.abs(ovVal - baseTarget) > 0.5;
        if (hasOverride) overrideYearsCount++;
        const targetAmount = Number.isFinite(ovVal) && ovVal > 0 ? ovVal : baseTarget;
        const budgetYear = y + yearsAhead;
        const resolvedY = active.length > 0 ? resolveBudgetItemsForYear(items, yearAmounts, budgetYear, baseYear) : [];
        const savedTotal = savedYearTotals ? parseFloat(savedYearTotals[budgetYear]) : NaN;
        // Expenses are entered in today's prices; with inflation on they grow to each year's prices
        const budgetAmount = (active.length > 0 && Number.isFinite(savedTotal)
            ? savedTotal
            : sumResolvedMonthly(resolvedY).total) * Math.pow(1 + inflationRate, Math.max(0, budgetYear - baseYear)) * priceFactor;
        const targetMonthly = Math.round(targetAmount);
        const budgetMonthly = Math.round(budgetAmount);
        monthsCount += months;
        targetTotal += targetAmount * months;
        budgetTotal += budgetAmount * months;
        const yearDiff = (targetMonthly - budgetMonthly) * months;
        cumulativeDiff += yearDiff;
        yearlyComparison.push({
            year: y,
            months,
            budgetMonthly,
            targetMonthly,
            diff: targetMonthly - budgetMonthly,
            pctOfTarget: targetMonthly > 0 ? Math.round((budgetMonthly / targetMonthly) * 100) : null,
            overRatio: targetMonthly > 0 && budgetMonthly > targetMonthly * targetRatio,
            yearDiff,
            cumulativeDiff,
            hasIncomeOverride: hasOverride,
        });
    }

    const targets = yearlyComparison.map((r) => r.targetMonthly);
    const budgets = yearlyComparison.map((r) => r.budgetMonthly);
    const targetAvg = Math.round(monthsCount > 0 ? targetTotal / monthsCount : baseTarget);
    const targetMin = targets.length ? Math.min(...targets) : Math.round(baseTarget);
    const targetMax = targets.length ? Math.max(...targets) : Math.round(baseTarget);

    const budgetAvg = Math.round(monthsCount > 0 ? budgetTotal / monthsCount : nowSums.total);
    const budgetMin = budgets.length ? Math.min(...budgets) : Math.round(nowSums.total);
    const budgetMax = budgets.length ? Math.max(...budgets) : Math.round(nowSums.total);
    const peakBudgetRow = yearlyComparison.reduce(
        (peak, cur) => (!peak || cur.budgetMonthly > peak.budgetMonthly ? cur : peak),
        null
    );
    const minAvgWithdrawalForRatio = active.length > 0 && targetRatio > 0 && monthsCount > 0
        ? Math.ceil(budgetTotal / (monthsCount * targetRatio))
        : null;
    const minFixedWithdrawalForRatio = active.length > 0 && targetRatio > 0 && budgetMax > 0
        ? Math.ceil(budgetMax / targetRatio)
        : null;

    const avgDiff = targetAvg - budgetAvg;
    const deficitYears = yearlyComparison.filter((r) => r.diff < 0);
    const ratioOverYears = yearlyComparison.filter((r) => r.overRatio);
    const worstYear = yearlyComparison.reduce(
        (worst, cur) => (!worst || cur.diff < worst.diff ? cur : worst),
        null
    );

    // Additional income entries count
    const additionalIncomeEntries = Array.isArray(inputs?.additionalYearlyIncome)
        ? inputs.additionalYearlyIncome.filter((e) => e && e.enabled !== false && (parseFloat(e.monthlyAmount ?? e.amount) || 0) > 0)
        : [];

    const effectiveBudgetForPct = active.length > 0 ? budgetAvg : Math.round(nowSums.total);
    const effectiveTargetForPct = targetAvg > 0 ? targetAvg : Math.round(baseTarget);
    const pctOfTarget = effectiveTargetForPct > 0 ? Math.round((effectiveBudgetForPct / effectiveTargetForPct) * 100) : null;

    return {
        hasData: active.length > 0,
        itemCount: active.length,
        totalMonthly: Math.round(nowSums.total),
        fixedMonthly: Math.round(nowSums.fixed),
        variableMonthly: Math.round(nowSums.variable),
        diffVsTarget: Math.round(baseTarget - nowSums.total),
        pctOfTarget,
        // Multi-year retirement projection fields
        startYear: yearlyComparison[0]?.year ?? baseYear,
        endYear: yearlyComparison.at(-1)?.year ?? baseYear,
        monthsCount,
        yearsCount: yearlyComparison.length,
        yearlyComparison,
        budgetAvg,
        budgetMin,
        budgetMax,
        budgetVaries: active.length > 0 && (budgetMax - budgetMin) > 50,
        targetAvg,
        targetMin,
        targetMax,
        hasVariableIncome: overrideYearsCount > 0 || (targetMax - targetMin) > 50,
        overrideYearsCount,
        avgDiff,
        // Total over the whole retirement, nominal (no returns); negative = more spending than the target
        totalDiff: cumulativeDiff,
        deficitYearsCount: deficitYears.length,
        // Years whose spending is above the spending goal (a share of the target)
        targetRatio,
        ratioOverYearsCount: ratioOverYears.length,
        firstRatioOverYear: ratioOverYears[0]?.year ?? null,
        minAvgWithdrawalForRatio,
        minFixedWithdrawalForRatio,
        peakBudgetYear: peakBudgetRow?.year ?? null,
        worstYear,
        firstYear: yearlyComparison[0] || null,
        lastYear: yearlyComparison[yearlyComparison.length - 1] || null,
        additionalIncomeCount: additionalIncomeEntries.length,
    };
}

/**
 * Summarizes persisted RetirementChecklist state (completed vs open + urgent open items).
 */
export function summarizeChecklistData(checklistState) {
    const categories = Array.isArray(checklistState?.categories) ? checklistState.categories : [];
    const checkedSet = new Set(Array.isArray(checklistState?.checkedItems) ? checklistState.checkedItems : []);
    const dismissedSet = new Set(
        Array.isArray(checklistState?.dismissedItems)
            ? checklistState.dismissedItems.map((d) => (typeof d === 'string' ? d : d?.id)).filter(Boolean)
            : []
    );

    const allItems = categories.flatMap((cat) =>
        (Array.isArray(cat?.items) ? cat.items : [])
            .filter((item) => item && !dismissedSet.has(item.id))
            .map((item) => ({ ...item, categoryId: cat.id }))
    );

    const total = allItems.length;
    const done = allItems.filter((item) => checkedSet.has(item.id)).length;
    const openItems = allItems.filter((item) => !checkedSet.has(item.id));
    const priorityRank = { critical: 0, high: 1, medium: 2, low: 3 };
    const sortedOpen = [...openItems].sort(
        (a, b) => (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9)
    );
    const urgentOpen = sortedOpen.filter((it) => it.priority === 'critical' || it.priority === 'high');

    return {
        hasData: total > 0,
        total,
        done,
        open: openItems.length,
        pctDone: total > 0 ? Math.round((done / total) * 100) : 0,
        urgentCount: urgentOpen.length,
        topOpenItems: sortedOpen.slice(0, 3).map((it) => ({
            id: it.id,
            title: it.title || it.text || '',
            priority: it.priority || 'medium',
        })),
    };
}

/**
 * Deterministic seeded PRNG (Mulberry32) so Monte Carlo success rate doesn't jitter on re-renders.
 */
/**
 * Monte Carlo success probability for the summary screen.
 * Uses the shared engine (utils/monteCarlo.js) with the same seed, iterations and sampling
 * as the dashboard simulation, so both screens show the same success rate for the same plan.
 */
export function computeMonteCarloSuccessSummary(inputs, iterations = MONTE_CARLO_ITERATIONS) {
    if (!inputs) return null;
    const prepared = prepareMonteCarloInputs(inputs);
    const { baseResult, results } = runMonteCarloPaths(prepared, { iterations });
    const stats = summarizeMonteCarloResults(results, baseResult);
    if (!stats) return null;
    return {
        iterations: stats.iterations,
        successCount: stats.successCount,
        successRatePct: stats.successRatePct,
        incomeTargetCoverageRatePct: stats.incomeTargetCoverageRatePct,
        p10Balance: Math.round(stats.p10Balance || 0),
        medianBalance: Math.round(stats.medianBalance || 0),
    };
}

/**
 * The heavy summary-screen analyses (≈ hundreds of projections), bundled so they can run
 * off the main thread in the simulation worker. Each part fails independently.
 */
export function computeSummaryAnalytics(inputs, results) {
    let crashSummary = null;
    let oneMoreYear = null;
    let monteCarlo = null;
    let historicalBacktest = null;
    try { crashSummary = computeCrashResilienceSummary(inputs); } catch { crashSummary = null; }
    try { oneMoreYear = computeOneMoreYearAnalysis(inputs, results, crashSummary); } catch { oneMoreYear = null; }
    try { monteCarlo = computeMonteCarloSuccessSummary(inputs); } catch { monteCarlo = null; }
    try {
        const bt = runHistoricalBacktest(inputs, { equityWeight: 0.8, scope: 'decumulation', baseProjection: results ?? null });
        if (bt) {
            historicalBacktest = {
                successRate: bt.successRate,
                survivedCount: bt.survivedCount,
                failedCount: bt.failedCount,
                totalCohorts: bt.totalCohorts,
                abovePlanCount: bt.abovePlanCount,
                abovePlanPct: bt.abovePlanPct,
                nearPlanCount: bt.nearPlanCount,
                nearPlanPct: bt.nearPlanPct,
                belowPlanSurvivedCount: bt.belowPlanSurvivedCount,
                belowPlanSurvivedPct: bt.belowPlanSurvivedPct,
                nearPlanBandPct: bt.nearPlanBandPct,
                firstStartYear: bt.firstStartYear,
                lastStartYear: bt.lastStartYear,
                medianEndBalance: bt.medianEndBalance,
                p10EndBalance: bt.p10EndBalance,
                worstYear: bt.worstCohort?.startYear ?? null,
                worstSurvived: bt.worstCohort?.survived ?? true,
                worstRanOutAtAge: bt.worstCohort?.ranOutAtAge ?? null,
                worstEndBalance: bt.worstCohort?.endBalance ?? 0,
            };
        }
    } catch { historicalBacktest = null; }
    return { crashSummary, oneMoreYear, monteCarlo, historicalBacktest };
}

/**
 * Summarizes active lifeEvents: total expenses, total income, net impact, and upcoming event.
 */
export function summarizeLifeEvents(lifeEvents = [], currentAge = 0, retEndAge = 65) {
    const list = Array.isArray(lifeEvents) ? lifeEvents : [];
    const nowYear = new Date().getFullYear();

    let activeCount = 0;
    let expenseCount = 0;
    let incomeCount = 0;
    let totalExpenses = 0;
    let totalIncome = 0;
    let upcoming = null;

    for (const ev of list) {
        if (!ev || ev.enabled === false) continue;

        const startYr = ev.startDate?.year ? parseInt(ev.startDate.year, 10) : null;
        const startMo = ev.startDate?.month ? parseInt(ev.startDate.month, 10) : 1;
        const endYr = ev.endDate?.year ? parseInt(ev.endDate.year, 10) : null;
        const endMo = ev.endDate?.month ? parseInt(ev.endDate.month, 10) : 12;

        // Skip past one-time events (before current year)
        if (
            (ev.type === EVENT_TYPES.ONE_TIME_INCOME || ev.type === EVENT_TYPES.ONE_TIME_EXPENSE) &&
            startYr && startYr < nowYear
        ) {
            continue;
        }

        activeCount++;
        let impact = 0;
        let isExpense = false;

        if (ev.type === EVENT_TYPES.ONE_TIME_INCOME) {
            impact = Math.abs(parseFloat(ev.amount) || 0);
            isExpense = false;
        } else if (ev.type === EVENT_TYPES.ONE_TIME_EXPENSE) {
            impact = Math.abs(parseFloat(ev.amount) || 0);
            isExpense = true;
        } else if (ev.type === EVENT_TYPES.INCOME_CHANGE || ev.type === EVENT_TYPES.EXPENSE_CHANGE) {
            const monthly = parseFloat(ev.monthlyChange ?? ev.amount) || 0;
            const effectiveStartYr = startYr || nowYear;
            const effectiveEndYr = endYr || (nowYear + Math.max(1, Math.round(retEndAge - currentAge)));
            const months = Math.max(1, (effectiveEndYr - effectiveStartYr) * 12 + (endMo - startMo) + 1);
            impact = Math.abs(monthly) * months;
            // For EXPENSE_CHANGE positive monthlyChange = extra expense; for INCOME_CHANGE positive = extra income
            isExpense = ev.type === EVENT_TYPES.EXPENSE_CHANGE ? monthly >= 0 : monthly < 0;
        }

        if (isExpense) {
            expenseCount++;
            totalExpenses += impact;
        } else {
            incomeCount++;
            totalIncome += impact;
        }

        if (startYr && startYr >= nowYear) {
            if (!upcoming || startYr < upcoming.year) {
                upcoming = {
                    description: ev.description || '',
                    year: startYr,
                    amount: Math.round(impact),
                    isExpense,
                };
            }
        }
    }

    return {
        hasData: activeCount > 0,
        activeCount,
        expenseCount,
        incomeCount,
        totalExpenses: Math.round(totalExpenses),
        totalIncome: Math.round(totalIncome),
        netImpact: Math.round(totalIncome - totalExpenses),
        upcoming,
    };
}

/**
 * Computes Actual vs Plan progress from saved profile history snapshots
 * using the exact same Modified Dietz interval weighting as ProfileHistoryModal.
 */
export function summarizePlanVsActual(historyEntries = [], currentInputs = null, nowTs = Date.now()) {
    const entries = Array.isArray(historyEntries) ? historyEntries : [];
    const asc = entries
        .filter((e) => e && !Number.isNaN(parseFloat(e.data?.currentSavings)) && e.createdAt)
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    if (asc.length === 0) return { hasData: false };

    const MS_PER_MONTH = 1000 * 60 * 60 * 24 * 30.4375;

    // If 2+ snapshots exist, compute exact ProfileHistoryModal Modified Dietz whole-history summary
    if (asc.length >= 2) {
        const rows = [];
        for (let i = 1; i < asc.length; i++) {
            const prev = asc[i - 1];
            const cur = asc[i];
            const b0 = parseFloat(prev.data.currentSavings);
            const b1 = parseFloat(cur.data.currentSavings);
            const months = Math.max(0, (cur.createdAt - prev.createdAt) / MS_PER_MONTH);
            const monthlyContribution = parseFloat(prev.data.monthlyContribution) || 0;
            const contributions = monthlyContribution * months;
            const plannedPct = parseFloat(prev.data.annualReturnRate);
            rows.push({
                b0,
                b1,
                months,
                contributions,
                plannedPct: Number.isNaN(plannedPct) ? null : plannedPct,
            });
        }

        const first = rows[0];
        const last = rows[rows.length - 1];
        const months = rows.reduce((s, r) => s + r.months, 0);
        const contributions = rows.reduce((s, r) => s + r.contributions, 0);
        const growth = last.b1 - first.b0 - contributions;
        const base = first.b0 + contributions / 2;
        const actualRate = base > 0 ? growth / base : null;

        const rated = rows.filter((r) => r.plannedPct != null && r.months > 0);
        const ratedMonths = rated.reduce((s, r) => s + r.months, 0);
        const plannedPct = ratedMonths > 0
            ? rated.reduce((s, r) => s + r.plannedPct * r.months, 0) / ratedMonths
            : null;
        const expectedRate = plannedPct == null ? null : Math.pow(1 + plannedPct / 100, months / 12) - 1;
        const expectedGrowth = (expectedRate != null && base > 0) ? base * expectedRate : 0;
        const expectedBalance = first.b0 + contributions + expectedGrowth;
        const delta = last.b1 - expectedBalance;
        const actualPct = actualRate == null ? null : Math.round(actualRate * 1000) / 10;
        const annualizedActualPct = (actualRate != null && months >= 1 && (1 + actualRate) > 0)
            ? Math.round((Math.pow(1 + actualRate, 12 / months) - 1) * 1000) / 10
            : null;
        const expectedPct = expectedRate == null ? null : Math.round(expectedRate * 1000) / 10;
        const onTrack = (actualRate != null && expectedRate != null)
            ? actualRate >= expectedRate - 0.0001
            : delta >= -1000;

        return {
            hasData: true,
            snapshotsCount: asc.length,
            baselineBalance: Math.round(first.b0),
            baselineDate: asc[0].createdAt,
            actualBalance: Math.round(last.b1),
            expectedBalance: Math.round(expectedBalance),
            delta: Math.round(delta),
            deltaPct: expectedBalance > 0 ? Math.round((delta / expectedBalance) * 1000) / 10 : 0,
            actualPct,
            annualizedActualPct,
            expectedPct,
            onTrack,
            monthsTracked: Math.round(months * 10) / 10,
        };
    }

    // Fallback when only 1 snapshot exists: compare baseline snapshot to currentInputs today
    const base = asc[0];
    const B0 = parseFloat(base.data.currentSavings) || 0;
    const C = parseFloat(base.data.monthlyContribution) || 0;
    const r = parseFloat(base.data.annualReturnRate) || 0;
    const currentVal = currentInputs && !Number.isNaN(parseFloat(currentInputs.currentSavings))
        ? parseFloat(currentInputs.currentSavings)
        : B0;
    const monthsElapsed = Math.max(0, (nowTs - base.createdAt) / MS_PER_MONTH);
    const contributions = C * monthsElapsed;
    const dietzBase = B0 + contributions / 2;
    const expectedRate = Math.pow(1 + r / 100, monthsElapsed / 12) - 1;
    const expectedGrowth = dietzBase > 0 ? dietzBase * expectedRate : 0;
    const expectedBalance = B0 + contributions + expectedGrowth;
    const delta = currentVal - expectedBalance;
    const actualRate = dietzBase > 0 ? (currentVal - B0 - contributions) / dietzBase : null;

    return {
        hasData: true,
        snapshotsCount: 1,
        baselineBalance: Math.round(B0),
        baselineDate: base.createdAt,
        actualBalance: Math.round(currentVal),
        expectedBalance: Math.round(expectedBalance),
        delta: Math.round(delta),
        deltaPct: expectedBalance > 0 ? Math.round((delta / expectedBalance) * 1000) / 10 : 0,
        actualPct: actualRate == null ? null : Math.round(actualRate * 1000) / 10,
        expectedPct: Math.round(expectedRate * 1000) / 10,
        onTrack: delta >= -1000,
        monthsTracked: Math.round(monthsElapsed * 10) / 10,
    };
}
