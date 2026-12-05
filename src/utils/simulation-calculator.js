import { calculateRetirementProjection } from './calculator';
import { coversRetirementIncomeTarget, getCalendarYearForMonth, isPlanFunded } from './calculators/helpers';
import { getMonthsBetweenAges } from './dateUtils';
import { applyResolvedWithdrawalTarget, findMonthlyWithdrawalForTargetEndBalance } from './calculators/goalSeek.js';

export const SIMULATION_TYPES = {
    MONTE_CARLO: 'monte_carlo',
    CONSERVATIVE: 'conservative',
    OPTIMISTIC: 'optimistic'
};

// Helper to generate normally distributed random numbers (Box-Muller transform)
function randn_bm() {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

/**
 * Estimates realistic volatility from the expected return rate.
 * Low returns (bonds/cash) → minimal volatility, higher returns (equities) → proportionally higher.
 */
function estimateVolatility(meanReturn) {
    const rate = Math.abs(meanReturn);
    if (rate <= 3) return Math.max(0.5, rate * 0.5); // Bonds: 4% return → 2% vol
    return 1.5 + (rate - 3) * 1.5;                   // Equities: 6%→6%, 8%→9%, 10%→12%
}

/**
 * Generates an array of yearly returns using log-normal sampling so the median
 * geometric CAGR matches `meanReturn` without arithmetic volatility-drag bias.
 */
function generateYearlyReturns(meanReturn, volatility, years) {
    const returns = [];
    const mu = meanReturn / 100;
    const sigma = volatility / 100;
    const useLogNormal = 1 + mu > 0.01 && sigma > 0;
    const logMean = useLogNormal ? Math.log(1 + mu) : 0;

    for (let i = 0; i < years; i++) {
        const z = randn_bm();
        const rawReturn = useLogNormal
            ? (Math.exp(logMean + sigma * z) - 1) * 100
            : meanReturn + z * volatility;
        // Wide realistic equity bounds that preserve tail symmetry around typical returns
        const yearReturn = Math.max(-55, Math.min(75, rawReturn));
        returns.push(yearReturn);
    }
    return returns;
}

const shiftRatesMap = (rates, delta, floor = -Infinity, ceiling = Infinity) => {
    if (!rates || typeof rates !== 'object') return rates;
    const shifted = {};
    for (const [year, val] of Object.entries(rates)) {
        const parsed = parseFloat(val);
        if (!isNaN(parsed)) shifted[year] = Math.min(ceiling, Math.max(floor, parsed + delta));
    }
    return shifted;
};

export function calculateSimulation(inputs, type) {
    // Resolve on the original assumptions once. Each path tests that same spending
    // plan, so adverse returns can cause a shortfall rather than lower its target.
    const withdrawalTarget = findMonthlyWithdrawalForTargetEndBalance(inputs, inputs.targetEndBalance);
    const baseInputs = {
        ...applyResolvedWithdrawalTarget(inputs, withdrawalTarget),
        annualReturnRate: parseFloat(inputs.annualReturnRate) || 0
    };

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
        result.source = 'simulation';
        return result;
    }

    if (type === SIMULATION_TYPES.MONTE_CARLO) {
        const iterations = 500;
        const results = [];
        const meanReturn = baseInputs.annualReturnRate;
        const volatility = estimateVolatility(meanReturn);

        // Bucket-specific parameters
        const useBuckets = baseInputs.enableBuckets;
        const safeMeanReturn = parseFloat(baseInputs.bucketSafeRate) || 0;
        const surplusMeanReturn = parseFloat(baseInputs.bucketSurplusRate) || 0;
        const safeVolatility = estimateVolatility(safeMeanReturn);
        const surplusVolatility = estimateVolatility(surplusMeanReturn);

        const currentAge = parseFloat(inputs.currentAge);
        const retirementStartAge = parseFloat(inputs.retirementStartAge);
        const retirementEndAge = parseFloat(inputs.retirementEndAge);
        const monthsToRetirement = getMonthsBetweenAges(currentAge, retirementStartAge);
        const monthsInRetirement = getMonthsBetweenAges(retirementStartAge, retirementEndAge);
        const startYear = new Date().getFullYear();
        const startMonth = new Date().getMonth() + 1;
        const uniqueYearsForRange = (fromMonth, toMonth) => {
            const years = [];
            const seen = new Set();
            for (let m = fromMonth; m <= toMonth; m++) {
                const year = getCalendarYearForMonth(m, startYear, startMonth);
                if (!seen.has(year)) {
                    seen.add(year);
                    years.push(year);
                }
            }
            return years;
        };
        const accumulationYears = uniqueYearsForRange(1, monthsToRetirement);
        const retirementYears = uniqueYearsForRange(monthsToRetirement + 1, monthsToRetirement + monthsInRetirement);

        // Run the standard calculation once up-front to validate inputs and build the base structure
        const baseResult = calculateRetirementProjection(baseInputs);
        const fastOpts = { skipValidation: true, skipNI: true };

        for (let i = 0; i < iterations; i++) {
            // Generate year-by-year returns for accumulation and retirement phases
            const accumReturns = generateYearlyReturns(meanReturn, volatility, accumulationYears.length);
            const yearlyReturns = generateYearlyReturns(meanReturn, volatility, retirementYears.length);

            // Convert random returns to variableRates format (calendar-year keyed)
            const simVariableRates = {};
            accumulationYears.forEach((year, idx) => {
                simVariableRates[year] = accumReturns[idx];
            });
            retirementYears.forEach((year, idx) => {
                simVariableRates[year] = yearlyReturns[idx];
            });

            const simInputs = {
                ...baseInputs,
                variableRatesEnabled: true,
                variableRates: simVariableRates
            };

            // When buckets are enabled, also randomize bucket-specific rates
            // Without this, decumulation uses fixed safe/surplus rates and all iterations are identical
            if (useBuckets) {
                const safeReturns = generateYearlyReturns(safeMeanReturn, safeVolatility, retirementYears.length);
                const surplusReturns = generateYearlyReturns(surplusMeanReturn, surplusVolatility, retirementYears.length);

                const simSafeRates = {};
                const simSurplusRates = {};
                retirementYears.forEach((year, idx) => {
                    simSafeRates[year] = safeReturns[idx];
                    simSurplusRates[year] = surplusReturns[idx];
                });

                simInputs.safeVariableRates = simSafeRates;
                simInputs.surplusVariableRates = simSurplusRates;
            }

            // Run through the real pipeline with randomized rates
            // This accounts for life events, bucket strategy, realistic tax, and pension sources
            const simResult = calculateRetirementProjection(simInputs, null, fastOpts);
            results.push(simResult);
        }

        // Sort results by ending balance (breaking 0-balance ties by survival age) to find percentiles
        results.sort((a, b) => {
            if (a.balanceAtEnd !== b.balanceAtEnd) return a.balanceAtEnd - b.balanceAtEnd;
            return (a.ranOutAtAge ?? Infinity) - (b.ranOutAtAge ?? Infinity);
        });

        const p25 = results[Math.floor(iterations * 0.25)];
        const median = results[Math.floor(iterations * 0.5)];
        const p75 = results[Math.floor(iterations * 0.75)];

        // Merge median simulation results consistently: prefer all median-path metrics
        // (including drawdown, forcedLossSales, refillTax, accumulation breakdown) while
        // keeping deterministic NI context fields (which MC skips via skipNI: true).
        const sanitizedMedian = {
            ...baseResult,
            ...median,
            history: Array.isArray(median.history) && median.history.length > 0 ? median.history : baseResult.history,
            incomeAtNIStart: baseResult.incomeAtNIStart,
            niThreshold: baseResult.niThreshold,
            pvOfDeficit: Math.max(0, median.pvOfDeficit ?? baseResult.pvOfDeficit),
            simulationRange: {
                p25Balance: p25.balanceAtEnd,
                p75Balance: p75.balanceAtEnd,
                minBalance: results[0].balanceAtEnd,
                maxBalance: results[iterations - 1].balanceAtEnd
            },
            simulationFundingRatePct: Math.round(results.filter(isPlanFunded).length / iterations * 100),
            simulationIncomeTargetCoverageRatePct: baseResult.retirementIncomeCoverage
                ? Math.round(results.filter(coversRetirementIncomeTarget).length / iterations * 100)
                : null,
            isMonteCarlo: true,
            source: 'simulation'
        };
        return sanitizedMedian;
    }

    const result = calculateRetirementProjection(baseInputs);
    result.source = 'simulation';
    return result;
}
