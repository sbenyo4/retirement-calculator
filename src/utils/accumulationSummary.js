import { getMonthsBetweenAges } from './dateUtils.js';

/**
 * Splits the growth from today to retirement into deposits, interest and one-time life events,
 * using the engine's own month-by-month accumulation breakdown when it is available.
 * Also returns the compound growth factor of one shekel over the same months and rates
 * (used to discount a retirement-date amount back to today, e.g. CoastFIRE).
 *
 * Fallback (results without a breakdown, e.g. AI or simulation modes): whole months between the
 * ages, a flat contribution and the flat real return rate — the same assumptions as the engine.
 */
export function summarizeAccumulation(results, inputs) {
    const currentSavings = parseFloat(inputs?.currentSavings) || 0;
    const balanceAtRetirement = Number(results?.balanceAtRetirement) || 0;
    const accumulated = balanceAtRetirement - currentSavings;
    const rows = Array.isArray(results?.accumulationYearlyBreakdown) ? results.accumulationYearlyBreakdown : [];

    if (rows.length > 0) {
        const sum = (key) => rows.reduce((s, row) => s + (Number(row[key]) || 0), 0);
        const growthFactor = rows.reduce((f, row) => {
            const months = Number(row.months) || 0;
            const rate = Number(row.annualRate) || 0;
            return months > 0 ? f * Math.pow(1 + rate / 100, months / 12) : f;
        }, 1);
        return {
            months: sum('months'),
            accumulated,
            contributions: sum('contributions'),
            interest: sum('interest'),
            events: sum('oneTimeEvents'),
            growthFactor,
        };
    }

    const months = Math.max(0, getMonthsBetweenAges(inputs?.currentAge, inputs?.retirementStartAge) || 0);
    const contributions = (parseFloat(inputs?.monthlyContribution) || 0) * months;
    const nominal = parseFloat(inputs?.annualReturnRate);
    const inflation = parseFloat(inputs?.inflationRate) || 0;
    const realRate = (1 + (Number.isFinite(nominal) ? nominal : 0) / 100) / (1 + inflation / 100) - 1;
    return {
        months,
        accumulated,
        contributions,
        interest: accumulated - contributions,
        events: 0,
        growthFactor: realRate > -1 ? Math.pow(1 + realRate, months / 12) : 1,
    };
}
