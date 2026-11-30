/**
 * Shifts a map of annual rates so their time-weighted average equals `targetAvg`
 * exactly (to 0.00% display precision) while preserving the relative ordering/shape
 * (optimistic, pessimistic, balanced, random, or shuffled).
 *
 * @param {number[]} years - Ordered array of years
 * @param {Object} ratesMap - Map of year -> numeric rate
 * @param {number} targetAvg - Exact target weighted average
 * @param {number[]|null} [weights] - Month weights per year (defaults to 12 each)
 * @returns {Object} Rebalanced map of year -> rate
 */
export function rebalanceRatesToTarget(years, ratesMap, targetAvg, weights = null) {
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

    const minRate = Math.min(-10, targetAvg - 10);
    const maxRate = Math.max(10, targetAvg + 10);
    const clamp = (v) => Math.max(minRate, Math.min(maxRate, v));

    const vals = years.map((y) => {
        const parsed = parseFloat(ratesMap[y]);
        return isNaN(parsed) ? targetAvg : parsed;
    });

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
 * Generates random variable rates centered on targetAvg with exact month-weighted average.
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

    const minRate = Math.min(-10, targetAvg - 10);
    const maxRate = Math.max(10, targetAvg + 10);
    const minAllowed = Math.max(minRate, targetAvg - 10);
    const maxAllowed = Math.min(maxRate, targetAvg + 10);

    const rawMap = {};
    years.forEach((y) => {
        const range = maxAllowed - minAllowed;
        rawMap[y] = minAllowed + Math.random() * range;
    });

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

/**
 * Computes the simple (unweighted) average of a rates map over given years.
 * Only counts years that have valid numeric data.
 */
export function computeAverageRate(years, ratesMap) {
    const presentYears = years.filter(y => ratesMap[y] !== undefined && !isNaN(parseFloat(ratesMap[y])));
    if (presentYears.length === 0) return 0;
    const sum = presentYears.reduce((acc, y) => acc + parseFloat(ratesMap[y]), 0);
    return sum / presentYears.length;
}
