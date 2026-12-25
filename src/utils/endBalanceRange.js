import { calculateRetirementProjection } from './calculator';
import { getMonthsBetweenAges } from './dateUtils';
import { getCalendarYearForMonth } from './calculators/helpers';
import { rebalanceRatesToTarget } from './variableRatesUtils';
import { computeSafeBucketEndBalanceRange } from './safeBucketRecommendation';

// Only the end balance is read here: skip the required-capital search
const BALANCE_ONLY = { skipRequiredCapitalSearch: true };

const RANGE_MODE_STORAGE_KEY = 'rc_endBalanceRangeMode';

/** Range modes that apply to these inputs, in display/cycle order. */
export function getAvailableEndBalanceRangeModes(inputs) {
    const modes = [];
    if (inputs?.variableRatesEnabled) modes.push('custom');
    modes.push('market');
    if (inputs?.enableBuckets) modes.push('bucket');
    return modes;
}

/** The range mode the user last chose on the results screen ('custom' by default). */
export function readSavedEndBalanceRangeMode() {
    try {
        const saved = localStorage.getItem(RANGE_MODE_STORAGE_KEY);
        return ['custom', 'market', 'bucket'].includes(saved) ? saved : 'custom';
    } catch {
        return 'custom';
    }
}

export function saveEndBalanceRangeMode(mode) {
    try { localStorage.setItem(RANGE_MODE_STORAGE_KEY, mode); } catch { /* ignore */ }
}

/** Saved mode if it applies to these inputs, otherwise the first available one. */
export function resolveEndBalanceRangeMode(inputs, preferred = readSavedEndBalanceRangeMode()) {
    const modes = getAvailableEndBalanceRangeModes(inputs);
    return modes.includes(preferred) ? preferred : modes[0];
}

/**
 * End-balance range shown under "balance at end" on the results screen:
 * - 'custom': the user's own variable rates ordered worst-first vs best-first
 * - 'market': a full market-volatility ramp (bad early years vs ideal early years) at the same average
 * - 'bucket': safe bucket size from 0 to its maximum
 * Returns null when the range does not apply. `inputs` must be the resolved (goal-seek) inputs.
 */
export function computeEndBalanceRange({ inputs, activeResults, mode }) {
    if (!inputs) return null;
    if (mode === 'bucket') {
        const bucketRange = computeSafeBucketEndBalanceRange({ inputs, activeResults });
        if (!bucketRange) return null;
        return {
            mode: 'bucket',
            ...bucketRange,
        };
    }

    const now = new Date();
    const startYear = now.getFullYear();
    const startMonth = now.getMonth() + 1;
    const monthsToRetirement = Math.max(0, getMonthsBetweenAges(inputs.currentAge, inputs.retirementStartAge) || 0);
    const monthsInRetirement = Math.max(0, getMonthsBetweenAges(inputs.retirementStartAge, inputs.retirementEndAge) || 0);
    if (monthsInRetirement <= 0) return null;

    const getYearMonthCounts = (fromIdx, toIdx) => {
        const counts = new Map();
        for (let m = fromIdx; m <= toIdx; m++) {
            const y = getCalendarYearForMonth(m, startYear, startMonth);
            counts.set(y, (counts.get(y) || 0) + 1);
        }
        return counts;
    };

    const computeWeightedAvg = (vrMap, yearCounts, fallbackRate) => {
        const years = Array.from(yearCounts.keys());
        const weights = years.map(y => yearCounts.get(y));
        const totalMonths = weights.reduce((s, w) => s + w, 0);
        if (totalMonths === 0) return parseFloat(fallbackRate) || 0;
        const rates = years.map(y => {
            const v = vrMap ? parseFloat(vrMap[y]) : NaN;
            return !isNaN(v) ? v : (parseFloat(fallbackRate) || 0);
        });
        return rates.reduce((s, r, i) => s + r * weights[i], 0) / totalMonths;
    };

    // Sort the exact simulated years' rates best-first or worst-first AND rebalance back
    // to the exact same time-weighted average, so the bounds reflect pure Sequence-of-Returns
    // Risk without distorting the average when rates swap between full and partial years.
    const buildSortedMap = (vrMap, yearCounts, fallbackRate, isBest) => {
        if (!vrMap || Object.keys(vrMap).length === 0 || yearCounts.size === 0) return null;
        const years = Array.from(yearCounts.keys());
        const weights = years.map(y => yearCounts.get(y));
        const totalMonths = weights.reduce((s, w) => s + w, 0);
        if (totalMonths === 0) return null;

        const rates = years.map(y => {
            const v = parseFloat(vrMap[y]);
            return !isNaN(v) ? v : (parseFloat(fallbackRate) || 0);
        });
        const weightedAvg = rates.reduce((s, r, i) => s + r * weights[i], 0) / totalMonths;

        const sortedRates = [...rates].sort((a, b) => isBest ? b - a : a - b);
        const rawMap = {};
        years.forEach((y, i) => { rawMap[y] = sortedRates[i]; });
        return rebalanceRatesToTarget(years, rawMap, weightedAvg, weights);
    };

    // Shift every year's rate by the same amount so the COMPOUND (geometric, time-weighted) return
    // equals targetAvg — the same growth as a steady targetAvg every year. With an equal compound return,
    // good-years-first ends at or above the steady path and bad-years-first at or below it, so the
    // main (steady-rate) end balance always falls inside the market range.
    const matchCompoundReturn = (years, ratesMap, targetAvg, weights) => {
        const totalMonths = weights.reduce((s, w) => s + w, 0);
        if (totalMonths === 0) return ratesMap;
        const targetLog = totalMonths * Math.log(1 + targetAvg / 100);
        const logGrowth = (shift) => years.reduce((s, y, i) => (
            s + weights[i] * Math.log(1 + Math.max(-99, (parseFloat(ratesMap[y]) || 0) + shift) / 100)
        ), 0);
        let lo = -50;
        let hi = 50;
        for (let k = 0; k < 80; k++) {
            const mid = (lo + hi) / 2;
            if (logGrowth(mid) < targetLog) lo = mid;
            else hi = mid;
        }
        const shift = (lo + hi) / 2;
        const out = {};
        years.forEach((y) => { out[y] = Math.max(-99, (parseFloat(ratesMap[y]) || 0) + shift); });
        return out;
    };

    // Build a realistic market-volatility ramp (±18% around target avg, clamped [-30%, +35%]),
    // then match its compound return to a steady targetAvg (e.g., bad 6% vs ideal 6% compounded).
    const buildMarketRampMap = (yearCounts, targetAvg, isBest) => {
        if (yearCounts.size === 0) return null;
        const years = Array.from(yearCounts.keys());
        const weights = years.map(y => yearCounts.get(y));
        const n = years.length;
        const spread = 18;
        const rawMap = {};
        years.forEach((y, i) => {
            const tPos = n > 1 ? (i / (n - 1)) : 0.5; // 0 (start) -> 1 (end)
            const offset = isBest ? spread * (1 - 2 * tPos) : spread * (2 * tPos - 1);
            rawMap[y] = Math.max(-30, Math.min(35, targetAvg + offset));
        });
        const shaped = rebalanceRatesToTarget(years, rawMap, targetAvg, weights,
            { min: Math.min(-10, targetAvg - 10), max: Math.max(10, targetAvg + 10) });
        // weights are months per year; the compound match works per month of growth
        return matchCompoundReturn(years, shaped, targetAvg, weights.map(w => w / 12));
    };

    try {
        const accumCounts = getYearMonthCounts(1, monthsToRetirement);
        const retCounts = getYearMonthCounts(monthsToRetirement + 1, monthsToRetirement + monthsInRetirement);
        const allCounts = getYearMonthCounts(1, monthsToRetirement + monthsInRetirement);

        if (mode === 'market') {
            // Pure market-sequence benchmark at the user's target base rate (e.g. 6%):
            // Uses flat base rates for accumulation & safe bucket so re-rolling random
            // variableRates for the same 6% target NEVER jitters the market range.
            const targetRetRate = inputs.enableBuckets
                ? (parseFloat(inputs.bucketSurplusRate) || 0)
                : (parseFloat(inputs.annualReturnRate) || 0);

            const buildMarketScenario = (isBest) => {
                const ramp = buildMarketRampMap(retCounts, targetRetRate, isBest);
                if (!ramp) return null;
                if (inputs.enableBuckets) {
                    return calculateRetirementProjection({
                        ...inputs,
                        variableRatesEnabled: true,
                        variableRates: {},
                        safeVariableRates: {},
                        surplusVariableRates: ramp,
                    }, null, BALANCE_ONLY).balanceAtEnd || 0;
                }
                return calculateRetirementProjection({
                    ...inputs,
                    variableRatesEnabled: true,
                    variableRates: ramp,
                }, null, BALANCE_ONLY).balanceAtEnd || 0;
            };

            const rawMax = buildMarketScenario(true);
            const rawMin = buildMarketScenario(false);
            if (rawMax === null || rawMin === null) return null;
            return {
                mode: 'market',
                minBal: Math.min(rawMin, rawMax),
                maxBal: Math.max(rawMin, rawMax),
                avgRate: targetRetRate,
            };
        }

        // Mode 'custom': reorder the user's own variable rates
        const buildCustomScenario = (isBest) => {
            const overrides = {};
            if (inputs.enableBuckets) {
                if (inputs.variableRates && Object.keys(inputs.variableRates).length > 0 && accumCounts.size > 0) {
                    const m = buildSortedMap(inputs.variableRates, accumCounts, inputs.annualReturnRate, isBest);
                    if (m) overrides.variableRates = m;
                }
                if (inputs.safeVariableRates && Object.keys(inputs.safeVariableRates).length > 0 && retCounts.size > 0) {
                    const m = buildSortedMap(inputs.safeVariableRates, retCounts, inputs.bucketSafeRate, isBest);
                    if (m) overrides.safeVariableRates = m;
                }
                if (inputs.surplusVariableRates && Object.keys(inputs.surplusVariableRates).length > 0 && retCounts.size > 0) {
                    const m = buildSortedMap(inputs.surplusVariableRates, retCounts, inputs.bucketSurplusRate, isBest);
                    if (m) overrides.surplusVariableRates = m;
                }
                if (Object.keys(overrides).length === 0) return null;
            } else {
                if (!inputs.variableRates || Object.keys(inputs.variableRates).length === 0 || allCounts.size === 0) return null;
                const m = buildSortedMap(inputs.variableRates, allCounts, inputs.annualReturnRate, isBest);
                if (!m) return null;
                overrides.variableRates = m;
            }
            return calculateRetirementProjection({ ...inputs, ...overrides }, null, BALANCE_ONLY).balanceAtEnd || 0;
        };

        const rawMax = buildCustomScenario(true);
        const rawMin = buildCustomScenario(false);
        if (rawMax === null || rawMin === null) return null;
        const avgRate = inputs.enableBuckets
            ? computeWeightedAvg(inputs.surplusVariableRates, retCounts, inputs.bucketSurplusRate)
            : computeWeightedAvg(inputs.variableRates, retCounts, inputs.annualReturnRate);
        return {
            mode: 'custom',
            minBal: Math.min(rawMin, rawMax),
            maxBal: Math.max(rawMin, rawMax),
            avgRate,
        };
    } catch { return null; }
}

/**
 * The lowest end balance of the range as displayed (custom/bucket ranges also include the
 * base projection's own end balance).
 */
export function getDisplayedRangeMin(range, balanceAtEnd) {
    if (!range) return null;
    return range.mode === 'market'
        ? range.minBal
        : Math.min(range.minBal, balanceAtEnd ?? range.minBal);
}
