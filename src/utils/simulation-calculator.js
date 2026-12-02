import { calculateRetirementProjection } from './calculator';
import { getCalendarYearForMonth } from './calculators/helpers';
import { getMonthsBetweenAges } from './dateUtils';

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
 * Generates an array of yearly returns with random variance
 */
function generateYearlyReturns(meanReturn, volatility, years) {
    const returns = [];
    for (let i = 0; i < years; i++) {
        const randomVariation = randn_bm() * volatility;
        // Clamp returns between -30% and +50% for realism
        const yearReturn = Math.max(-30, Math.min(50, meanReturn + randomVariation));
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
    const baseInputs = {
        ...inputs,
        annualReturnRate: parseFloat(inputs.annualReturnRate) || 0
    };

    if (type === SIMULATION_TYPES.CONSERVATIVE) {
        const conservativeInputs = {
            ...baseInputs,
            annualReturnRate: Math.max(0, baseInputs.annualReturnRate - 2),
        };
        if (baseInputs.variableRatesEnabled) {
            conservativeInputs.variableRates = shiftRatesMap(baseInputs.variableRates, -2, -99);
        }
        if (baseInputs.enableBuckets) {
            conservativeInputs.bucketSafeRate = Math.max(0, (parseFloat(baseInputs.bucketSafeRate) || 0) - 2);
            conservativeInputs.bucketSurplusRate = Math.max(0, (parseFloat(baseInputs.bucketSurplusRate) || 0) - 2);
            if (baseInputs.variableRatesEnabled) {
                conservativeInputs.safeVariableRates = shiftRatesMap(baseInputs.safeVariableRates, -2, -99);
                conservativeInputs.surplusVariableRates = shiftRatesMap(baseInputs.surplusVariableRates, -2, -99);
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

        // Merge median simulation results consistently (history, surplus, withdrawals, tax)
        const sanitizedMedian = {
            ...baseResult,
            history: Array.isArray(median.history) && median.history.length > 0 ? median.history : baseResult.history,
            balanceAtEnd: median.balanceAtEnd,
            balanceAtRetirement: median.balanceAtRetirement,
            ranOutAtAge: median.ranOutAtAge,
            surplus: median.surplus ?? baseResult.surplus,
            requiredCapitalAtRetirement: median.requiredCapitalAtRetirement ?? baseResult.requiredCapitalAtRetirement,
            maxSustainableNetWithdrawal: median.maxSustainableNetWithdrawal ?? baseResult.maxSustainableNetWithdrawal,
            initialGrossWithdrawal: median.initialGrossWithdrawal,
            initialNetWithdrawal: median.initialNetWithdrawal,
            averageGrossWithdrawal: median.averageGrossWithdrawal ?? baseResult.averageGrossWithdrawal,
            averageNetWithdrawal: median.averageNetWithdrawal ?? baseResult.averageNetWithdrawal,
            totalTaxPaid: median.totalTaxPaid ?? baseResult.totalTaxPaid,
            pvOfDeficit: Math.max(0, median.pvOfDeficit ?? baseResult.pvOfDeficit),
            simulationRange: {
                p25Balance: p25.balanceAtEnd,
                p75Balance: p75.balanceAtEnd,
                minBalance: results[0].balanceAtEnd,
                maxBalance: results[iterations - 1].balanceAtEnd
            },
            isMonteCarlo: true,
            source: 'simulation'
        };
        return sanitizedMedian;
    }

    const result = calculateRetirementProjection(baseInputs);
    result.source = 'simulation';
    return result;
}
