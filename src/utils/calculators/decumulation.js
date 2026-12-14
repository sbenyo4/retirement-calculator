
import { WITHDRAWAL_STRATEGIES, EVENT_TYPES } from '../../constants.js';
import { capeToWithdrawalRate, FUNDING_SHORTFALL_TOLERANCE, getCalendarYearForMonth, getMonthFromDate, getMonthlyAmount, getMonthlyRateForMonth } from './helpers.js';
import { calculatePrePassRequiredCapital } from './buckets.js';
import { buildProjectedPensionSchedule } from '../pensionCalculator.js';

/**
 * Calculates the decumulation phase (Retirement Start -> End).
 */
export function calculateDecumulation({
    startMonthIndex, // Usually monthsToRetirement
    monthsInRetirement,
    balanceAtRetirement,
    totalPrincipal, // At retirement
    retirementStartAge,
    inputs,
    annualReturnRate,
    taxRateDecimal,
    safeTaxRateDecimal = null,
    safeTaxMode = 'real',
    inflationRate = 0,
    startYear,
    startMonth,
    // Nominal model: annual CPI %. The cost basis is indexed by it each month (real capital-gains tax),
    // and CPI-linked pension income grows with it. 0 in the legacy real-terms model.
    basisIndexRate = 0
}) {
    const basisMonthlyIndex = basisIndexRate > 0 ? Math.pow(1 + basisIndexRate / 100, 1 / 12) - 1 : 0;
    const effectiveSafeTaxRateDecimal = safeTaxRateDecimal !== null && safeTaxRateDecimal !== undefined
        ? safeTaxRateDecimal
        : taxRateDecimal;
    const safeMonthlyInflation = (safeTaxMode === 'nominal' && inflationRate > 0)
        ? Math.pow(1 + inflationRate / 100, 1 / 12) - 1
        : 0;
    const {
        monthlyNetIncomeDesired,
        withdrawalStrategy = WITHDRAWAL_STRATEGIES.FIXED,
        withdrawalPercentage = 4,
        fourPercentMode = 'net',
        lifeEvents = [],
        variableRatesEnabled,
        variableRates,
        enableBuckets,
        bucketSafeRate = 0,
        bucketSurplusRate = 0,
        bucketSafeAmount = null,
        bucketSafeDrawMode = 'weak',
        bucketSafeWeakOrder = 'chronological',
        bucketSafeRefill = false,
        bucketSafeRefillTaxable = true,
        safeVariableRates = {},
        surplusVariableRates = {},
        additionalYearlyIncome = [],
        yearlyIncomeOverrides = {},
        capeRatio = 33.5
    } = inputs;

    const incomeOverrideByYear = {};
    if (yearlyIncomeOverrides && typeof yearlyIncomeOverrides === 'object') {
        Object.entries(yearlyIncomeOverrides).forEach(([year, amount]) => {
            const parsedYear = parseInt(year);
            const parsedAmount = parseFloat(amount);
            if (parsedYear > 0 && !isNaN(parsedAmount) && parsedAmount > 0) {
                incomeOverrideByYear[parsedYear] = parsedAmount;
            }
        });
    }
    const getTargetIncomeForYear = (year) => incomeOverrideByYear[year] || monthlyNetIncomeDesired;

    // Pre-build calendar-year → monthly income map for O(1) lookup in the hot loop
    const additionalIncomeByYear = {};
    (Array.isArray(additionalYearlyIncome) ? additionalYearlyIncome : []).forEach(e => {
        const from = parseInt(e.startYear);
        const to = e.endYear ? parseInt(e.endYear) : from;
        const amount = parseFloat(e.monthlyAmount) || 0;
        if (e.enabled === false) return;
        if (amount > 0 && from > 0 && to >= from) {
            for (let y = from; y <= to; y++) {
                additionalIncomeByYear[y] = (additionalIncomeByYear[y] || 0) + amount;
            }
        }
    });
    // Optionally compute month-level net pension + NI schedule (and year-averaged map for pre-pass)
    let pensionByMonth = null;
    const prePassAdditionalIncomeByYear = { ...additionalIncomeByYear };
    if (inputs.includePensionInProjection) {
        const schedule = buildProjectedPensionSchedule(inputs, startYear, startMonth, startMonthIndex, monthsInRetirement);
        pensionByMonth = schedule.byMonth;
        // Pension amounts are in today's money and CPI-linked: in the nominal model they grow with the CPI
        const isPensionSeries = Array.isArray(pensionByMonth) || ArrayBuffer.isView(pensionByMonth);
        if (basisMonthlyIndex && isPensionSeries) {
            const indexed = new Float64Array(pensionByMonth.length);
            const indexedYearSums = {};
            const indexedYearCounts = {};
            for (let m = 0; m < pensionByMonth.length; m++) {
                const amt = pensionByMonth[m];
                const val = amt ? amt * Math.pow(1 + basisMonthlyIndex, startMonthIndex + m) : amt;
                indexed[m] = val;
                if (m >= 1 && val > 0) {
                    const y = startYear + Math.floor((startMonth - 1 + startMonthIndex + m) / 12);
                    indexedYearSums[y] = (indexedYearSums[y] || 0) + val;
                    indexedYearCounts[y] = (indexedYearCounts[y] || 0) + 1;
                }
            }
            pensionByMonth = indexed;
            Object.entries(indexedYearSums).forEach(([yr, sum]) => {
                const y = parseInt(yr, 10);
                const avg = Math.round(sum / (indexedYearCounts[yr] || 1));
                if (y > 0 && avg > 0) {
                    prePassAdditionalIncomeByYear[y] = (prePassAdditionalIncomeByYear[y] || 0) + avg;
                }
            });
        } else {
            Object.entries(schedule.byYear).forEach(([yr, amt]) => {
                const y = parseInt(yr, 10);
                if (y > 0 && amt > 0) {
                    prePassAdditionalIncomeByYear[y] = (prePassAdditionalIncomeByYear[y] || 0) + amt;
                }
            });
        }
    }
    const hasAdditionalIncome = Object.keys(additionalIncomeByYear).length > 0 || (pensionByMonth !== null && pensionByMonth.length > 0);

    let history = [];
    let currentMonth = startMonthIndex;

    let retirementBalance = balanceAtRetirement;
    // Track principal (cost basis) for REALISTIC tax calculation
    // Tax is only paid on PROFIT portion of withdrawals, not on annual growth
    let currentPrincipal = totalPrincipal;
    const principalAtRetirement = totalPrincipal;

    let ranOutAtAge = null;
    let hasFundingShortfall = false;
    let incomeShortfallMonths = 0;
    let incomeShortfallTotal = 0;
    let initialGrossWithdrawal = 0;
    let initialNetWithdrawal = 0;
    let accumulatedWithdrawals = 0;
    let totalNetWithdrawal = 0;

    // Strategies setup
    const fourPercentMonthly = (balanceAtRetirement * 0.04) / 12;
    let dynamicBaseWithdrawal = monthlyNetIncomeDesired;
    let dynamicAnnualGrowth = 1; // cumulative (1+r) product over the current 12-month window
    // Expected growth over the same window. In bucket mode the realized return is the blend of
    // both buckets, so the benchmark must be the same blend of the *configured* bucket rates —
    // comparing it to the overall portfolio rate would trigger systematic cuts when Safe < portfolio rate.
    let dynamicExpectedGrowth = 1;
    const toMonthly = (annualPct) => Math.pow(1 + Math.max(-99.99, annualPct) / 100, 1 / 12) - 1;
    const expectedPortfolioMonthly = toMonthly(annualReturnRate);
    const expectedSafeMonthly = toMonthly(bucketSafeRate);
    const expectedSurplusMonthly = toMonthly(bucketSurplusRate);
    let previousTargetMonthlyIncome = monthlyNetIncomeDesired;
    // Strategies whose rule sets the portfolio withdrawal itself (outside income comes on top of it)
    const isPortfolioDefinedStrategy = [
        WITHDRAWAL_STRATEGIES.FOUR_PERCENT,
        WITHDRAWAL_STRATEGIES.PERCENTAGE,
        WITHDRAWAL_STRATEGIES.INTEREST_ONLY,
        WITHDRAWAL_STRATEGIES.VPW,
        WITHDRAWAL_STRATEGIES.CAPE,
    ].includes(withdrawalStrategy);

    // Guardrails (Guyton-Klinger): track portfolio withdrawal rate vs initial
    let guardrailsBaseWithdrawal = monthlyNetIncomeDesired;
    const guardrailsInitialRate = balanceAtRetirement > 0
        ? (monthlyNetIncomeDesired * 12) / balanceAtRetirement
        : 0;

    // Required Capital PV Accumulator (high-water mark so future surplus income cannot retroactively cover earlier deficits)
    let requiredCapitalPV = 0;
    let requiredCapitalCumulativePV = 0;
    // Running product of (1 + r_k) for each retirement month k.
    // Using a per-month cumulative factor instead of (1+r)^i lets us discount with the actual
    // variable rate for each month, so requiredCapitalPV is consistent with the simulation.
    let requiredCapitalCumulativeFactor = 1;
    // In buckets mode, track exact gross PV discounted by the actual bucket funding each month
    // (safe rate while safe bucket covers withdrawals, surplus rate once safe bucket depletes).
    let bucketRequiredCapitalPV = 0;
    let bucketRequiredCapitalCumulativePV = 0;
    let bucketPVCumulativeFactor = 1;
    let hasCustomSafeAmount = false;

    // Track active adjustments
    let activeExpenseAdjustment = 0;
    let activeIncomeAdjustment = 0;

    // --- BUCKETS SETUP ---
    let safeBalance = 0;
    let surplusBalance = 0;
    // Track principal per bucket for accurate tax calculation
    let safePrincipal = 0;
    let surplusPrincipal = 0;
    let safeBucketAutoRequired = 0;
    let initialSafeTarget = 0;

    if (enableBuckets) {
        // Calculate profit ratio at retirement for pre-pass principal ratio evolution
        const totalProfitAtRetirement = retirementBalance - principalAtRetirement;
        const profitRatioAtRetirement = retirementBalance > 0 ? (totalProfitAtRetirement / retirementBalance) : 0;

        const prePassRequiredCapital = calculatePrePassRequiredCapital({
            monthsToRetirement: startMonthIndex,
            monthsInRetirement,
            lifeEvents,
            monthlyNetIncomeDesired,
            yearlyIncomeOverrides: incomeOverrideByYear,
            additionalIncomeByYear: prePassAdditionalIncomeByYear,
            bucketSafeRate,
            taxRateDecimal: effectiveSafeTaxRateDecimal,
            safeTaxMode,
            inflationRate,
            profitRatioAtRetirement,
            safeVariableRates,
            variableRatesEnabled,
            startYear,
            startMonth,
            basisIndexRate
        });

        safeBucketAutoRequired = prePassRequiredCapital;
        const parsedCustomSafe = (bucketSafeAmount !== null && bucketSafeAmount !== undefined && bucketSafeAmount !== '')
            ? parseFloat(bucketSafeAmount)
            : NaN;
        hasCustomSafeAmount = !isNaN(parsedCustomSafe);
        const desiredSafeBalance = hasCustomSafeAmount
            ? Math.max(0, parsedCustomSafe)
            : prePassRequiredCapital;
        if (balanceAtRetirement >= desiredSafeBalance) {
            safeBalance = desiredSafeBalance;
            surplusBalance = balanceAtRetirement - desiredSafeBalance;
            // Split principal proportionally between buckets
            const safeRatio = balanceAtRetirement > 0 ? (safeBalance / balanceAtRetirement) : 0;
            safePrincipal = currentPrincipal * safeRatio;
            surplusPrincipal = currentPrincipal * (1 - safeRatio);
        } else {
            safeBalance = balanceAtRetirement;
            surplusBalance = 0;
            safePrincipal = currentPrincipal;
            surplusPrincipal = 0;
        }
        initialSafeTarget = hasCustomSafeAmount ? safeBalance : 0;
    }
    const initialSafeBalance = enableBuckets ? safeBalance : 0;
    let safeNominalPrincipal = safePrincipal;

    // Pre-calculate event month ranges — dates never change during the loops
    const eventMonthRanges = lifeEvents.map(event => ({
        startMonth: getMonthFromDate(event.startDate),
        endMonth: event.endDate ? getMonthFromDate(event.endDate) : null
    }));

    // When bucketSafeWeakOrder === 'weakest', pre-select the weakest qualifying months
    // up to the Safe Bucket's capacity so the Safe Bucket targets the worst downturns first.
    let weakestMonthSet = null;
    if (enableBuckets && hasCustomSafeAmount && bucketSafeDrawMode !== 'first' && bucketSafeWeakOrder === 'weakest' && safeBalance > 0) {
        const initProfitRatio = balanceAtRetirement > 0
            ? Math.max(0, Math.min(1, (balanceAtRetirement - principalAtRetirement) / balanceAtRetirement))
            : 0;
        const initPrincipalRatio = 1 - initProfitRatio;
        let cumSafeFactor = 1;
        let preSurplusIndex = 1;
        let preSurplusPeak = 1;
        const candidates = [];

        for (let m = 1; m <= monthsInRetirement; m++) {
            const simMonth = startMonthIndex + m;
            const yr = getCalendarYearForMonth(simMonth, startYear, startMonth);
            const parsedSafe = variableRatesEnabled && safeVariableRates[yr] !== undefined ? parseFloat(safeVariableRates[yr]) : NaN;
            const sAnnual = !isNaN(parsedSafe) ? parsedSafe : bucketSafeRate;
            const parsedSurplus = variableRatesEnabled && surplusVariableRates[yr] !== undefined ? parseFloat(surplusVariableRates[yr]) : NaN;
            const spAnnual = !isNaN(parsedSurplus) ? parsedSurplus : bucketSurplusRate;

            const sMonthly = Math.pow(1 + Math.max(-99.99, sAnnual) / 100, 1 / 12) - 1;
            const spMonthly = Math.pow(1 + Math.max(-99.99, spAnnual) / 100, 1 / 12) - 1;
            cumSafeFactor *= (1 + sMonthly);
            preSurplusIndex *= (1 + spMonthly);
            if (preSurplusIndex > preSurplusPeak) preSurplusPeak = preSurplusIndex;
            const preDrawdown = preSurplusPeak > 0 ? (preSurplusPeak - preSurplusIndex) / preSurplusPeak : 0;

            const qualifies = bucketSafeDrawMode === 'negative'
                ? spAnnual < 0
                : bucketSafeDrawMode === 'drawdown'
                    ? preDrawdown > 0.005
                    : spAnnual < sAnnual;
            if (!qualifies) continue;

            const targetInc = getTargetIncomeForYear(yr);
            const addInc = hasAdditionalIncome
                ? ((additionalIncomeByYear[yr] || 0) + (pensionByMonth ? (pensionByMonth[m] || 0) : 0))
                : 0;
            const estNet = Math.max(0, targetInc - addInc);
            const pRatio = initPrincipalRatio / cumSafeFactor;
            const effTax = Math.max(0, 1 - pRatio) * effectiveSafeTaxRateDecimal;
            const estGross = effTax < 1 ? estNet / (1 - effTax) : estNet;

            const severity = bucketSafeDrawMode === 'drawdown' ? -preDrawdown : spAnnual;
            candidates.push({ month: m, rate: severity, pvCost: estGross / cumSafeFactor });
        }

        candidates.sort((a, b) => (a.rate !== b.rate ? a.rate - b.rate : a.month - b.month));
        weakestMonthSet = new Set();
        let allocatedPV = 0;
        for (const c of candidates) {
            if (allocatedPV >= safeBalance) break;
            weakestMonthSet.add(c.month);
            allocatedPV += c.pvCost;
        }
    }

    let yearlySafeWithdrawal = 0;
    let yearlySurplusWithdrawal = 0;
    let yearlyGrossWithdrawal = 0;
    let yearlyInterestEarned = 0;
    let yearlyNetWithdrawal = 0;
    let yearlyTaxPaid = 0;
    let recordedDepletion = false;
    let surplusMarketIndex = 1;
    let surplusMarketPeak = 1;
    let portfolioMarketIndex = 1;
    let portfolioMarketPeak = 1;
    let maxMarketDrawdownPct = 0;
    let forcedLossSales = 0;
    let totalTaxPaid = 0;
    let totalRefillTaxPaid = 0;

    for (let i = 1; i <= monthsInRetirement; i++) {
        currentMonth++;
        // Nominal model, real tax: the cost basis rises with the CPI each month. A Safe Bucket taxed
        // nominally (unindexed shekel deposits) keeps its nominal basis, so only its real basis is indexed.
        if (basisMonthlyIndex) {
            const f = 1 + basisMonthlyIndex;
            currentPrincipal *= f;
            safePrincipal *= f;
            surplusPrincipal *= f;
            if (safeTaxMode !== 'nominal') safeNominalPrincipal *= f;
        }
        const calYear = getCalendarYearForMonth(currentMonth, startYear, startMonth);
        const targetMonthlyIncome = getTargetIncomeForYear(calYear);
        if (Math.abs(targetMonthlyIncome - previousTargetMonthlyIncome) > 0.001 && previousTargetMonthlyIncome > 0) {
            const targetRatio = targetMonthlyIncome / previousTargetMonthlyIncome;
            dynamicBaseWithdrawal *= targetRatio;
            guardrailsBaseWithdrawal *= targetRatio;
            previousTargetMonthlyIncome = targetMonthlyIncome;
        }
        const monthlyRate = getMonthlyRateForMonth(currentMonth, startYear, variableRatesEnabled, variableRates, annualReturnRate, startMonth);

        // 1. Recurring Events (Stateless Calculation) — computed first so this month's spare income is known
        activeIncomeAdjustment = 0;
        activeExpenseAdjustment = 0;

        lifeEvents.forEach((event, idx) => {
            if (event.enabled === false) return;
            if (event.type === EVENT_TYPES.INCOME_CHANGE || event.type === EVENT_TYPES.EXPENSE_CHANGE) {
                const { startMonth, endMonth } = eventMonthRanges[idx];
                if (startMonth !== null && currentMonth >= startMonth && (endMonth === null || currentMonth <= endMonth)) {
                    const amount = getMonthlyAmount(event);
                    if (event.type === EVENT_TYPES.INCOME_CHANGE) {
                        activeIncomeAdjustment += amount;
                    } else if (event.type === EVENT_TYPES.EXPENSE_CHANGE) {
                        activeExpenseAdjustment += amount;
                    }
                }
            }
        });

        const monthAdditionalIncome = (additionalIncomeByYear[calYear] || 0) + (pensionByMonth ? (pensionByMonth[i] || 0) : 0);
        // Recurring income left over after regular spending (target ± recurring events)
        const spareRecurringIncome = Math.max(0,
            (hasAdditionalIncome ? monthAdditionalIncome : 0) + activeIncomeAdjustment
            - targetMonthlyIncome - activeExpenseAdjustment);

        // 2. One-Time Events for this month
        let monthOneTimeIncome = 0;
        let monthOneTimeExpense = 0;      // taxable: paid by a portfolio sale
        let monthUntaxedExpense = 0;      // marked not taxable: deducted as entered
        lifeEvents.forEach((event, idx) => {
            if (event.enabled === false) return;
            if (eventMonthRanges[idx].startMonth !== currentMonth) return;
            const evtAmt = parseFloat(event.amount) || 0;
            if (event.type === EVENT_TYPES.ONE_TIME_INCOME) monthOneTimeIncome += evtAmt;
            else if (event.type === EVENT_TYPES.ONE_TIME_EXPENSE) {
                if (event.taxable === false) monthUntaxedExpense += evtAmt;
                else monthOneTimeExpense += evtAmt;
            }
        });
        // An exceptional expense is paid first by same-month one-time income, then by recurring
        // income left over after regular spending; only the rest is a taxable portfolio sale.
        const expenseCoveredByEventIncome = Math.min(monthOneTimeExpense, monthOneTimeIncome);
        const expenseCoveredByIncome = Math.min(monthOneTimeExpense - expenseCoveredByEventIncome, spareRecurringIncome);
        const expenseToSell = monthOneTimeExpense - expenseCoveredByEventIncome - expenseCoveredByIncome;
        const oneTimeIncomeToInvest = monthOneTimeIncome - expenseCoveredByEventIncome;

        if (oneTimeIncomeToInvest > 0) {
            retirementBalance += oneTimeIncomeToInvest;
            // New funds are cost-basis — no profit on them, so no tax
            currentPrincipal += oneTimeIncomeToInvest;
            if (enableBuckets) {
                surplusBalance += oneTimeIncomeToInvest;
                surplusPrincipal += oneTimeIncomeToInvest;
            }
        }

        // Untaxed expense (user funds it from saved surplus / tax-free money): deducted exactly as
        // entered, Safe Bucket first, then Surplus; cost basis shrinks with the share removed.
        if (monthUntaxedExpense > 0) {
            const balanceBefore = Math.max(0, retirementBalance);
            let remaining = monthUntaxedExpense;
            if (enableBuckets) {
                if (safeBalance > 0 && remaining > 0) {
                    const taken = Math.min(remaining, safeBalance);
                    const fraction = taken / safeBalance;
                    safePrincipal = Math.max(0, safePrincipal * (1 - fraction));
                    safeNominalPrincipal = Math.max(0, safeNominalPrincipal * (1 - fraction));
                    safeBalance = Math.max(0, safeBalance - taken);
                    remaining -= taken;
                }
                if (surplusBalance > 0 && remaining > 0) {
                    const taken = Math.min(remaining, surplusBalance);
                    surplusPrincipal = Math.max(0, surplusPrincipal * (1 - taken / surplusBalance));
                    surplusBalance = Math.max(0, surplusBalance - taken);
                    remaining -= taken;
                }
                retirementBalance = safeBalance + surplusBalance;
            } else {
                const taken = Math.min(remaining, balanceBefore);
                remaining -= taken;
                retirementBalance = Math.max(0, balanceBefore - taken);
            }
            const removed = monthUntaxedExpense - remaining;
            if (balanceBefore > 0 && removed > 0) {
                currentPrincipal = Math.max(0, currentPrincipal * (1 - Math.min(1, removed / balanceBefore)));
            }
            if (remaining > FUNDING_SHORTFALL_TOLERANCE) {
                hasFundingShortfall = true;
                ranOutAtAge ??= retirementStartAge + i / 12;
            }
        }

        if (expenseToSell > 0) {
            // The expense is a NET cash need: selling to pay it realizes capital gains
            // tax on the profit portion (same model as regular withdrawals).
            const balanceBeforeExpense = Math.max(0, retirementBalance);
            let soldTotal = 0;
            let expenseTax = 0;
            let unfundedNet = 0;
            if (enableBuckets) {
                let remainingNet = expenseToSell;
                // Safe Bucket first (its own tax rate / nominal basis), then Surplus
                if (safeBalance > 0 && remainingNet > 0) {
                    const safeEff = Math.max(0, Math.min(1, (safeBalance - safeNominalPrincipal) / safeBalance)) * effectiveSafeTaxRateDecimal;
                    const grossNeeded = safeEff < 1 ? remainingNet / (1 - safeEff) : remainingNet;
                    const sold = Math.min(grossNeeded, safeBalance);
                    const soldFraction = sold / safeBalance;
                    safePrincipal = Math.max(0, safePrincipal * (1 - soldFraction));
                    safeNominalPrincipal = Math.max(0, safeNominalPrincipal * (1 - soldFraction));
                    safeBalance = Math.max(0, safeBalance - sold);
                    soldTotal += sold;
                    expenseTax += sold * safeEff;
                    remainingNet = Math.max(0, remainingNet - sold * (1 - safeEff));
                }
                if (surplusBalance > 0 && remainingNet > 0) {
                    const surplusEff = Math.max(0, Math.min(1, (surplusBalance - surplusPrincipal) / surplusBalance)) * taxRateDecimal;
                    const grossNeeded = surplusEff < 1 ? remainingNet / (1 - surplusEff) : remainingNet;
                    const sold = Math.min(grossNeeded, surplusBalance);
                    const soldFraction = sold / surplusBalance;
                    surplusPrincipal = Math.max(0, surplusPrincipal * (1 - soldFraction));
                    surplusBalance = Math.max(0, surplusBalance - sold);
                    soldTotal += sold;
                    expenseTax += sold * surplusEff;
                    remainingNet = Math.max(0, remainingNet - sold * (1 - surplusEff));
                }
                unfundedNet = remainingNet;
                retirementBalance = safeBalance + surplusBalance;
            } else if (balanceBeforeExpense > 0) {
                const eff = Math.max(0, Math.min(1, (balanceBeforeExpense - currentPrincipal) / balanceBeforeExpense)) * taxRateDecimal;
                const grossNeeded = eff < 1 ? expenseToSell / (1 - eff) : expenseToSell;
                soldTotal = Math.min(grossNeeded, balanceBeforeExpense);
                expenseTax = soldTotal * eff;
                unfundedNet = Math.max(0, expenseToSell - soldTotal * (1 - eff));
                retirementBalance = Math.max(0, balanceBeforeExpense - soldTotal);
            } else {
                unfundedNet = expenseToSell;
            }
            if (unfundedNet > FUNDING_SHORTFALL_TOLERANCE) {
                hasFundingShortfall = true;
                ranOutAtAge ??= retirementStartAge + i / 12;
            }
            // Reduce principal proportionally to the fraction of balance sold
            if (balanceBeforeExpense > 0 && soldTotal > 0) {
                currentPrincipal = Math.max(0, currentPrincipal * (1 - Math.min(1, soldTotal / balanceBeforeExpense)));
            }
            totalTaxPaid += expenseTax;
            yearlyTaxPaid += expenseTax;
        }

        // Interest calculation - NO ANNUAL TAX
        // Tax is paid only on profit portion of WITHDRAWALS (realistic Israeli capital gains)
        let interest = retirementBalance * monthlyRate;
        let effectiveInterest = interest;

        // Buckets Interest
        let pvSafeAnnualRate = bucketSafeRate; // used below for requiredCapitalPV discount
        let pvSurplusAnnualRate = bucketSurplusRate;
        let safeInterest = 0;   // exposed for INTEREST_ONLY bucket gross-up
        let surplusInterest = 0;
        let expectedMonthlyReturn = expectedPortfolioMonthly; // DYNAMIC strategy benchmark
        if (enableBuckets) {
            const monthYear = getCalendarYearForMonth(currentMonth, startYear, startMonth);

            // Use variable rates if enabled, otherwise use fixed rates.
            // Guard against non-numeric strings (same pattern as getMonthlyRateForMonth).
            const parsedSafeRate = variableRatesEnabled && safeVariableRates[monthYear] !== undefined
                ? parseFloat(safeVariableRates[monthYear])
                : NaN;
            const safeAnnualRate = !isNaN(parsedSafeRate) ? parsedSafeRate : bucketSafeRate;
            pvSafeAnnualRate = safeAnnualRate; // expose for PV calculation
            const parsedSurplusRate = variableRatesEnabled && surplusVariableRates[monthYear] !== undefined
                ? parseFloat(surplusVariableRates[monthYear])
                : NaN;
            const surplusAnnualRate = !isNaN(parsedSurplusRate) ? parsedSurplusRate : bucketSurplusRate;
            pvSurplusAnnualRate = surplusAnnualRate;

            const safeMonthlyRate = Math.pow(1 + Math.max(-99.99, safeAnnualRate) / 100, 1 / 12) - 1;
            const surplusMonthlyRate = Math.pow(1 + Math.max(-99.99, surplusAnnualRate) / 100, 1 / 12) - 1;
            surplusMarketIndex *= (1 + surplusMonthlyRate);
            if (surplusMarketIndex > surplusMarketPeak) surplusMarketPeak = surplusMarketIndex;

            const preInterestTotal = safeBalance + surplusBalance;
            safeInterest = safeBalance * safeMonthlyRate;
            surplusInterest = surplusBalance * surplusMonthlyRate;

            if (preInterestTotal > 0) {
                expectedMonthlyReturn = (safeBalance * expectedSafeMonthly + surplusBalance * expectedSurplusMonthly) / preInterestTotal;
                const blendedReturn = (safeInterest + surplusInterest) / preInterestTotal;
                portfolioMarketIndex *= (1 + blendedReturn);
                if (portfolioMarketIndex > portfolioMarketPeak) portfolioMarketPeak = portfolioMarketIndex;
                const ddPct = portfolioMarketPeak > 0
                    ? ((portfolioMarketPeak - portfolioMarketIndex) / portfolioMarketPeak) * 100
                    : 0;
                if (ddPct > maxMarketDrawdownPct) maxMarketDrawdownPct = ddPct;
            }

            // Growth compounds tax-free (no annual tax deduction)
            safeBalance += safeInterest;
            surplusBalance += surplusInterest;
            if (safeMonthlyInflation > 0 && safeNominalPrincipal > 0) {
                safeNominalPrincipal /= (1 + safeMonthlyInflation);
            }

            effectiveInterest = safeInterest + surplusInterest;
        }

        // Per-bucket effective tax rates — computed after interest is credited so balances are current.
        // Safe Bucket uses its own tax rate & basis (nominal basis erodes with inflation in 'nominal' mode).
        const safeEffTaxRate = (enableBuckets && safeBalance > 0)
            ? Math.max(0, Math.min(1, (safeBalance - safeNominalPrincipal) / safeBalance)) * effectiveSafeTaxRateDecimal
            : 0;
        const surplusEffTaxRate = (enableBuckets && surplusBalance > 0)
            ? Math.max(0, Math.min(1, (surplusBalance - surplusPrincipal) / surplusBalance)) * taxRateDecimal
            : 0;

        // Calculate withdrawal
        let netWithdrawal;
        let vpwMonthlyGross = 0;
        // Strategies defined as a share of the portfolio (VPW, PERCENTAGE, CAPE) set a GROSS
        // amount; the net the user receives is derived from it after tax on the profit portion.
        let fixedGrossTarget = null;
        const profitRatioOf = (balance) => {
            const principal = enableBuckets ? (safePrincipal + surplusPrincipal) : currentPrincipal;
            return balance > 0 ? Math.max(0, Math.min(1, (balance - principal) / balance)) : 0;
        };

        // For INTEREST_ONLY strategy, we need to calculate effective interest after tax
        // Since we now tax on withdrawal, "interest only" means taking only the growth portion
        const currentBalance = retirementBalance + effectiveInterest;

        switch (withdrawalStrategy) {
            case WITHDRAWAL_STRATEGIES.FOUR_PERCENT: {
                if (fourPercentMode === 'gross') {
                    // Academic 4% rule: portfolio depletes at exactly 4%/year gross.
                    // Pre-compute the profit ratio so we can derive net = gross × (1 - taxOnProfit).
                    // The standard tax gross-up below will then invert this back to fourPercentMonthly.
                    const _preBalance = retirementBalance + effectiveInterest;
                    const _principal = enableBuckets ? (safePrincipal + surplusPrincipal) : currentPrincipal;
                    const _profitRatio = _preBalance > 0
                        ? Math.max(0, Math.min(1, (_preBalance - _principal) / _preBalance))
                        : 0;
                    netWithdrawal = fourPercentMonthly * (1 - _profitRatio * taxRateDecimal);
                } else {
                    // 'net' mode (default): user receives 4%/year net after tax
                    netWithdrawal = fourPercentMonthly;
                }
                break;
            }
            case WITHDRAWAL_STRATEGIES.PERCENTAGE: {
                // X% of the portfolio per year, GROSS (before tax), like the academic definition
                fixedGrossTarget = Math.max(0, currentBalance) * ((parseFloat(withdrawalPercentage) || 0) / 100) / 12;
                netWithdrawal = fixedGrossTarget * (1 - profitRatioOf(currentBalance) * taxRateDecimal);
                break;
            }
            case WITHDRAWAL_STRATEGIES.DYNAMIC: {
                // Annual review at the START of each new retirement year (months 13, 25, ...),
                // based on the 12 months that just ended; the new amount applies to the whole new year.
                if (i > 1 && (i - 1) % 12 === 0) {
                    const yearlyReturnRate = dynamicAnnualGrowth - 1;
                    const expectedReturn = dynamicExpectedGrowth - 1;

                    // Fix 2: Symmetric ±2% band — same threshold to trigger increase or decrease.
                    // Previously: any outperformance triggered increase, but >5% underperformance
                    // was required to trigger decrease (asymmetric and forgiving of bad markets).
                    const threshold = 0.02;

                    // Fix 3: Portfolio-scaled ceiling — max withdrawal grows with the portfolio
                    // so strong multi-year returns actually result in higher sustainable withdrawals.
                    // Floor stays as a living-expense guarantee (70% of initial desired).
                    const portfolioScaledMax = (currentBalance * 0.05) / 12;
                    const maxWithdrawal = Math.max(targetMonthlyIncome * 1.5, portfolioScaledMax);
                    const minWithdrawal = targetMonthlyIncome * 0.7;

                    if (yearlyReturnRate > expectedReturn + threshold) {
                        dynamicBaseWithdrawal = Math.min(dynamicBaseWithdrawal * 1.1, maxWithdrawal);
                    } else if (yearlyReturnRate < expectedReturn - threshold) {
                        dynamicBaseWithdrawal = Math.max(dynamicBaseWithdrawal * 0.9, minWithdrawal);
                    }
                    dynamicAnnualGrowth = 1; // reset for next year
                    dynamicExpectedGrowth = 1;
                }
                // Accumulate this month's realized vs expected return for the next review.
                // Bucket mode: the blended return of both buckets may differ from the portfolio-level rate.
                const dynamicActualReturn = enableBuckets && retirementBalance > 0
                    ? effectiveInterest / retirementBalance
                    : monthlyRate;
                dynamicAnnualGrowth *= (1 + dynamicActualReturn);
                dynamicExpectedGrowth *= (1 + expectedMonthlyReturn);
                netWithdrawal = dynamicBaseWithdrawal;
                break;
            }
            case WITHDRAWAL_STRATEGIES.GUARDRAILS: {
                const dynGuardrailsFloor = targetMonthlyIncome * 0.8;
                const dynGuardrailsCeiling = targetMonthlyIncome * 1.5;
                // Annual review at the start of each new retirement year (months 13, 25, ...)
                if (i > 1 && (i - 1) % 12 === 0 && guardrailsInitialRate > 0) {
                    const currentRate = (guardrailsBaseWithdrawal * 12) / Math.max(1, currentBalance);
                    if (currentRate < guardrailsInitialRate * 0.8) {
                        // Portfolio grew — spending rate is too low → increase withdrawal 10%
                        guardrailsBaseWithdrawal = Math.min(guardrailsBaseWithdrawal * 1.1, dynGuardrailsCeiling);
                    } else if (currentRate > guardrailsInitialRate * 1.2) {
                        // Portfolio shrank — spending rate too high → decrease withdrawal 10%
                        guardrailsBaseWithdrawal = Math.max(guardrailsBaseWithdrawal * 0.9, dynGuardrailsFloor);
                    }
                }
                netWithdrawal = guardrailsBaseWithdrawal;
                break;
            }
            case WITHDRAWAL_STRATEGIES.VPW: {
                // VPW (Bogleheads): each month withdraw the level payment that would spread the CURRENT
                // balance over the months remaining at the EXPECTED return (configured rate; buckets: the
                // balance-weighted blend of both buckets). Recomputed monthly, so actual returns above/below
                // expectation raise/lower later withdrawals. Annuity-due (this month's draw comes first),
                // so the final month withdraws the whole balance and the plan ends at exactly 0.
                const monthsRemaining = monthsInRetirement - i + 1;
                const vpwBalance = Math.max(0, currentBalance);
                const r = expectedMonthlyReturn;
                if (monthsRemaining <= 1) {
                    vpwMonthlyGross = vpwBalance;
                } else if (Math.abs(r) < 1e-12) {
                    vpwMonthlyGross = vpwBalance / monthsRemaining;
                } else {
                    const v = 1 / (1 + r);
                    vpwMonthlyGross = vpwBalance * (1 - v) / (1 - Math.pow(v, monthsRemaining));
                }
                fixedGrossTarget = vpwMonthlyGross;
                netWithdrawal = vpwMonthlyGross * (1 - profitRatioOf(currentBalance) * taxRateDecimal);
                break;
            }
            case WITHDRAWAL_STRATEGIES.CAPE: {
                const ratio = parseFloat(capeRatio) || 33.5;
                const annualRate = capeToWithdrawalRate(ratio);
                // CAPE-based rate is a GROSS share of the portfolio
                fixedGrossTarget = (Math.max(0, currentBalance) * annualRate) / 12;
                netWithdrawal = fixedGrossTarget * (1 - profitRatioOf(currentBalance) * taxRateDecimal);
                break;
            }
            case WITHDRAWAL_STRATEGIES.INTEREST_ONLY: {
                // Withdraw exactly the interest earned so the portfolio stays flat.
                // grossWithdrawal = effectiveInterest; the user receives interest minus tax on profit.
                // To make the gross-up below produce grossWithdrawal = effectiveInterest, we must
                // set netWithdrawal = effectiveInterest * (1 - profitRatio * taxRate).
                // Using flat taxRateDecimal here was wrong: it ignores the profit ratio and
                // causes the gross-up to apply tax a second time at a different rate.
                const _preBalance = retirementBalance + effectiveInterest;
                const _principal = enableBuckets ? (safePrincipal + surplusPrincipal) : currentPrincipal;
                const _profitRatio = _preBalance > 0
                    ? Math.max(0, Math.min(1, (_preBalance - _principal) / _preBalance))
                    : 0;
                const withdrawableInterest = Math.max(0, effectiveInterest);
                netWithdrawal = withdrawableInterest * (1 - _profitRatio * taxRateDecimal);
                break;
            }
            case WITHDRAWAL_STRATEGIES.FIXED:
            default:
                netWithdrawal = targetMonthlyIncome;
                break;
        }

        // Target-based strategies (fixed / dynamic / guardrails) fund a SPENDING target: recurring income
        // and outside income reduce what the portfolio must supply, recurring expenses add to it.
        // Portfolio-defined strategies (4%, % of portfolio, interest only, VPW, CAPE) set how much is taken
        // FROM THE PORTFOLIO; outside income and recurring events come on top and do not change that draw.
        if (!isPortfolioDefinedStrategy) {
            netWithdrawal += activeExpenseAdjustment;
            netWithdrawal -= activeIncomeAdjustment;

            if (hasAdditionalIncome) {
                netWithdrawal -= monthAdditionalIncome;
            }
            // Income already spent on this month's exceptional expense is not available for regular spending
            netWithdrawal += expenseCoveredByIncome;
        }

        if (netWithdrawal < 0) {
            const surplusIncome = Math.abs(netWithdrawal);
            retirementBalance += surplusIncome;
            // Income goes to principal since it's new money
            currentPrincipal += surplusIncome;
            if (enableBuckets) {
                surplusBalance += surplusIncome;
                surplusPrincipal += surplusIncome;
            }
            netWithdrawal = 0;
        }

        // REALISTIC TAX CALCULATION: Tax only on profit portion of withdrawal.
        // When buckets are enabled, use per-bucket profit ratios and draw from safe first,
        // then surplus — matching the withdrawal allocation order below.
        // Using a combined blended ratio would over-tax safe-bucket withdrawals once the
        // buckets diverge (safe grows slowly → higher principal ratio than surplus).
        const preWithdrawalBalance = retirementBalance + effectiveInterest;

        // Decide bucket withdrawal priority for this month:
        //   'first'    -> always draw Safe first, then Surplus
        //   'weak'     -> draw Safe when surplus return < safe return OR when Safe covers remaining retirement
        //   'negative' -> draw Safe when surplus return < 0% OR when Safe covers remaining retirement
        //   'drawdown' -> draw Safe while surplus market index is below its High-Water Mark (> 0.5% drawdown)
        // Full/auto Safe Bucket (!hasCustomSafeAmount) always draws Safe first.
        let drawSafeFirst = true;
        if (enableBuckets && hasCustomSafeAmount && bucketSafeDrawMode !== 'first') {
            const monthsRemaining = monthsInRetirement - i + 1;
            const surplusDrawdown = surplusMarketPeak > 0
                ? (surplusMarketPeak - surplusMarketIndex) / surplusMarketPeak
                : 0;
            const isWeakPeriod = weakestMonthSet
                ? weakestMonthSet.has(i)
                : (bucketSafeDrawMode === 'negative'
                    ? pvSurplusAnnualRate < 0
                    : bucketSafeDrawMode === 'drawdown'
                        ? surplusDrawdown > 0.005
                        : pvSurplusAnnualRate < pvSafeAnnualRate);
            const safeMonthlyEst = Math.pow(1 + Math.max(-99.99, pvSafeAnnualRate) / 100, 1 / 12) - 1;
            const estMonthlyGross = safeEffTaxRate < 1 ? netWithdrawal / (1 - safeEffTaxRate) : netWithdrawal;
            const pvFactor = Math.abs(safeMonthlyEst) < 1e-9
                ? monthsRemaining
                : (1 - Math.pow(1 + safeMonthlyEst, -monthsRemaining)) / safeMonthlyEst;
            const safeCoversRemaining = estMonthlyGross > 0 && safeBalance >= estMonthlyGross * pvFactor * 0.99;
            drawSafeFirst = isWeakPeriod || safeCoversRemaining;
        }

        let grossWithdrawal;
        // Adjustments only change the draw of target-based strategies (see above)
        const hasAdjustments = !isPortfolioDefinedStrategy
            && (activeExpenseAdjustment !== 0 || activeIncomeAdjustment !== 0 || monthAdditionalIncome > 0);

        if (withdrawalStrategy === WITHDRAWAL_STRATEGIES.INTEREST_ONLY && enableBuckets && !hasAdjustments) {
            // Interest-only in bucket mode with no external adjustments: draw exactly positive interest earned
            // and derive exact net from the drawn bucket(s) using per-bucket effective tax rates.
            grossWithdrawal = Math.max(0, effectiveInterest);
            if (drawSafeFirst) {
                const fromSafe = Math.min(safeBalance, grossWithdrawal);
                const fromSurplus = Math.max(0, grossWithdrawal - fromSafe);
                netWithdrawal = fromSafe * (1 - safeEffTaxRate) + fromSurplus * (1 - surplusEffTaxRate);
            } else {
                const fromSurplus = Math.min(surplusBalance, grossWithdrawal);
                const fromSafe = Math.max(0, grossWithdrawal - fromSurplus);
                netWithdrawal = fromSurplus * (1 - surplusEffTaxRate) + fromSafe * (1 - safeEffTaxRate);
            }
        } else if (fixedGrossTarget !== null && !hasAdjustments) {
            // VPW / PERCENTAGE / CAPE withdraw a GROSS share of the portfolio and derive the exact net
            // from the drawn balance/bucket(s), avoiding gross-up overshoot (e.g. VPW final month).
            grossWithdrawal = fixedGrossTarget;
            if (enableBuckets) {
                if (drawSafeFirst) {
                    const fromSafe = Math.min(safeBalance, grossWithdrawal);
                    const fromSurplus = Math.max(0, grossWithdrawal - fromSafe);
                    netWithdrawal = fromSafe * (1 - safeEffTaxRate) + fromSurplus * (1 - surplusEffTaxRate);
                } else {
                    const fromSurplus = Math.min(surplusBalance, grossWithdrawal);
                    const fromSafe = Math.max(0, grossWithdrawal - fromSurplus);
                    netWithdrawal = fromSurplus * (1 - surplusEffTaxRate) + fromSafe * (1 - safeEffTaxRate);
                }
            }
        } else if (withdrawalStrategy === WITHDRAWAL_STRATEGIES.FOUR_PERCENT && fourPercentMode === 'gross' && enableBuckets && !hasAdjustments) {
            // Gross 4% rule in bucket mode: withdraw exactly fourPercentMonthly gross and derive exact net from the drawn bucket(s).
            grossWithdrawal = fourPercentMonthly;
            if (drawSafeFirst) {
                const fromSafe = Math.min(safeBalance, grossWithdrawal);
                const fromSurplus = Math.max(0, grossWithdrawal - fromSafe);
                netWithdrawal = fromSafe * (1 - safeEffTaxRate) + fromSurplus * (1 - surplusEffTaxRate);
            } else {
                const fromSurplus = Math.min(surplusBalance, grossWithdrawal);
                const fromSafe = Math.max(0, grossWithdrawal - fromSurplus);
                netWithdrawal = fromSurplus * (1 - surplusEffTaxRate) + fromSafe * (1 - safeEffTaxRate);
            }
        } else if (enableBuckets) {
            if (drawSafeFirst) {
                // Gross-up drawing from safe first, then surplus
                const maxNetFromSafe = safeBalance * (1 - safeEffTaxRate);
                if (netWithdrawal <= maxNetFromSafe) {
                    grossWithdrawal = safeEffTaxRate < 1 ? netWithdrawal / (1 - safeEffTaxRate) : netWithdrawal;
                } else {
                    const remainingNet = netWithdrawal - maxNetFromSafe;
                    const grossFromSurplus = surplusEffTaxRate < 1 ? remainingNet / (1 - surplusEffTaxRate) : remainingNet;
                    grossWithdrawal = safeBalance + grossFromSurplus;
                }
            } else {
                // Gross-up drawing from surplus first (good year), overflow to safe
                const maxNetFromSurplus = surplusBalance * (1 - surplusEffTaxRate);
                if (netWithdrawal <= maxNetFromSurplus) {
                    grossWithdrawal = surplusEffTaxRate < 1 ? netWithdrawal / (1 - surplusEffTaxRate) : netWithdrawal;
                } else {
                    const remainingNet = netWithdrawal - maxNetFromSurplus;
                    const grossFromSafe = safeEffTaxRate < 1 ? remainingNet / (1 - safeEffTaxRate) : remainingNet;
                    grossWithdrawal = surplusBalance + grossFromSafe;
                }
            }
        } else {
            // Non-bucket: combined portfolio profit ratio
            const profitRatio = preWithdrawalBalance > 0
                ? Math.max(0, Math.min(1, (preWithdrawalBalance - currentPrincipal) / preWithdrawalBalance))
                : 0;
            const effectiveTaxRate = profitRatio * taxRateDecimal;
            grossWithdrawal = effectiveTaxRate < 1 ? netWithdrawal / (1 - effectiveTaxRate) : netWithdrawal;
        }

        if (i === 1) {
            initialGrossWithdrawal = grossWithdrawal;
            initialNetWithdrawal = netWithdrawal;
        }


        // Check availability
        if (preWithdrawalBalance < grossWithdrawal) {
            if (grossWithdrawal - preWithdrawalBalance > FUNDING_SHORTFALL_TOLERANCE) {
                hasFundingShortfall = true;
                ranOutAtAge ??= retirementStartAge + (i / 12);
            }
            const availableFraction = grossWithdrawal > 0
                ? Math.max(0, preWithdrawalBalance) / grossWithdrawal
                : 0;
            netWithdrawal = netWithdrawal * availableFraction;
            grossWithdrawal = Math.max(0, preWithdrawalBalance);
        }

        retirementBalance = preWithdrawalBalance - grossWithdrawal;

        // Update principal proportionally after withdrawal
        const principalForTax = enableBuckets ? (safePrincipal + surplusPrincipal) : currentPrincipal;
        const principalWithdrawn = preWithdrawalBalance > 0
            ? grossWithdrawal * (principalForTax / preWithdrawalBalance)
            : 0;
        currentPrincipal = Math.max(0, currentPrincipal - principalWithdrawn);

        // Buckets Withdrawal with principal tracking
        let usedSafePrimarily = false;
        if (enableBuckets) {
            let remainingWithdrawal = grossWithdrawal;
            const safeBeforeDraw = safeBalance;
            const surplusBeforeDraw = surplusBalance;

            if (drawSafeFirst) {
                usedSafePrimarily = safeBeforeDraw > 0;
                if (safeBalance >= remainingWithdrawal) {
                    const safePrincipalRatio = safeBalance > 0 ? (safePrincipal / safeBalance) : 0;
                    const safeNomRatio = safeBalance > 0 ? (safeNominalPrincipal / safeBalance) : 0;
                    safePrincipal = Math.max(0, safePrincipal - remainingWithdrawal * safePrincipalRatio);
                    safeNominalPrincipal = Math.max(0, safeNominalPrincipal - remainingWithdrawal * safeNomRatio);
                    safeBalance -= remainingWithdrawal;
                    remainingWithdrawal = 0;
                } else {
                    safePrincipal = 0;
                    safeNominalPrincipal = 0;
                    remainingWithdrawal -= safeBalance;
                    safeBalance = 0;

                    if (surplusBalance >= remainingWithdrawal) {
                        const surplusPrincipalRatio = surplusBalance > 0 ? (surplusPrincipal / surplusBalance) : 0;
                        surplusPrincipal = Math.max(0, surplusPrincipal - remainingWithdrawal * surplusPrincipalRatio);
                        surplusBalance = Math.max(0, surplusBalance - remainingWithdrawal);
                        remainingWithdrawal = 0;
                    } else {
                        surplusPrincipal = 0;
                        surplusBalance = 0;
                    }
                }
            } else {
                usedSafePrimarily = surplusBeforeDraw <= 0 && safeBeforeDraw > 0;
                if (surplusBalance >= remainingWithdrawal) {
                    const surplusPrincipalRatio = surplusBalance > 0 ? (surplusPrincipal / surplusBalance) : 0;
                    surplusPrincipal = Math.max(0, surplusPrincipal - remainingWithdrawal * surplusPrincipalRatio);
                    surplusBalance = Math.max(0, surplusBalance - remainingWithdrawal);
                    remainingWithdrawal = 0;
                } else {
                    surplusPrincipal = 0;
                    remainingWithdrawal -= surplusBalance;
                    surplusBalance = 0;

                    if (safeBalance >= remainingWithdrawal) {
                        const safePrincipalRatio = safeBalance > 0 ? (safePrincipal / safeBalance) : 0;
                        const safeNomRatio = safeBalance > 0 ? (safeNominalPrincipal / safeBalance) : 0;
                        safePrincipal = Math.max(0, safePrincipal - remainingWithdrawal * safePrincipalRatio);
                        safeNominalPrincipal = Math.max(0, safeNominalPrincipal - remainingWithdrawal * safeNomRatio);
                        safeBalance = Math.max(0, safeBalance - remainingWithdrawal);
                        remainingWithdrawal = 0;
                    } else {
                        safePrincipal = 0;
                        safeNominalPrincipal = 0;
                        safeBalance = 0;
                    }
                }
            }
            retirementBalance = safeBalance + surplusBalance;
            const monthSafeDraw = Math.max(0, safeBeforeDraw - safeBalance);
            const monthSurplusDraw = Math.max(0, surplusBeforeDraw - surplusBalance);
            yearlySafeWithdrawal += monthSafeDraw;
            yearlySurplusWithdrawal += monthSurplusDraw;
            const curSurplusDD = surplusMarketPeak > 0
                ? (surplusMarketPeak - surplusMarketIndex) / surplusMarketPeak
                : 0;
            if (monthSurplusDraw > 0 && curSurplusDD > 0.005) {
                forcedLossSales += monthSurplusDraw;
            }
        }

        accumulatedWithdrawals += grossWithdrawal;
        totalNetWithdrawal += netWithdrawal;
        // The withdrawal strategy can pay less than the desired spending even
        // when every scheduled portfolio withdrawal was funded.
        const monthlyIncomeGap = targetMonthlyIncome + activeExpenseAdjustment
            - activeIncomeAdjustment - monthAdditionalIncome - (netWithdrawal - expenseCoveredByIncome);
        if (monthlyIncomeGap > FUNDING_SHORTFALL_TOLERANCE) {
            incomeShortfallMonths++;
            incomeShortfallTotal += monthlyIncomeGap;
        }
        const monthTaxPaid = Math.max(0, grossWithdrawal - netWithdrawal);
        totalTaxPaid += monthTaxPaid;
        yearlyGrossWithdrawal += grossWithdrawal;
        yearlyInterestEarned += effectiveInterest;
        yearlyNetWithdrawal += netWithdrawal;
        yearlyTaxPaid += monthTaxPaid;


        // Required Capital PV Calculation
        let monthlyNeed = targetMonthlyIncome + activeExpenseAdjustment - activeIncomeAdjustment;
        if (hasAdditionalIncome) {
            monthlyNeed -= monthAdditionalIncome;
        }

        // Advance the cumulative discount factor by the actual rate for this month.
        // Non-bucket: uses the variable-rate-aware monthlyRate so step-mode rates are reflected.
        // Bucket: uses the actual bucket rate funding this month (safe while safeBalance > 0,
        // surplus once safe depletes), with theoretical deferred-CGT gross withdrawals + one-time expenses
        // (discounted pre-interest to match simulation timing). Post-retirement ONE_TIME_INCOME is credited
        // (it lands in the Surplus bucket and keeps funding later withdrawals); the running-max PV means
        // it only offsets needs that come after it arrives.
        if (enableBuckets) {
            const preInterestBucketFactor = bucketPVCumulativeFactor;
            const fundingAnnualRate = usedSafePrimarily ? pvSafeAnnualRate : pvSurplusAnnualRate;
            const fundingMonthlyRate = Math.pow(1 + Math.max(-99.99, fundingAnnualRate) / 100, 1 / 12) - 1;
            bucketPVCumulativeFactor *= (1 + fundingMonthlyRate);
            // Compute theoretical gross need from desired income (rather than the live gross withdrawal)
            // so post-depletion months still include CGT and non-fixed strategies reflect desired income.
            const initialPrincipalRatio = balanceAtRetirement > 0
                ? Math.max(0, Math.min(1, principalAtRetirement / balanceAtRetirement))
                : 1;
            const nominalBasisFactor = usedSafePrimarily && safeTaxMode === 'nominal' && safeMonthlyInflation > 0
                ? Math.pow(1 + safeMonthlyInflation, i)
                : 1;
            const profitFractionAtMonth = bucketPVCumulativeFactor > 0
                ? Math.max(0, 1 - initialPrincipalRatio / (bucketPVCumulativeFactor * nominalBasisFactor))
                : 0;
            const appliedBucketTaxDecimal = usedSafePrimarily ? effectiveSafeTaxRateDecimal : taxRateDecimal;
            const effBucketWithdrawalTaxRate = profitFractionAtMonth * appliedBucketTaxDecimal;
            const bucketNetRecurring = targetMonthlyIncome + activeExpenseAdjustment - activeIncomeAdjustment - (hasAdditionalIncome ? monthAdditionalIncome : 0)
                + expenseCoveredByIncome;
            const bucketGrossRecurring = (bucketNetRecurring > 0 && effBucketWithdrawalTaxRate < 1)
                ? bucketNetRecurring / (1 - effBucketWithdrawalTaxRate)
                : bucketNetRecurring;
            const discountedRecurring = bucketPVCumulativeFactor !== 1
                ? bucketGrossRecurring / bucketPVCumulativeFactor
                : bucketGrossRecurring;
            // One-time expenses are sold before this month's interest and pay tax on the profit portion
            const preInterestProfitFraction = preInterestBucketFactor > 0
                ? Math.max(0, 1 - initialPrincipalRatio / (preInterestBucketFactor * nominalBasisFactor))
                : 0;
            const oneTimeEffTax = preInterestProfitFraction * appliedBucketTaxDecimal;
            const grossOneTimeExpense = oneTimeEffTax < 1 ? expenseToSell / (1 - oneTimeEffTax) : expenseToSell;
            const bucketOneTimeNet = grossOneTimeExpense + monthUntaxedExpense - oneTimeIncomeToInvest;
            const discountedOneTime = preInterestBucketFactor !== 1
                ? bucketOneTimeNet / preInterestBucketFactor
                : bucketOneTimeNet;
            bucketRequiredCapitalCumulativePV += discountedRecurring + discountedOneTime;
            if (bucketRequiredCapitalCumulativePV > bucketRequiredCapitalPV) {
                bucketRequiredCapitalPV = bucketRequiredCapitalCumulativePV;
            }
        } else {
            // Deferred CGT model matching actual withdrawal taxation:
            // Portfolio compounds pre-tax; recurring withdrawals pay tax on their embedded profit fraction,
            // while ONE_TIME_EXPENSE is sold before interest and grossed up for tax (matching the simulation loop).
            const preInterestFactor = requiredCapitalCumulativeFactor;
            requiredCapitalCumulativeFactor *= (1 + monthlyRate);
            const initialPrincipalRatio = balanceAtRetirement > 0
                ? Math.max(0, Math.min(1, totalPrincipal / balanceAtRetirement))
                : 1;
            const profitFractionAtMonth = requiredCapitalCumulativeFactor > 0
                ? Math.max(0, 1 - initialPrincipalRatio / requiredCapitalCumulativeFactor)
                : 0;
            const effWithdrawalTaxRate = profitFractionAtMonth * taxRateDecimal;
            const netRecurringNeed = monthlyNeed - oneTimeIncomeToInvest + expenseCoveredByIncome;
            const grossRecurringNeed = (netRecurringNeed > 0 && effWithdrawalTaxRate < 1)
                ? netRecurringNeed / (1 - effWithdrawalTaxRate)
                : netRecurringNeed;

            const discountedRecurring = requiredCapitalCumulativeFactor !== 1
                ? grossRecurringNeed / requiredCapitalCumulativeFactor
                : grossRecurringNeed;
            // One-time expenses are sold before this month's interest and pay tax on the profit portion
            const preInterestProfitFraction = preInterestFactor > 0
                ? Math.max(0, 1 - initialPrincipalRatio / preInterestFactor)
                : 0;
            const oneTimeEffTax = preInterestProfitFraction * taxRateDecimal;
            const grossOneTimeExpense = (oneTimeEffTax < 1 ? expenseToSell / (1 - oneTimeEffTax) : expenseToSell)
                + monthUntaxedExpense;
            const discountedOneTime = preInterestFactor !== 1
                ? grossOneTimeExpense / preInterestFactor
                : grossOneTimeExpense;
            requiredCapitalCumulativePV += discountedRecurring + discountedOneTime;
            if (requiredCapitalCumulativePV > requiredCapitalPV) {
                requiredCapitalPV = requiredCapitalCumulativePV;
            }
        }

        // Annual Safe Bucket Refill (end of each retirement year, before final month):
        // Replenishes Safe Bucket back toward initialSafeTarget (capped at remaining needed PV)
        // ONLY when Surplus is at/near High-Water Mark and outperforming Safe (never sell low!).
        let yearSafeRefill = 0;
        let yearSafeRefillTax = 0;
        if (
            enableBuckets &&
            bucketSafeRefill &&
            hasCustomSafeAmount &&
            initialSafeTarget > 0 &&
            i % 12 === 0 &&
            i < monthsInRetirement &&
            surplusBalance > 0
        ) {
            const monthsRemainingAfter = monthsInRetirement - i;
            const safeMonthlyEst = Math.pow(1 + Math.max(-99.99, pvSafeAnnualRate) / 100, 1 / 12) - 1;
            const pvFactorAfter = Math.abs(safeMonthlyEst) < 1e-9
                ? monthsRemainingAfter
                : (1 - Math.pow(1 + safeMonthlyEst, -monthsRemainingAfter)) / safeMonthlyEst;
            // Base refill need on positive net withdrawal; if external/pension income covers 100% of need, remainingNeededPV is 0 (no needless taxable sell)
            const estMonthlyGrossForRefill = safeEffTaxRate < 1 ? netWithdrawal / (1 - safeEffTaxRate) : netWithdrawal;
            const remainingNeededPV = estMonthlyGrossForRefill > 0
                ? estMonthlyGrossForRefill * pvFactorAfter
                : 0;
            const effectiveTarget = Math.min(initialSafeTarget, remainingNeededPV);
            const currentDrawdown = surplusMarketPeak > 0
                ? (surplusMarketPeak - surplusMarketIndex) / surplusMarketPeak
                : 0;

            if (safeBalance < effectiveTarget - 1 && currentDrawdown <= 0.005 && pvSurplusAnnualRate > pvSafeAnnualRate) {
                const needed = effectiveTarget - safeBalance;
                if (bucketSafeRefillTaxable !== false) {
                    // Taxable rebalance: realize capital gains tax on profit portion sold from Surplus;
                    // the net cash entering Safe becomes fresh post-tax principal (zero double taxation).
                    const spProfitRatio = surplusBalance > 0
                        ? Math.max(0, Math.min(1, (surplusBalance - surplusPrincipal) / surplusBalance))
                        : 0;
                    const spEffTax = spProfitRatio * taxRateDecimal;
                    const grossNeeded = spEffTax < 1 ? needed / (1 - spEffTax) : needed;
                    const actualGrossSell = Math.min(surplusBalance, grossNeeded);
                    const taxPaid = actualGrossSell * spEffTax;
                    const netTransfer = actualGrossSell - taxPaid;
                    const spSoldRatio = surplusBalance > 0 ? actualGrossSell / surplusBalance : 0;

                    surplusPrincipal = Math.max(0, surplusPrincipal * (1 - spSoldRatio));
                    surplusBalance = Math.max(0, surplusBalance - actualGrossSell);
                    safeBalance += netTransfer;
                    safePrincipal += netTransfer;
                    safeNominalPrincipal += netTransfer;
                    currentPrincipal = safePrincipal + surplusPrincipal;
                    retirementBalance = safeBalance + surplusBalance;
                    yearSafeRefill = netTransfer;
                    yearSafeRefillTax = taxPaid;
                    totalTaxPaid += taxPaid;
                    totalRefillTaxPaid += taxPaid;
                } else {
                    // Tax-free rebalance (e.g. track switch inside Provident Fund / Kupat Gemel):
                    // carry over cost basis proportionally between buckets.
                    const actualTransfer = Math.min(surplusBalance, needed);
                    const spPrincipalRatio = surplusBalance > 0 ? (surplusPrincipal / surplusBalance) : 0;
                    const transferredPrincipal = actualTransfer * spPrincipalRatio;

                    surplusPrincipal = Math.max(0, surplusPrincipal - transferredPrincipal);
                    surplusBalance = Math.max(0, surplusBalance - actualTransfer);
                    safeBalance += actualTransfer;
                    safePrincipal += transferredPrincipal;
                    safeNominalPrincipal += transferredPrincipal;
                    retirementBalance = safeBalance + surplusBalance;
                    yearSafeRefill = actualTransfer;
                    yearSafeRefillTax = 0;
                }
            }
        }

        if (i % 12 === 0 || (retirementBalance <= 0 && !recordedDepletion) || i === monthsInRetirement) {
            if (retirementBalance <= 0) recordedDepletion = true;
            history.push({
                month: currentMonth,
                calendarYear: calYear,
                age: retirementStartAge + (i / 12),
                balance: Math.max(0, retirementBalance),
                safeBucket: enableBuckets ? Math.max(0, safeBalance) : 0,
                surplusBucket: enableBuckets ? Math.max(0, surplusBalance) : 0,
                safeWithdrawal: enableBuckets ? yearlySafeWithdrawal : 0,
                surplusWithdrawal: enableBuckets ? yearlySurplusWithdrawal : 0,
                yearlyGrossWithdrawal,
                yearlyNetWithdrawal,
                yearlyTaxPaid,
                interestEarned: yearlyInterestEarned,
                safeRefill: enableBuckets ? yearSafeRefill : 0,
                safeRefillTax: enableBuckets ? yearSafeRefillTax : 0,
                surplusRatePct: enableBuckets ? pvSurplusAnnualRate : annualReturnRate,
                contribution: 0,
                // Actual gross withdrawn during this history period (not last month × 12,
                // which is wrong when withdrawals vary within the year)
                withdrawal: yearlyGrossWithdrawal,
                accumulatedWithdrawals: accumulatedWithdrawals,
                phase: 'decumulation',
                withdrawalStrategy: withdrawalStrategy
            });
            yearlySafeWithdrawal = 0;
            yearlySurplusWithdrawal = 0;
            yearlyGrossWithdrawal = 0;
            yearlyNetWithdrawal = 0;
            yearlyTaxPaid = 0;
            yearlyInterestEarned = 0;
        }

        if (retirementBalance <= 0) {
            retirementBalance = 0;
            safeBalance = 0;
            surplusBalance = 0;
        }
    }

    const finalRequiredCapitalPV = enableBuckets
        ? (hasCustomSafeAmount ? bucketRequiredCapitalPV : safeBucketAutoRequired)
        : requiredCapitalPV;

    return {
        history,
        balanceAtRetirement: balanceAtRetirement, // From start
        balanceAtEnd: Math.max(0, retirementBalance),
        hasFundingShortfall,
        retirementIncomeCoverage: monthsInRetirement > 0 ? {
            totalMonths: monthsInRetirement,
            shortfallMonths: incomeShortfallMonths,
            totalShortfall: incomeShortfallTotal,
        } : null,
        ranOutAtAge,
        initialGrossWithdrawal,
        initialNetWithdrawal,
        accumulatedWithdrawals, // Total gross
        totalNetWithdrawal, // Total net
        requiredCapitalPV: finalRequiredCapitalPV, // The Magic Number (Required Capital At Retirement)
        safeBucketAutoRequired,
        initialSafeBalance,
        monthsInRetirement,
        maxMarketDrawdownPct,
        forcedLossSales,
        totalTaxPaid,
        totalRefillTaxPaid
    };
}
