import { getMonthsBetweenAges } from './dateUtils';
import { getCalendarYearForMonth } from './calculators/helpers';
import { mergeScenarioIntoRates } from './scenarioUtils';

/**
 * How many months of each calendar year the projection simulates, before retirement, during it, and in all.
 * @returns {{accumulation: Map<number, number>, retirement: Map<number, number>, whole: Map<number, number>}}
 */
export function planMonthsByYear(inputs, now = new Date()) {
    const toRetirement = Math.max(0, getMonthsBetweenAges(inputs.currentAge, inputs.retirementStartAge) || 0);
    const inRetirement = Math.max(0, getMonthsBetweenAges(inputs.retirementStartAge, inputs.retirementEndAge) || 0);
    const count = (from, to) => {
        const months = new Map();
        for (let m = from; m <= to; m++) {
            const year = getCalendarYearForMonth(m, now.getFullYear(), now.getMonth() + 1);
            months.set(year, (months.get(year) || 0) + 1);
        }
        return months;
    };
    return {
        accumulation: count(1, toRetirement),
        retirement: count(toRetirement + 1, toRetirement + inRetirement),
        whole: count(1, toRetirement + inRetirement),
    };
}

/** Month-weighted average of yearly rates; a year without a rate of its own counts at `defaultRate`. */
export function averageYearlyRate(monthsByYear, ratesByYear, defaultRate) {
    const base = parseFloat(defaultRate) || 0;
    let sum = 0;
    let months = 0;
    let min = Infinity;
    let max = -Infinity;
    monthsByYear.forEach((n, year) => {
        const own = parseFloat(ratesByYear?.[year]);
        const rate = Number.isNaN(own) ? base : own;
        sum += rate * n;
        months += n;
        min = Math.min(min, rate);
        max = Math.max(max, rate);
    });
    return { rate: months > 0 ? sum / months : base, variable: max - min > 1e-9 };
}

/**
 * The average return the plan really uses in each part, with the yearly rates and the crash scenario in it.
 * With buckets the savings before retirement and each bucket have rates of their own; without, one series
 * covers the whole plan.
 */
export function planAverageRates(inputs, now = new Date()) {
    const months = planMonthsByYear(inputs, now);
    const own = (rates) => (inputs.variableRatesEnabled ? rates : {});
    const merged = (rates, applies, base) => mergeScenarioIntoRates(own(rates), inputs.scenario, applies, parseFloat(base) || 0);

    const main = merged(inputs.variableRates, inputs.scenarioEnabled, inputs.annualReturnRate);
    if (!inputs.enableBuckets) return { whole: averageYearlyRate(months.whole, main, inputs.annualReturnRate) };
    return {
        accumulation: averageYearlyRate(months.accumulation, main, inputs.annualReturnRate),
        safe: averageYearlyRate(months.retirement,
            merged(inputs.safeVariableRates, inputs.scenarioEnabled && inputs.scenario?.affectsSafeBucket, inputs.bucketSafeRate),
            inputs.bucketSafeRate),
        surplus: averageYearlyRate(months.retirement,
            merged(inputs.surplusVariableRates, inputs.scenarioEnabled, inputs.bucketSurplusRate), inputs.bucketSurplusRate),
    };
}
