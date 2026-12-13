/**
 * Shared Monte Carlo engine — the single source of truth for return sampling.
 *
 * Every Monte Carlo in the app (dashboard simulation, retirement summary success rate,
 * Safe Bucket option comparison) samples returns through this module so that the same
 * plan produces the same success rate wherever it is displayed.
 *
 * Model:
 *  - One annual return per calendar year (the projection engine applies yearly rates).
 *  - Log-normal sampling: the median geometric return equals the assumed mean.
 *  - Volatility derived from the expected return via `estimateVolatility`.
 *  - Surplus bucket shares the main (equity) shock; the Safe bucket gets an independent
 *    shock with its own (low) volatility — bonds/cash are weakly correlated with equities.
 *  - Seeded PRNG: identical inputs always give identical results.
 */
import { calculateRetirementProjection } from './calculator';
import { coversRetirementIncomeTarget, getCalendarYearForMonth, isPlanFunded } from './calculators/helpers';
import { ageToWholeMonths, getMonthsBetweenAges } from './dateUtils';
import { applyResolvedWithdrawalTarget, findMonthlyWithdrawalForTargetEndBalance } from './calculators/goalSeek.js';

export const MONTE_CARLO_SEED = 20260401;
export const MONTE_CARLO_ITERATIONS = 500;

// Single-year return bounds. Log-normal samples are always > -100%; the floor only trims
// extreme tails beyond the worst historical years (1931: -43%, 2008: -37%).
export const RETURN_FLOOR_PCT = -55;
export const RETURN_CAP_PCT = 75;

/** Mulberry32 seeded PRNG — returns floats in [0, 1). */
export function createSeededRandom(seed = MONTE_CARLO_SEED) {
    let a = seed >>> 0;
    const random = () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    // A checkpoint before each path lets us replay the median without retaining every history.
    random.checkpoint = () => a;
    return random;
}

/** Standard normal sample (Box-Muller). */
export function sampleStandardNormal(rand) {
    let u = 0;
    let v = 0;
    while (u === 0) u = rand();
    while (v === 0) v = rand();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

/**
 * Annual volatility (%) implied by an expected annual return (%).
 * Continuous piecewise-linear mapping calibrated to typical asset mixes:
 *   2% (cash/short bonds) → 3%,  4% (bonds) → 8%,  6% (balanced) → 12%,
 *   8% (equity-heavy) → 16%,  10%+ (equities) → 20% (cap).
 */
export function estimateVolatility(meanReturnPct) {
    const rate = Math.abs(parseFloat(meanReturnPct) || 0);
    if (rate <= 2) return Math.max(0.5, rate * 1.5);
    if (rate <= 4) return 3 + (rate - 2) * 2.5;
    if (rate <= 8) return 8 + (rate - 4) * 2;
    return Math.min(20, 16 + (rate - 8) * 2);
}

/** One annual return (%) for a given shock `z`. */
export function sampleAnnualReturn(meanPct, volatilityPct, z) {
    const mu = (parseFloat(meanPct) || 0) / 100;
    const sigma = (parseFloat(volatilityPct) || 0) / 100;
    const raw = (1 + mu > 0.01 && sigma > 0)
        ? (Math.exp(Math.log(1 + mu) + sigma * z) - 1) * 100
        : mu * 100 + z * sigma * 100;
    return Math.max(RETURN_FLOOR_PCT, Math.min(RETURN_CAP_PCT, raw));
}

/**
 * Resolves a target end balance (goal seek) once, so every path tests the same spending plan
 * and adverse returns show up as shortfalls rather than as a lower spending target.
 */
export function prepareMonteCarloInputs(inputs) {
    const withdrawalTarget = findMonthlyWithdrawalForTargetEndBalance(inputs, inputs.targetEndBalance);
    return {
        ...applyResolvedWithdrawalTarget(inputs, withdrawalTarget),
        annualReturnRate: parseFloat(inputs.annualReturnRate) || 0,
    };
}

/** Calendar years touched by the projection, from the first simulated month to the last. */
function getSimulationYears(inputs, startYear, startMonth) {
    const monthsToRetirement = Math.max(0, getMonthsBetweenAges(inputs.currentAge, inputs.retirementStartAge) || 0);
    const monthsInRetirement = Math.max(0, getMonthsBetweenAges(inputs.retirementStartAge, inputs.retirementEndAge) || 0);
    const firstYear = getCalendarYearForMonth(Math.min(1, monthsToRetirement + monthsInRetirement), startYear, startMonth);
    const lastYear = getCalendarYearForMonth(monthsToRetirement + monthsInRetirement, startYear, startMonth);
    const years = [];
    for (let y = firstYear; y <= lastYear; y++) years.push(y);
    return years;
}

// Retain only numeric snapshots, never the paths. An extra mid-year zero
// records depletion but must not shift the annual percentile samples.
function createBalanceFan(inputs, iterations) {
    const start = ageToWholeMonths(inputs.retirementStartAge);
    const duration = getMonthsBetweenAges(inputs.retirementStartAge, inputs.retirementEndAge);
    const rows = Array.from({ length: Math.ceil(duration / 12) + 1 }, (_, i) => ({
        month: Math.min(i * 12, duration), balances: new Float64Array(iterations), depleted: 0
    }));
    return {
        add({ history, _accumResult, balanceAtRetirement }, index) {
            let depleted = balanceAtRetirement <= 0;
            rows[0].balances[index] = balanceAtRetirement;
            if (depleted) rows[0].depleted++;
            let next = 1;
            for (let j = _accumResult.history.length; j < history.length; j++) {
                const { month, balance } = history[j];
                depleted ||= balance <= 0;
                if (month - _accumResult.lastMonthIndex !== rows[next].month) continue;
                rows[next].balances[index] = balance;
                if (depleted) rows[next].depleted++;
                next++;
            }
        },
        summarize() {
            return rows.map(({ month, balances, depleted }) => {
                balances.sort();
                return {
                    age: (start + month) / 12,
                    p10: percentileOfSorted(balances, 0.1),
                    p25: percentileOfSorted(balances, 0.25),
                    p50: percentileOfSorted(balances, 0.5),
                    p75: percentileOfSorted(balances, 0.75),
                    p90: percentileOfSorted(balances, 0.9),
                    depletedPct: 100 * depleted / iterations
                };
            });
        }
    };
}

/**
 * Runs `iterations` randomized projections through the real calculation pipeline
 * (life events, buckets, tax, pension sources, active crash scenario).
 * `inputs` should already be prepared with `prepareMonteCarloInputs`.
 *
 * Returns compact path summaries and a replay function for retrieving a full projection.
 */
export function runMonteCarloPaths(inputs, { iterations = MONTE_CARLO_ITERATIONS, seed = MONTE_CARLO_SEED, onProgress, collectFan = false, onPath } = {}) {
    // Validates inputs (throws on invalid) and provides deterministic NI context fields
    const baseResult = calculateRetirementProjection(inputs);

    const now = new Date();
    const years = getSimulationYears(inputs, now.getFullYear(), now.getMonth() + 1);

    const meanReturn = parseFloat(inputs.annualReturnRate) || 0;
    const volatility = estimateVolatility(meanReturn);
    const useBuckets = Boolean(inputs.enableBuckets);
    const safeMean = parseFloat(inputs.bucketSafeRate) || 0;
    const surplusMean = parseFloat(inputs.bucketSurplusRate) || 0;
    const safeVolatility = estimateVolatility(safeMean);
    const surplusVolatility = estimateVolatility(surplusMean);

    const rand = createSeededRandom(seed);
    const fastOpts = { skipValidation: true, skipNI: true };
    const results = [];
    const fan = collectFan ? createBalanceFan(inputs, iterations) : null;

    const projectPath = (random) => {
        const variableRates = {};
        const safeVariableRates = {};
        const surplusVariableRates = {};
        for (const year of years) {
            const zMarket = sampleStandardNormal(random);
            variableRates[year] = sampleAnnualReturn(meanReturn, volatility, zMarket);
            if (useBuckets) {
                const zSafe = sampleStandardNormal(random);
                safeVariableRates[year] = sampleAnnualReturn(safeMean, safeVolatility, zSafe);
                surplusVariableRates[year] = sampleAnnualReturn(surplusMean, surplusVolatility, zMarket);
            }
        }

        const simInputs = {
            ...inputs,
            variableRatesEnabled: true,
            variableRates,
            ...(useBuckets ? { safeVariableRates, surplusVariableRates } : {}),
        };
        return calculateRetirementProjection(simInputs, null, fastOpts);
    };

    const interval = Math.max(1, Math.ceil(iterations / 10));
    for (let i = 0; i < iterations; i++) {
        const checkpoint = rand.checkpoint();
        const path = projectPath(rand);
        onPath?.(path);
        fan?.add(path, i);
        const { balanceAtEnd, ranOutAtAge, hasRetirementFundingShortfall, retirementIncomeCoverage } = path;
        results.push({ checkpoint, balanceAtEnd, ranOutAtAge, hasRetirementFundingShortfall, retirementIncomeCoverage });
        if (onProgress && (i + 1) % interval === 0 && i + 1 < iterations) {
            onProgress(Math.floor((i + 1) * 100 / iterations));
        }
    }

    return { baseResult, results, balanceFan: fan?.summarize(), replay: path => projectPath(createSeededRandom(path.checkpoint)) };
}

const percentileOfSorted = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];

/** Aggregate statistics over Monte Carlo results. */
export function summarizeMonteCarloResults(results, baseResult = null) {
    const n = results.length;
    if (n === 0) return null;
    const ends = results.map(r => r?.balanceAtEnd ?? 0).sort((a, b) => a - b);
    const funded = results.filter(isPlanFunded).length;
    const hasIncomeTarget = baseResult ? Boolean(baseResult.retirementIncomeCoverage) : results.some(r => r?.retirementIncomeCoverage);
    const incomeTrials = results.filter(r => r?.retirementIncomeCoverage).length;
    const incomeCovered = results.filter(coversRetirementIncomeTarget).length;
    return {
        iterations: n,
        successCount: funded,
        successRatePct: Math.round((funded / n) * 100),
        incomeTargetCoverageRatePct: hasIncomeTarget && incomeTrials > 0
            ? Math.round((incomeCovered / incomeTrials) * 100)
            : null,
        minBalance: ends[0],
        p10Balance: percentileOfSorted(ends, 0.1),
        p25Balance: percentileOfSorted(ends, 0.25),
        medianBalance: percentileOfSorted(ends, 0.5),
        p75Balance: percentileOfSorted(ends, 0.75),
        maxBalance: ends[n - 1],
    };
}
