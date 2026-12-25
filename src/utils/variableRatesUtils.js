/** The lowest and highest return a random year can get, in percent. */
export const RANDOM_RATE_LIMIT = 10;

/** Limits of a random year. Only an average that is itself at or past the limit needs a wider range. */
export function randomRateLimits(targetAvg) {
    return Math.abs(targetAvg) < RANDOM_RATE_LIMIT
        ? { min: -RANDOM_RATE_LIMIT, max: RANDOM_RATE_LIMIT }
        : { min: targetAvg - RANDOM_RATE_LIMIT, max: targetAvg + RANDOM_RATE_LIMIT };
}

/**
 * Shifts a map of annual rates so their time-weighted average equals `targetAvg`
 * exactly (to 0.00% display precision) while preserving the relative ordering/shape
 * (optimistic, pessimistic, balanced, random, or shuffled).
 *
 * @param {number[]} years - Ordered array of years
 * @param {Object} ratesMap - Map of year -> numeric rate
 * @param {number} targetAvg - Exact target weighted average
 * @param {number[]|null} [weights] - Month weights per year (defaults to 12 each)
 * @param {{min: number, max: number}|null} [limits] - No year is shifted past these. By default the limits of a
 *   random year, or the highest and lowest given rate when those are already outside them
 * @returns {Object} Rebalanced map of year -> rate
 */
export function rebalanceRatesToTarget(years, ratesMap, targetAvg, weights = null, limits = null) {
    const count = years.length;
    if (count === 0) return { ...ratesMap };

    const ws = weights || years.map(() => 12);
    const activeIndices = [];
    let totalMonths = 0;
    for (let i = 0; i < count; i++) {
        if (ws[i] > 0) {
            activeIndices.push(i);
            totalMonths += ws[i];
        }
    }
    if (activeIndices.length === 0 || totalMonths === 0) {
        const res = { ...ratesMap };
        years.forEach((y) => { res[y] = Math.round(targetAvg * 100) / 100; });
        return res;
    }

    const vals = years.map((y) => {
        const parsed = parseFloat(ratesMap[y]);
        return isNaN(parsed) ? targetAvg : parsed;
    });

    const { min, max } = limits || randomRateLimits(targetAvg);
    const minRate = limits ? min : Math.min(min, ...vals);
    const maxRate = limits ? max : Math.max(max, ...vals);
    const clamp = (v) => Math.max(minRate, Math.min(maxRate, v));

    // Iteratively shift unclamped active years so weighted average equals targetAvg exactly
    for (let iter = 0; iter < 15; iter++) {
        const weightedSum = activeIndices.reduce((s, i) => s + vals[i] * ws[i], 0);
        const diff = targetAvg * totalMonths - weightedSum;
        if (Math.abs(diff) < 1e-9) break;

        const movable = activeIndices.filter((i) =>
            diff > 0 ? vals[i] < maxRate - 1e-9 : vals[i] > minRate + 1e-9
        );
        if (movable.length === 0) break;

        const movableMonths = movable.reduce((s, i) => s + ws[i], 0);
        const delta = diff / movableMonths;
        movable.forEach((i) => {
            vals[i] = clamp(vals[i] + delta);
        });
    }

    // Round to 0.1 for clean readability, then absorb the tiny rounding residual
    // into the largest-weight active year (to 2 decimal places) so the weighted
    // average matches targetAvg to 0.00%.
    activeIndices.forEach((i) => {
        vals[i] = Math.round(vals[i] * 10) / 10;
    });

    const roundedSum = activeIndices.reduce((s, i) => s + vals[i] * ws[i], 0);
    const residual = targetAvg * totalMonths - roundedSum;
    if (Math.abs(residual) > 1e-9) {
        // Pick the active year with the largest weight that stays within [minRate, maxRate]
        const sortedByWeight = [...activeIndices].sort((a, b) => ws[b] - ws[a]);
        const targetIdx = sortedByWeight.find((i) => {
            const candidate = vals[i] + residual / ws[i];
            return candidate >= minRate && candidate <= maxRate;
        }) ?? sortedByWeight[0];
        vals[targetIdx] = Math.round((vals[targetIdx] + residual / ws[targetIdx]) * 100) / 100;
    }

    const result = { ...ratesMap };
    years.forEach((y, i) => {
        result[y] = ws[i] > 0 ? vals[i] : Math.round(targetAvg * 100) / 100;
    });
    return result;
}

/**
 * Generates random variable rates between -10% and +10% whose month-weighted average is exactly targetAvg.
 * @param {number[]} years - Array of year values
 * @param {number} targetAvg - Target weighted average rate
 * @param {number[]} [weights] - Month weights per year (defaults to 12 each)
 * @returns {Object} Map of year -> rate
 */
export function generateRandomRates(years, targetAvg, weights = null) {
    const count = years.length;
    const ws = weights || years.map(() => 12);
    const totalMonths = ws.reduce((sum, w) => sum + w, 0);

    if (count === 0 || totalMonths === 0) return {};

    // One luck value (0 = worst, 1 = best) per year; the exponent moves the average between the two limits
    // without pushing any year past them, so no year is cut to the limit itself.
    const { min, max } = randomRateLimits(targetAvg);
    const luck = years.map(() => Math.random());
    const rateAt = (i, power) => min + (max - min) * Math.pow(luck[i], power);
    let low = -12;
    let high = 12;
    for (let k = 0; k < 60; k++) {
        const mid = (low + high) / 2;
        const average = years.reduce((s, _, i) => s + rateAt(i, Math.exp(mid)) * ws[i], 0) / totalMonths;
        if (average > targetAvg) low = mid;
        else high = mid;
    }

    const rawMap = {};
    years.forEach((y, i) => { rawMap[y] = rateAt(i, Math.exp(low)); });

    return rebalanceRatesToTarget(years, rawMap, targetAvg, ws);
}

/**
 * Applies balanced interleaving: best, worst, 2nd-best, 2nd-worst, ...
 * When `targetAvg` is provided, rebalances to keep the exact time-weighted average.
 */
export function applyBalancedSort(years, ratesMap, targetAvg = null, weights = null) {
    const presentYears = years.filter(y => ratesMap[y] !== undefined && !isNaN(parseFloat(ratesMap[y])));
    if (presentYears.length === 0) return { ...ratesMap };
    const vals = presentYears.map(y => parseFloat(ratesMap[y]));
    const sorted = [...vals].sort((a, b) => b - a);
    const balanced = [];
    let l = 0, r = sorted.length - 1;
    while (l <= r) {
        balanced.push(sorted[l]);
        if (l < r) balanced.push(sorted[r]);
        l++; r--;
    }
    const result = { ...ratesMap };
    presentYears.forEach((y, i) => { result[y] = balanced[i]; });
    return targetAvg !== null ? rebalanceRatesToTarget(years, result, targetAvg, weights) : result;
}

/**
 * Generates balanced variable rates centered on targetAvg with exact weighted average.
 */
export function generateBalancedVariableRates(years, targetAvg, weights = null) {
    const generated = generateRandomRates(years, targetAvg, weights);
    return applyBalancedSort(years, generated, targetAvg, weights);
}
