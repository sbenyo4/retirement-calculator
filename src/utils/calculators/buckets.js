
import { EVENT_TYPES } from '../../constants.js';
import { getCalendarYearForMonth, getMonthFromDate, getMonthlyAmount, getMonthlyRateForMonth } from './helpers.js';

/**
 * Logic for initializing and managing buckets.
 */

/**
 * Pre-pass calculation to verify Safe Bucket need.
 *
 * Uses a time-varying gross-up factor that matches the actual simulation's
 * per-bucket effective tax rate. The key insight is that proportional
 * withdrawals preserve the principal ratio within a month — only interest
 * growth erodes it — so the principal ratio evolves as:
 *   p_j = p_0 / (1 + safeMonthlyRate)^j
 * This is a closed-form formula with no circular dependency.
 * Discounting is done at the pre-tax safe rate (not after-tax), which is
 * what the actual safe bucket uses for growth.
 */
export function calculatePrePassRequiredCapital({
    monthsToRetirement,
    monthsInRetirement,
    lifeEvents,
    monthlyNetIncomeDesired,
    yearlyIncomeOverrides = {},
    additionalIncomeByYear = {},
    bucketSafeRate,
    taxRateDecimal,
    safeTaxMode = 'real',
    inflationRate = 0,
    profitRatioAtRetirement,
    // Variable rate support — must mirror the actual safe bucket simulation exactly
    safeVariableRates = {},
    variableRatesEnabled = false,
    startYear = new Date().getFullYear(),
    startMonth = new Date().getMonth() + 1,
    // Nominal model: the basis is indexed by the CPI under real tax (annual %), like the simulation
    basisIndexRate = 0
}) {
    let prePassRequiredCapital = 0;
    const basisMonthlyIndex = (safeTaxMode !== 'nominal' && basisIndexRate > 0)
        ? Math.pow(1 + basisIndexRate / 100, 1 / 12) - 1
        : 0;
    let cumulativeIndexFactor = 1;

    // Initial principal ratio of safe bucket (same as overall portfolio at retirement,
    // since safe principal is allocated proportionally to balance)
    const initialPrincipalRatio = 1 - profitRatioAtRetirement;

    // Pre-calculate event month ranges — dates never change during the loop
    const eventMonthRanges = lifeEvents.map(event => ({
        startMonth: getMonthFromDate(event.startDate),
        endMonth: event.endDate ? getMonthFromDate(event.endDate) : null
    }));

    // Cumulative growth factor = product of (1+r_k) for k=1..j.
    // Used for both PV discounting and principal ratio evolution.
    // Accumulated month-by-month using the ACTUAL safe variable rates so the
    // pre-pass matches the real simulation when affectsSafeBucket is true.
    let cumulativeGrowthFactor = 1;
    let cumulativeInflationFactor = 1;
    const monthlyInflation = (safeTaxMode === 'nominal' && inflationRate > 0)
        ? Math.pow(1 + inflationRate / 100, 1 / 12) - 1
        : 0;

    // Run Pre-Pass Loop to calculate precise liability.
    // Uses stateless per-month recalculation (mirrors decumulation.js) to avoid
    // double-counting events that start on the first retirement month and to keep
    // end-boundary logic identical to isEventActive (currentMonth <= endMonth).
    for (let j = 1; j <= monthsInRetirement; j++) {
        const currentSimMonth = monthsToRetirement + j;
        const currentYear = getCalendarYearForMonth(currentSimMonth, startYear, startMonth);
        const overrideIncome = parseFloat(yearlyIncomeOverrides?.[currentYear]);
        const targetMonthlyIncome = !isNaN(overrideIncome) && overrideIncome > 0
            ? overrideIncome
            : monthlyNetIncomeDesired;

        // Per-month safe rate using the same lookup as decumulation.js (supports variable rates)
        const monthlyRate = getMonthlyRateForMonth(currentSimMonth, startYear, variableRatesEnabled, safeVariableRates, bucketSafeRate, startMonth);

        // Advance cumulative growth by this month's actual safe rate
        cumulativeGrowthFactor *= (1 + monthlyRate);
        if (monthlyInflation > 0) cumulativeInflationFactor *= (1 + monthlyInflation);
        if (basisMonthlyIndex > 0) cumulativeIndexFactor *= (1 + basisMonthlyIndex);

        // Time-varying principal ratio: interest grows balance but not principal,
        // so the ratio shrinks by (1+r) each month. Under nominal taxation, CPI inflation
        // also erodes the real purchasing power of the unindexed cost basis.
        const principalRatio_j = (initialPrincipalRatio * cumulativeIndexFactor) / (cumulativeGrowthFactor * cumulativeInflationFactor);

        // Time-varying effective tax rate: mirrors (safeBalance - safePrincipal)/safeBalance * tax
        const safeEffTaxRate_j = Math.max(0, 1 - principalRatio_j) * taxRateDecimal;
        const grossUpFactor_j = safeEffTaxRate_j < 1 ? 1 / (1 - safeEffTaxRate_j) : 1;

        // Recalculate active adjustments from scratch each month — same as decumulation.js
        let ppActiveExpense = 0;
        let ppActiveIncome = 0;
        let ppOneTimeExpense = 0;
        let ppOneTimeIncome = 0;
        let ppUntaxedExpense = 0;
        lifeEvents.forEach((event, idx) => {
            if (event.enabled === false) return;
            const { startMonth, endMonth } = eventMonthRanges[idx];
            if (event.type === EVENT_TYPES.EXPENSE_CHANGE || event.type === EVENT_TYPES.INCOME_CHANGE) {
                if (startMonth !== null && currentSimMonth >= startMonth && (endMonth === null || currentSimMonth <= endMonth)) {
                    const amount = getMonthlyAmount(event);
                    if (event.type === EVENT_TYPES.EXPENSE_CHANGE) ppActiveExpense += amount;
                    else ppActiveIncome += amount;
                }
            } else if (event.type === EVENT_TYPES.ONE_TIME_EXPENSE && startMonth === currentSimMonth) {
                if (event.taxable === false) ppUntaxedExpense += parseFloat(event.amount) || 0;
                else ppOneTimeExpense += parseFloat(event.amount) || 0;
            } else if (event.type === EVENT_TYPES.ONE_TIME_INCOME && startMonth === currentSimMonth) {
                ppOneTimeIncome += parseFloat(event.amount) || 0;
            }
        });

        // Calculate Net Need for this month (ONE_TIME_EXPENSE is a net need sold before month interest in decumulation.js, grossed up for tax)
        const additionalInc = additionalIncomeByYear?.[currentYear] || 0;
        const rawNetNeed = targetMonthlyIncome + ppActiveExpense - ppActiveIncome - additionalInc;
        // Exceptional expense: same-month one-time income and leftover recurring income pay first,
        // only the rest is a taxable sale (matches decumulation.js). Spent leftover income is not reinvested.
        const ppCoveredByEventIncome = Math.min(ppOneTimeExpense, ppOneTimeIncome);
        const ppCoveredByIncome = Math.min(ppOneTimeExpense - ppCoveredByEventIncome, Math.max(0, -rawNetNeed));
        const ppExpenseToSell = ppOneTimeExpense - ppCoveredByEventIncome - ppCoveredByIncome;
        const monthlyNetNeed = Math.max(0, rawNetNeed);
        const monthlyGrossNeed = monthlyNetNeed * grossUpFactor_j;
        const preInterestFactor = cumulativeGrowthFactor / (1 + monthlyRate);

        // Discount to T=0 of Retirement at pre-tax safe rate
        // One-time expenses are paid by a taxable sale (tax on the profit portion), like recurring needs
        prePassRequiredCapital += (monthlyGrossNeed / cumulativeGrowthFactor) + ((ppExpenseToSell * grossUpFactor_j + ppUntaxedExpense) / preInterestFactor);
    }

    return prePassRequiredCapital;
}
