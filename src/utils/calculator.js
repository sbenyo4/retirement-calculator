

import { validateInputs } from './calculators/validators.js';
import { calculateAccumulation } from './calculators/accumulation.js';
import { calculateDecumulation } from './calculators/decumulation.js';
import { calculateStatistics } from './calculators/statistics.js';
import { getCalendarYearForMonth, isLifeEventPast } from './calculators/helpers.js';
import { buildProjectedPensionLumpSums, calculateIncomeAtAge, calculateNationalInsurance, resolveContributionYears } from './pensionCalculator.js';
import { EVENT_TYPES } from '../constants.js';
import { mergeScenarioIntoRates } from './scenarioUtils.js';
import { translations } from './translations.js';
import { getMonthsBetweenAges } from './dateUtils.js';
import { findRequiredCapital } from './calculators/requiredCapital.js';
import { WITHDRAWAL_STRATEGIES } from '../constants.js';

/**
 * Input keys that must never be coerced to numbers (strings, flags, structured data,
 * or values where '' / null carry meaning such as targetEndBalance and bucketSafeTaxRate).
 */
const PASSTHROUGH_INPUT_KEYS = new Set([
    'variableRates', 'variableRatesEnabled', 'lifeEvents', 'enableBuckets', 'bucketSafeAmount',
    'bucketSafeTaxRate', 'bucketSafeTaxMode', 'bucketSafeDrawMode', 'bucketSafeWeakOrder',
    'bucketSafeRefill', 'bucketSafeRefillTaxable', 'withdrawalStrategy', 'safeVariableRates',
    'surplusVariableRates', 'targetEndBalance', 'fourPercentMode', 'autoDisablePastEvents', 'language',
    'additionalYearlyIncome', 'yearlyIncomeOverrides', 'capeRatio', 'scenarioEnabled', 'scenario',
    'pensionIncomeSources', 'includePensionInProjection', 'familyStatus', 'pensionInterestRate',
    'pensionOfficialRetirementAge', 'pensionForm161d', 'manualAge', 'birthdate', 'fiscalParameters',
]);

/**
 * Calculates the future value and required capital for retirement.
 * This is now an orchestrator that delegates to specific calculator modules.
 * 
 * @param {Object} inputs - User inputs
 * @param {Function} t - Translation function (optional)
 * @returns {Object} result
 * @throws {Error} If inputs are invalid
 */
export function calculateRetirementProjection(inputs, t = null, options = null) {
    // 1. Validation (can be skipped on trusted inner-loop bisection / sweep probes)
    if (!options?.skipValidation) {
        const validationErrors = validateInputs(inputs, t);
        if (validationErrors.length > 0) {
            const lang = inputs.language || 'en';
            const dict = translations[lang] || translations['en'];
            const invalidInputsLabel = t ? t('validationInvalidInputs') : (dict['validationInvalidInputs'] || 'Invalid inputs:');
            const errorMessage = invalidInputsLabel + '\n' + validationErrors.map(e => `  • ${e}`).join('\n');
            // Don't log here - callers handle errors via try-catch and display to user as appropriate
            throw new Error(errorMessage);
        }
    }

    // Parse Inputs safely: numeric fields are coerced to numbers; structured values
    // (objects, arrays, booleans, null) and known string/flag fields pass through untouched.
    const parsedInputs = Object.fromEntries(
        Object.entries(inputs).map(([k, v]) => {
            if (PASSTHROUGH_INPUT_KEYS.has(k)) return [k, v];
            if (v === null || typeof v === 'object' || typeof v === 'boolean') return [k, v];
            return [k, parseFloat(v) || 0];
        })
    );
    // Ensure array and filter only active events (LifeEventsManager uses 'enabled' property)
    const autoDisablePastEvents = parsedInputs.autoDisablePastEvents !== false;
    parsedInputs.lifeEvents = (parsedInputs.lifeEvents || []).filter(event => {
        if (event.enabled === false) return false;
        if (autoDisablePastEvents && isLifeEventPast(event)) return false;
        return true;
    });

    // Pension lump sums (capital / provident / study funds, Form 161d commutation from the pension fund)
    // enter the portfolio as one-time income when pension sources are included in the projection.
    // The monthly annuities are handled separately in decumulation (buildProjectedPensionSchedule).
    if (parsedInputs.includePensionInProjection) {
        const lumpSumNow = new Date();
        const currentAgeForLumpSums = parseFloat(parsedInputs.currentAge) || 0;
        buildProjectedPensionLumpSums(parsedInputs).forEach((lump) => {
            const monthsFromNow = getMonthsBetweenAges(currentAgeForLumpSums, lump.age);
            // Lump sums dated in the past are assumed to be part of current savings already
            if (monthsFromNow === null || monthsFromNow < 0) return;
            const date = new Date(lumpSumNow.getFullYear(), lumpSumNow.getMonth() + monthsFromNow, 1);
            parsedInputs.lifeEvents.push({
                id: `pension_lump_${lump.id}`,
                type: EVENT_TYPES.ONE_TIME_INCOME,
                amount: lump.amount,
                startDate: { year: date.getFullYear(), month: date.getMonth() + 1 },
                enabled: true,
                isPensionLumpSum: true,
                description: lump.label,
            });
        });
    }

    const {
        currentAge,
        retirementStartAge,
        retirementEndAge,
        currentSavings,
        monthlyContribution,
        annualReturnRate,
        taxRate,
        monthlyNetIncomeDesired,
        inflationRate = 0
    } = parsedInputs;

    // Adjust all return rates for inflation using the exact Fisher real-return formula.
    // Spending inputs stay in today's purchasing power; inflation is reflected by lowering returns.
    const toRealAnnualRate = (nominalRate, inflation) => (
        ((1 + (nominalRate || 0) / 100) / (1 + (inflation || 0) / 100) - 1) * 100
    );
    const realReturnRate = toRealAnnualRate(annualReturnRate, inflationRate);
    const realBucketSafeRate = toRealAnnualRate(parsedInputs.bucketSafeRate || 0, inflationRate);
    const realBucketSurplusRate = toRealAnnualRate(parsedInputs.bucketSurplusRate || 0, inflationRate);

    // Adjust variable rates for inflation
    const adjustVariableRates = (rates) => {
        if (!rates || typeof rates !== 'object') return rates;
        const adjusted = {};
        for (const [year, rate] of Object.entries(rates)) {
            const parsed = parseFloat(rate);
            // Non-numeric entries are left out; downstream NaN guards fall back to the default rate
            if (!isNaN(parsed)) adjusted[year] = toRealAnnualRate(parsed, inflationRate);
        }
        return adjusted;
    };

    // Merge scenario rates on top of variable rates (both nominal, before inflation adjustment).
    // Gate base maps on variableRatesEnabled so disabled per-year rates never silently reactivate during a crash scenario.
    const baseVarRates = inputs.variableRatesEnabled ? inputs.variableRates : {};
    const baseSafeVarRates = inputs.variableRatesEnabled ? inputs.safeVariableRates : {};
    const baseSurplusVarRates = inputs.variableRatesEnabled ? inputs.surplusVariableRates : {};

    const variableRatesWithScenario = mergeScenarioIntoRates(
        baseVarRates, inputs.scenario, inputs.scenarioEnabled, annualReturnRate
    );
    // When scenario is active, implicitly enable variable rates even if the toggle is off,
    // so getMonthlyRateForMonth will use the merged map for scenario years.
    const effectiveVariableRatesEnabled = inputs.variableRatesEnabled ||
        (inputs.scenarioEnabled && Object.keys(variableRatesWithScenario).length > 0);

    // Merge scenario into bucket rate maps only when the user opted in via affectsSafeBucket.
    // Default: safe bucket is shielded from the crash (bonds/cash less correlated to equities).
    const scenarioAffectsSafe = inputs.scenarioEnabled && inputs.scenario?.affectsSafeBucket;
    const safeVariableRatesWithScenario = mergeScenarioIntoRates(
        baseSafeVarRates, inputs.scenario, scenarioAffectsSafe,
        parsedInputs.bucketSafeRate
    );
    const surplusVariableRatesWithScenario = mergeScenarioIntoRates(
        baseSurplusVarRates, inputs.scenario, inputs.scenarioEnabled,
        parsedInputs.bucketSurplusRate
    );

    const realVariableRates = inflationRate ? adjustVariableRates(variableRatesWithScenario) : variableRatesWithScenario;
    const realSafeVariableRates = inflationRate ? adjustVariableRates(safeVariableRatesWithScenario) : safeVariableRatesWithScenario;
    const realSurplusVariableRates = inflationRate ? adjustVariableRates(surplusVariableRatesWithScenario) : surplusVariableRatesWithScenario;

    const now = new Date();
    const startYear = now.getFullYear();
    const startMonth = now.getMonth() + 1;

    // 2. Accumulation Phase (Phase 1) — reuse precomputed accumulation when provided
    const accumResult = options?.precomputedAccum || calculateAccumulation({
        currentAge,
        retirementStartAge,
        currentSavings,
        taxExemptSavings: parsedInputs.taxExemptSavings || 0,
        monthlyContribution,
        annualReturnRate: realReturnRate,
        variableRates: realVariableRates,
        variableRatesEnabled: effectiveVariableRatesEnabled,
        lifeEvents: parsedInputs.lifeEvents,
        startYear,
        startMonth
    });

    const { balanceAtRetirement, totalPrincipal, taxExemptBalanceAtRetirement = 0, history: accumHistory, lastMonthIndex } = accumResult;
    const taxExemptRatio = balanceAtRetirement > 0
        ? Math.min(1, Math.max(0, taxExemptBalanceAtRetirement / balanceAtRetirement))
        : 0;
    const effectiveTaxRateDecimal = (taxRate / 100) * (1 - taxExemptRatio);
    const parsedSafeTax = (parsedInputs.bucketSafeTaxRate !== null && parsedInputs.bucketSafeTaxRate !== undefined && parsedInputs.bucketSafeTaxRate !== '')
        ? parseFloat(parsedInputs.bucketSafeTaxRate)
        : NaN;
    const safeTaxRateDecimal = !isNaN(parsedSafeTax)
        ? Math.min(1, Math.max(0, parsedSafeTax / 100))
        : effectiveTaxRateDecimal;
    const safeTaxMode = parsedInputs.bucketSafeTaxMode === 'nominal' ? 'nominal' : 'real';

    const monthsToRetirement = getMonthsBetweenAges(currentAge, retirementStartAge);
    const monthsInRetirement = getMonthsBetweenAges(retirementStartAge, retirementEndAge);

    const yearlyIncomeOverrides = parsedInputs.yearlyIncomeOverrides && typeof parsedInputs.yearlyIncomeOverrides === 'object'
        ? parsedInputs.yearlyIncomeOverrides
        : {};
    const averageMonthlyNetIncomeDesired = (() => {
        if (!yearlyIncomeOverrides || Object.keys(yearlyIncomeOverrides).length === 0 || monthsInRetirement <= 0) {
            return monthlyNetIncomeDesired;
        }
        let total = 0;
        for (let i = 1; i <= monthsInRetirement; i++) {
            const monthIndex = lastMonthIndex + i;
            const year = getCalendarYearForMonth(monthIndex, startYear, startMonth);
            const override = parseFloat(yearlyIncomeOverrides[year]);
            total += (!isNaN(override) && override > 0) ? override : monthlyNetIncomeDesired;
        }
        return total / monthsInRetirement;
    })();

    // Build adjusted inputs for decumulation with real rates
    const realInputs = {
        ...parsedInputs,
        variableRatesEnabled: effectiveVariableRatesEnabled,
        bucketSafeRate: realBucketSafeRate,
        bucketSurplusRate: realBucketSurplusRate,
        variableRates: realVariableRates,
        safeVariableRates: realSafeVariableRates,
        surplusVariableRates: realSurplusVariableRates
    };

    const decumParams = {
        startMonthIndex: lastMonthIndex,
        monthsInRetirement,
        balanceAtRetirement,
        totalPrincipal,
        currentAge,
        retirementStartAge,
        inputs: realInputs,
        annualReturnRate: realReturnRate,
        taxRateDecimal: effectiveTaxRateDecimal,
        safeTaxRateDecimal,
        safeTaxMode,
        inflationRate,
        startYear,
        startMonth,
        parameters: inputs.fiscalParameters || null // Pass dynamic parameters
    };
    const decumResult = calculateDecumulation(decumParams, t);

    // Required capital = the smallest balance at retirement that funds the desired spending
    // (fixed withdrawals of the target income) through the end age, found by running the real
    // simulation. The same cost-basis share and bucket settings as the actual plan are kept.
    // Skipped on fast inner-loop probes (skipNI), which use only the end balance / funding status.
    let requiredCapitalAtRetirement = decumResult.requiredCapitalPV;
    const searchRequiredCapital = options?.skipRequiredCapitalSearch !== undefined
        ? !options.skipRequiredCapitalSearch
        : !options?.skipNI;
    if (searchRequiredCapital && monthsInRetirement > 0) {
        const principalShare = balanceAtRetirement > 0 ? Math.max(0, totalPrincipal / balanceAtRetirement) : 1;
        const fixedInputs = { ...realInputs, withdrawalStrategy: WITHDRAWAL_STRATEGIES.FIXED };
        const exact = findRequiredCapital(
            (balance) => calculateDecumulation({
                ...decumParams,
                inputs: fixedInputs,
                balanceAtRetirement: balance,
                totalPrincipal: balance * principalShare,
            }, t),
            decumResult.requiredCapitalPV
        );
        if (exact !== null) requiredCapitalAtRetirement = exact;
    }

    // Determine effective rate for post-retirement (Used for Perpetuity Calc)
    // If buckets are enabled, the 'Safe Bucket Rate' is the assumption for living off interest (Perpetuity)
    const retirementAnnualReturnRate = parsedInputs.enableBuckets
        ? realBucketSafeRate
        : realReturnRate;

    // When variable rates are enabled, derive the effective average rate for each phase.
    // This makes perpetuity and max-sustainable-withdrawal statistics consistent with the
    // simulation — especially when step mode sets all retirement years to a single target rate.
    let effectiveAccumRate = realReturnRate;
    let effectiveRetirementRate = retirementAnnualReturnRate;
    if (effectiveVariableRatesEnabled && realVariableRates) {
        const averageMonthlyMappedRate = (fromMonth, toMonth, fallbackRate) => {
            let cumFactor = 1;
            let count = 0;
            for (let m = fromMonth; m <= toMonth; m++) {
                const year = getCalendarYearForMonth(m, startYear, startMonth);
                const r = parseFloat(realVariableRates[year]);
                const annualR = !isNaN(r) ? r : fallbackRate;
                const monthlyR = Math.pow(1 + Math.max(-99.99, annualR) / 100, 1 / 12) - 1;
                cumFactor *= (1 + monthlyR);
                count++;
            }
            return count > 0 && cumFactor > 0
                ? (Math.pow(cumFactor, 12 / count) - 1) * 100
                : fallbackRate;
        };

        effectiveAccumRate = averageMonthlyMappedRate(1, lastMonthIndex, realReturnRate);

        // Don't override bucket perpetuity rate — that's governed by the safe-bucket rate
        if (!parsedInputs.enableBuckets) {
            effectiveRetirementRate = averageMonthlyMappedRate(
                lastMonthIndex + 1,
                lastMonthIndex + Math.floor(monthsInRetirement),
                retirementAnnualReturnRate
            );
        }
    }

    // Interest-only capital at the WEIGHTED return of both buckets (shown alongside the conservative
    // safe-rate figure): each bucket's share at retirement earns its own average rate, taxed at its own rate.
    let requiredCapitalForPerpetuityWeighted = null;
    if (parsedInputs.enableBuckets && balanceAtRetirement > 0 && monthsInRetirement > 0) {
        const fromMonth = lastMonthIndex + 1;
        const toMonth = lastMonthIndex + Math.floor(monthsInRetirement);
        const avgRate = (fallback, map) => {
            if (!effectiveVariableRatesEnabled || !map || Object.keys(map).length === 0) return fallback;
            let cumFactor = 1;
            let count = 0;
            for (let m = fromMonth; m <= toMonth; m++) {
                const r = parseFloat(map[getCalendarYearForMonth(m, startYear, startMonth)]);
                cumFactor *= Math.pow(1 + Math.max(-99.99, !isNaN(r) ? r : fallback) / 100, 1 / 12);
                count++;
            }
            return count > 0 && cumFactor > 0 ? (Math.pow(cumFactor, 12 / count) - 1) * 100 : fallback;
        };
        const netMonthlyYield = (annualPct, taxDecimal) => {
            const monthly = Math.pow(1 + Math.max(-99.99, annualPct) / 100, 1 / 12) - 1;
            return monthly > 0 ? monthly * (1 - taxDecimal) : monthly;
        };
        const safeShare = Math.max(0, Math.min(1, (decumResult.initialSafeBalance || 0) / balanceAtRetirement));
        const weightedYield =
            safeShare * netMonthlyYield(avgRate(realBucketSafeRate, realSafeVariableRates), safeTaxRateDecimal)
            + (1 - safeShare) * netMonthlyYield(avgRate(realBucketSurplusRate, realSurplusVariableRates), effectiveTaxRateDecimal);
        requiredCapitalForPerpetuityWeighted = weightedYield > 0
            ? averageMonthlyNetIncomeDesired / weightedYield
            : Infinity;
    }

    // 4. Statistics (Phase 3)
    const statsTaxRateDecimal = parsedInputs.enableBuckets
        ? safeTaxRateDecimal
        : effectiveTaxRateDecimal;
    const statsResult = calculateStatistics({
        balanceAtRetirement,
        totalPrincipal,
        requiredCapitalAtRetirement,
        monthlyNetIncomeDesired: averageMonthlyNetIncomeDesired,
        monthlyContribution,
        annualReturnRate: effectiveAccumRate, // Accumulation Rate (for PV to today)
        retirementAnnualReturnRate: effectiveRetirementRate, // Decumulation Rate (for Perpetuity threshold)
        taxRateDecimal: statsTaxRateDecimal,
        monthsToRetirement,
        monthsInRetirement,
        accumulatedWithdrawals: decumResult.accumulatedWithdrawals,
        totalNetWithdrawal: decumResult.totalNetWithdrawal
    });

    // Merge History
    // Note: Accumulation history ends at retirementStart. Decumulation history starts there.
    // The accum module pushed a record for the very last month of accumulation?
    // Let's check: Yes, it pushes yearly records.
    // We should just concat them.
    const history = [...accumHistory, ...decumResult.history];

    // 5. NI Context for AI/UI (skip on inner-loop sweep/goalSeek probes)
    let incomeAtNIStart = null;
    let niThreshold = 0;
    if (!options?.skipNI) {
        const pensionSources = inputs.pensionIncomeSources || [];
        const officialAge = parseFloat(inputs.pensionOfficialRetirementAge) || 67;
        const contribYears = resolveContributionYears(inputs.contributionYears);
        incomeAtNIStart = calculateIncomeAtAge(pensionSources, officialAge, inputs.fiscalParameters ? { ...inputs.fiscalParameters, retirementAge: officialAge, officialRetirementAge: officialAge, familyStatus: inputs.familyStatus } : { familyStatus: inputs.familyStatus, retirementAge: officialAge, officialRetirementAge: officialAge });
        const niDetails = calculateNationalInsurance(officialAge, contribYears, inputs.fiscalParameters ? { ...inputs.fiscalParameters, officialRetirementAge: officialAge } : { officialRetirementAge: officialAge }, inputs.familyStatus);
        niThreshold = niDetails.incomeTest.threshold;
    }

    return {
        history,
        balanceAtRetirement,
        taxExemptBalanceAtRetirement,
        taxExemptRatio,
        _accumResult: accumResult,
        accumulationYearlyBreakdown: accumResult.yearlyBreakdown || [],
        balanceAtEnd: decumResult.balanceAtEnd,
        hasRetirementFundingShortfall: decumResult.hasFundingShortfall,
        retirementIncomeCoverage: decumResult.retirementIncomeCoverage,
        unfundedAccumulationExpenses: accumResult.unfundedExpenses,
        ranOutAtAge: accumResult.ranOutAtAge ?? decumResult.ranOutAtAge,
        requiredCapitalAtRetirement,
        requiredCapitalForPerpetuity: statsResult.requiredCapitalForPerpetuity,
        requiredCapitalForPerpetuityWeighted,
        safeBucketAutoRequired: decumResult.safeBucketAutoRequired,
        maxMarketDrawdownPct: decumResult.maxMarketDrawdownPct || 0,
        forcedLossSales: decumResult.forcedLossSales || 0,
        totalTaxPaid: decumResult.totalTaxPaid || 0,
        totalRefillTaxPaid: decumResult.totalRefillTaxPaid || 0,
        surplus: statsResult.surplus,
        pvOfDeficit: statsResult.pvOfDeficit,
        pvOfCapitalPreservation: statsResult.pvOfCapitalPreservation,
        initialGrossWithdrawal: decumResult.initialGrossWithdrawal,
        initialNetWithdrawal: decumResult.initialNetWithdrawal,
        averageGrossWithdrawal: statsResult.averageGrossWithdrawal,
        averageNetWithdrawal: statsResult.averageNetWithdrawal,
        maxSustainableNetWithdrawal: statsResult.maxSustainableNetWithdrawal,
        // Effective rates used for statistics (account for variable rates when enabled)
        effectiveRetirementRate,
        // NI Info
        incomeAtNIStart,
        niThreshold
    };
}
