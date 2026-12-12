import { SIMULATION_TYPES } from '../constants';
import { calculateRetirementProjection } from './calculator';
import { MONTE_CARLO_ITERATIONS, prepareMonteCarloInputs, runMonteCarloPaths, summarizeMonteCarloResults } from './monteCarlo.js';

export { MONTE_CARLO_SEED } from './monteCarlo.js';

export { SIMULATION_TYPES };

const shiftRatesMap = (rates, delta, floor = -Infinity, ceiling = Infinity) => {
    if (!rates || typeof rates !== 'object') return rates;
    const shifted = {};
    for (const [year, val] of Object.entries(rates)) {
        const parsed = parseFloat(val);
        if (!isNaN(parsed)) shifted[year] = Math.min(ceiling, Math.max(floor, parsed + delta));
    }
    return shifted;
};

export function calculateSimulation(inputs, type, onProgress) {
    // Resolve on the original assumptions once. Each path tests that same spending
    // plan, so adverse returns can cause a shortfall rather than lower its target.
    const baseInputs = prepareMonteCarloInputs(inputs);
    const assumptions = plan => ({
        type,
        annualReturnRate: plan.annualReturnRate,
        bucketSafeRate: plan.bucketSafeRate,
        bucketSurplusRate: plan.bucketSurplusRate,
        resolvedTarget: baseInputs.targetEndBalance === '' && parseFloat(inputs.targetEndBalance) >= 0
            ? baseInputs.monthlyNetIncomeDesired : null,
    });

    if (type === SIMULATION_TYPES.CONSERVATIVE) {
        const delta = -2;
        const minimumRate = -100;
        const lowerRate = (rate) => Math.max(minimumRate, (parseFloat(rate) || 0) + delta);
        const conservativeInputs = {
            ...baseInputs,
            annualReturnRate: lowerRate(baseInputs.annualReturnRate),
        };
        if (baseInputs.variableRatesEnabled) {
            conservativeInputs.variableRates = shiftRatesMap(baseInputs.variableRates, delta, minimumRate);
        }
        if (baseInputs.enableBuckets) {
            conservativeInputs.bucketSafeRate = lowerRate(baseInputs.bucketSafeRate);
            conservativeInputs.bucketSurplusRate = lowerRate(baseInputs.bucketSurplusRate);
            if (baseInputs.variableRatesEnabled) {
                conservativeInputs.safeVariableRates = shiftRatesMap(baseInputs.safeVariableRates, delta, minimumRate);
                conservativeInputs.surplusVariableRates = shiftRatesMap(baseInputs.surplusVariableRates, delta, minimumRate);
            }
        }
        const result = calculateRetirementProjection(conservativeInputs);
        result.simulationAssumptions = assumptions(conservativeInputs);
        result.source = 'simulation';
        return result;
    }

    if (type === SIMULATION_TYPES.OPTIMISTIC) {
        const optimisticInputs = {
            ...baseInputs,
            annualReturnRate: Math.min(100, baseInputs.annualReturnRate + 1.5),
        };
        if (baseInputs.variableRatesEnabled) {
            optimisticInputs.variableRates = shiftRatesMap(baseInputs.variableRates, 1.5, -Infinity, 100);
        }
        if (baseInputs.enableBuckets) {
            optimisticInputs.bucketSafeRate = Math.min(100, (parseFloat(baseInputs.bucketSafeRate) || 0) + 1.5);
            optimisticInputs.bucketSurplusRate = Math.min(100, (parseFloat(baseInputs.bucketSurplusRate) || 0) + 1.5);
            if (baseInputs.variableRatesEnabled) {
                optimisticInputs.safeVariableRates = shiftRatesMap(baseInputs.safeVariableRates, 1.5, -Infinity, 100);
                optimisticInputs.surplusVariableRates = shiftRatesMap(baseInputs.surplusVariableRates, 1.5, -Infinity, 100);
            }
        }
        const result = calculateRetirementProjection(optimisticInputs);
        result.simulationAssumptions = assumptions(optimisticInputs);
        result.source = 'simulation';
        return result;
    }

    if (type === SIMULATION_TYPES.MONTE_CARLO) {
        const iterations = MONTE_CARLO_ITERATIONS;
        // Shared engine (utils/monteCarlo.js) — same sampling as the summary success rate
        const { baseResult, results, replay, balanceFan } = runMonteCarloPaths(baseInputs, { iterations, onProgress, collectFan: true });
        const stats = summarizeMonteCarloResults(results, baseResult);

        // Sort results by ending balance (breaking 0-balance ties by survival age) to pick the median path
        results.sort((a, b) => {
            if (a.balanceAtEnd !== b.balanceAtEnd) return a.balanceAtEnd - b.balanceAtEnd;
            return (a.ranOutAtAge ?? Infinity) - (b.ranOutAtAge ?? Infinity);
        });
        const median = replay(results[Math.floor(iterations * 0.5)]);

        // Merge median simulation results consistently: prefer all median-path metrics
        // (including drawdown, forcedLossSales, refillTax, accumulation breakdown) while
        // keeping deterministic NI context fields (which MC skips via skipNI: true).
        return {
            ...baseResult,
            ...median,
            history: Array.isArray(median.history) && median.history.length > 0 ? median.history : baseResult.history,
            incomeAtNIStart: baseResult.incomeAtNIStart,
            niThreshold: baseResult.niThreshold,
            pvOfDeficit: Math.max(0, median.pvOfDeficit ?? baseResult.pvOfDeficit),
            balanceFan,
            simulationRange: {
                p25Balance: stats.p25Balance,
                p75Balance: stats.p75Balance,
                minBalance: stats.minBalance,
                maxBalance: stats.maxBalance
            },
            simulationFundingRatePct: stats.successRatePct,
            simulationIncomeTargetCoverageRatePct: stats.incomeTargetCoverageRatePct,
            isMonteCarlo: true,
            simulationAssumptions: { ...assumptions(baseInputs), iterations },
            source: 'simulation'
        };
    }

    const result = calculateRetirementProjection(baseInputs);
    result.source = 'simulation';
    return result;
}
