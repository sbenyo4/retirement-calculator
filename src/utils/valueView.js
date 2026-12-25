import { isNominalModel } from './calculator';

/**
 * Display views for engine results.
 * - 'account' (default): the shekels the account will show — the engine's own output in the nominal model.
 * - 'today': the same money in today's purchasing power, deflated by the CPI entered in the inputs.
 *   This is an estimate: personal inflation differs from the CPI.
 */
export const VALUE_VIEWS = ['account', 'today'];
export const VALUE_VIEW_STORAGE_KEY = 'rc.valueView';

/** True when the "today's purchasing power" view differs from the account view */
export function canShowPurchasingPower(inputs) {
    return isNominalModel(inputs) && (parseFloat(inputs?.inflationRate) || 0) > 0;
}

const HISTORY_MONEY_FIELDS = [
    'balance', 'taxBasis', 'contribution', 'interestEarned', 'withdrawal',
    'safeBucket', 'surplusBucket', 'safeWithdrawal', 'surplusWithdrawal',
    'yearlyGrossWithdrawal', 'yearlyNetWithdrawal', 'yearlyPensionIncome', 'yearlyTaxPaid', 'safeRefill', 'safeRefillTax',
];

/**
 * Converts account-shekel results to today's purchasing power. Balances are exact (deflated at their own
 * month); yearly flows are deflated at the end of their period, so totals are close but not exact.
 * Returns the results unchanged when there is nothing to convert.
 */
export function toPurchasingPower(results, inputs, now = new Date()) {
    if (!results || !canShowPurchasingPower(inputs)) return results;
    const cpi = parseFloat(inputs.inflationRate) / 100;
    const factorAt = (monthsFromNow) => Math.pow(1 + cpi, -Math.max(0, monthsFromNow || 0) / 12);

    const history = Array.isArray(results.history) ? results.history : [];
    let cumulativeWithdrawals = 0;
    const deflatedHistory = history.map((row) => {
        const f = factorAt(row.month);
        const out = { ...row };
        for (const k of HISTORY_MONEY_FIELDS) {
            if (typeof out[k] === 'number') out[k] = out[k] * f;
        }
        if (row.phase === 'decumulation') {
            cumulativeWithdrawals += out.withdrawal || 0;
            out.accumulatedWithdrawals = cumulativeWithdrawals;
        }
        return out;
    });

    const retMonth = results._accumResult?.lastMonthIndex
        ?? history.filter((h) => h.phase === 'accumulation').at(-1)?.month
        ?? 0;
    const endMonth = history.at(-1)?.month ?? retMonth;
    const atRet = factorAt(retMonth);
    const atEnd = factorAt(endMonth);
    const scale = (v, f) => (typeof v === 'number' ? v * f : v);

    // Totals and averages over retirement: scaled by how much their yearly flows shrink when deflated
    const sumOf = (rows, field) => rows.reduce((s, h) => (h.phase === 'decumulation' ? s + (h[field] || 0) : s), 0);
    const flowRatio = (field) => {
        const original = sumOf(history, field);
        return original > 0 ? sumOf(deflatedHistory, field) / original : atRet;
    };

    const averageSpendingToday = () => {
        const draw = results.averageNetWithdrawal;
        const spending = results.averageMonthlySpending;
        if (typeof draw !== 'number' || typeof spending !== 'number') return spending;
        return draw * flowRatio('yearlyNetWithdrawal') + (spending - draw) * flowRatio('yearlyPensionIncome');
    };

    // Accumulation table rows are calendar years: balances at the start / end of each year
    const startYear = now.getFullYear();
    const monthsToEndOfYear = (year) => (year - startYear) * 12 + (12 - (now.getMonth() + 1));
    const accumulationYearlyBreakdown = (results.accumulationYearlyBreakdown || []).map((row) => {
        const fEnd = factorAt(monthsToEndOfYear(row.year));
        const fStart = factorAt(monthsToEndOfYear(row.year) - (row.months || 12));
        const startBalance = scale(row.startBalance, fStart);
        const endBalance = scale(row.endBalance, fEnd);
        return {
            ...row,
            startBalance,
            endBalance,
            contributions: scale(row.contributions, fEnd),
            interest: scale(row.interest, fEnd),
            oneTimeEvents: scale(row.oneTimeEvents, fEnd),
            totalAccumulated: endBalance - startBalance,
        };
    });

    return {
        ...results,
        valueView: 'today',
        history: deflatedHistory,
        accumulationYearlyBreakdown,
        balanceAtRetirement: scale(results.balanceAtRetirement, atRet),
        safeBucketAtRetirement: scale(results.safeBucketAtRetirement, atRet),
        taxExemptBalanceAtRetirement: scale(results.taxExemptBalanceAtRetirement, atRet),
        balanceAtEnd: scale(results.balanceAtEnd, atEnd),
        requiredCapitalAtRetirement: scale(results.requiredCapitalAtRetirement, atRet),
        requiredCapitalForPerpetuity: scale(results.requiredCapitalForPerpetuity, atRet),
        safeBucketAutoRequired: scale(results.safeBucketAutoRequired, atRet),
        surplus: scale(results.surplus, atRet),
        // pvOfDeficit & pvOfCapitalPreservation are already discounted back to T=0 (today) in statistics.js
        pvOfDeficit: results.pvOfDeficit,
        pvOfCapitalPreservation: results.pvOfCapitalPreservation,
        initialGrossWithdrawal: scale(results.initialGrossWithdrawal, atRet),
        initialNetWithdrawal: scale(results.initialNetWithdrawal, atRet),
        maxSustainableNetWithdrawal: scale(results.maxSustainableNetWithdrawal, atRet),
        averageGrossWithdrawal: scale(results.averageGrossWithdrawal, flowRatio('yearlyGrossWithdrawal')),
        averageNetWithdrawal: scale(results.averageNetWithdrawal, flowRatio('yearlyNetWithdrawal')),
        averageMonthlySpending: averageSpendingToday(),
        totalTaxPaid: scale(results.totalTaxPaid, flowRatio('yearlyTaxPaid')),
        totalRefillTaxPaid: scale(results.totalRefillTaxPaid, flowRatio('safeRefillTax')),
    };
}
