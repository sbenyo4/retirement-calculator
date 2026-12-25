import { runProjectionWithGoalSeek } from './calculators/goalSeek';
import { prepareMonteCarloInputs, runMonteCarloPaths, summarizeMonteCarloResults } from './monteCarlo';
import { diffProfileData } from './profileUtils';
import { differingIncomeYears, overridesAfterAgeChange } from './compareIncomeYears';

// Related fields move together to avoid invalid intermediate ages and half-enabled modes.
const groups = [
    ['ages', 'currentAge', 'retirementStartAge', 'retirementEndAge', 'birthdate', 'manualAge'],
    ['currentSavings', 'currentSavings', 'taxExemptSavings'],
    ['monthlyContribution', 'monthlyContribution'],
    ['monthlyNetIncomeDesired', 'monthlyNetIncomeDesired', 'yearlyIncomeOverrides'],
    ['withdrawalStrategy', 'withdrawalStrategy', 'withdrawalPercentage', 'targetEndBalance'],
    ['pension', 'pensionIncomeSources', 'pensionInterestRate', 'pensionRateStartAge', 'pensionOfficialRetirementAge', 'pensionForm161d', 'contributionYears'],
    ['additional', 'additionalYearlyIncome'],
    ['events', 'lifeEvents'],
    ['annualReturnRate', 'annualReturnRate'],
    ['rates', 'variableRatesEnabled', 'variableRates', 'safeVariableRates', 'surplusVariableRates'],
    ['inflationRate', 'inflationRate', 'inflationModel'],
    ['taxRate', 'taxRate'],
    ['buckets', 'enableBuckets', 'bucketSafeAmount', 'bucketSafeRate', 'bucketSurplusRate',
        'bucketSafeTaxMode', 'bucketSafeTaxRate', 'bucketSafeDrawMode', 'bucketSafeWeakOrder',
        'bucketSafeRefill', 'bucketSafeRefillTaxable'],
    ['scenario', 'scenarioEnabled', 'scenario'],
];

function project(plan) {
    const { projection } = runProjectionWithGoalSeek(plan);
    if (!Number.isFinite(projection.balanceAtEnd)) throw new Error('Invalid projection');
    return projection;
}

export function explainGap(from, to) {
    const changed = new Set(diffProfileData(from, to).map(d => d.field));
    const now = new Date();
    if (changed.has('yearlyIncomeOverrides') && !Object.keys(differingIncomeYears([from, to], now)[0]).length) {
        changed.delete('yearlyIncomeOverrides');
    }
    const start = Math.round(project(from).balanceAtEnd);
    let previous = start;
    const plan = { ...from };
    const steps = [];
    function append(key, amount) {
        const end = Math.round(amount);
        steps.push({ key, before: previous, after: end, delta: end - previous });
        previous = end;
    }
    for (const [key, ...fields] of groups) {
        if (!fields.some(field => changed.has(field))) continue;
        for (const field of fields) plan[field] = to[field];
        if (key === 'ages') plan.yearlyIncomeOverrides = overridesAfterAgeChange(from, to, now);
        append(key, project(plan).balanceAtEnd);
    }
    // Reconcile against an independent projection, including future unclassified inputs.
    const end = Math.round(project(to).balanceAtEnd);
    if (end !== previous) append('other', end);
    return { start, end, total: end - start, steps };
}

export function previewChange(from, to, progress = () => {}) {
    return [from, to].map((plan, i) => {
        const result = project(plan);
        const { results, baseResult } = runMonteCarloPaths(prepareMonteCarloInputs(plan), {
            onProgress: p => progress(i * 50 + Math.floor(p / 2)),
        });
        const stats = summarizeMonteCarloResults(results, baseResult);
        return {
            end: Math.round(result.balanceAtEnd),
            retirement: Math.round(result.balanceAtRetirement),
            net: Math.round(result.averageNetWithdrawal),
            success: stats.successRatePct,
            coverage: stats.incomeTargetCoverageRatePct,
            iterations: stats.iterations,
        };
    });
}
