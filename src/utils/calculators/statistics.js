
/**
 * Calculates auxiliary statistics after the main simulation.
 */
export function calculateStatistics({
    balanceAtRetirement,
    totalPrincipal = null,
    requiredCapitalAtRetirement,
    monthlyNetIncomeDesired,
    monthlyContribution,

    annualReturnRate,
    retirementAnnualReturnRate = null,
    perpetuityNetMonthlyYield = null,
    taxRateDecimal,
    monthsToRetirement,
    monthsInRetirement,
    accumulatedWithdrawals,
    totalNetWithdrawal,
    // Nominal model: the tax basis is indexed by the CPI (annual %), so only the real gain is taxed
    basisIndexRate = 0
}) {
    const basisMonthlyIndex = basisIndexRate > 0 ? Math.pow(1 + basisIndexRate / 100, 1 / 12) - 1 : 0;
    // 1. Capital Preservation (Perpetuity)
    // Use Retirement Rate if provided, else fall back to Accumulation Rate
    const rateForPerpetuity = retirementAnnualReturnRate !== null ? retirementAnnualReturnRate : annualReturnRate;
    const rawPerpMonthlyRate = Math.pow(1 + Math.max(-99.99, rateForPerpetuity) / 100, 1 / 12) - 1;
    // Tax only on the gain above the CPI indexation of the basis (nominal model); otherwise on the whole gain
    const effectiveMonthlyRate = rawPerpMonthlyRate > 0
        ? rawPerpMonthlyRate - taxRateDecimal * Math.max(0, rawPerpMonthlyRate - basisMonthlyIndex)
        : rawPerpMonthlyRate;

    // An explicit net yield (buckets: weighted return of both buckets after each bucket's tax) overrides it.
    const perpetuityYield = perpetuityNetMonthlyYield !== null && Number.isFinite(perpetuityNetMonthlyYield)
        ? perpetuityNetMonthlyYield
        : effectiveMonthlyRate;
    // At zero or negative real return, sustaining a perpetual withdrawal requires infinite capital.
    const requiredCapitalForPerpetuity = perpetuityYield > 0
        ? monthlyNetIncomeDesired / perpetuityYield
        : Infinity;

    // Compound monthly accumulation rate (consistent with accumulation.js and decumulation.js)
    const safeAnnualAccumRate = Math.max(-99.99, annualReturnRate);
    const accumMonthlyRate = Math.pow(1 + safeAnnualAccumRate / 100, 1 / 12) - 1;

    // 2. PV of Deficit
    let pvOfDeficit = 0;
    const surplus = balanceAtRetirement - requiredCapitalAtRetirement;

    if (surplus < 0) {
        const deficitAmount = Math.abs(surplus);
        if (Math.abs(accumMonthlyRate) > 1e-12) {
            // Works for both positive and negative rates.
            // Negative rate: (1+r)^n < 1 → PV > FV, correctly reflecting a larger present deficit.
            pvOfDeficit = deficitAmount / Math.pow(1 + accumMonthlyRate, monthsToRetirement);
        } else {
            pvOfDeficit = deficitAmount;
        }
    }

    // 3. PV of Capital Preservation (total starting lump sum needed today to reach perpetuity at retirement)
    let pvOfCapitalPreservation = 0;
    if (Math.abs(accumMonthlyRate) > 1e-12) {
        const growthFactor = Math.pow(1 + accumMonthlyRate, monthsToRetirement);
        const fvContributions = monthlyContribution * (growthFactor - 1) / accumMonthlyRate;
        pvOfCapitalPreservation = (requiredCapitalForPerpetuity - fvContributions) / growthFactor;
    } else {
        const fvContributions = monthlyContribution * monthsToRetirement;
        pvOfCapitalPreservation = requiredCapitalForPerpetuity - fvContributions;
    }
    // Contributions alone already cover the target → nothing extra is needed today (never negative).
    // Infinity (perpetuity unreachable) is preserved.
    if (pvOfCapitalPreservation < 0) pvOfCapitalPreservation = 0;

    // 4. Averages
    const averageGrossWithdrawal = monthsInRetirement > 0 ? accumulatedWithdrawals / monthsInRetirement : 0;
    const averageNetWithdrawal = monthsInRetirement > 0 ? totalNetWithdrawal / monthsInRetirement : 0;

    // 5. Analytical withdrawal estimate at a constant rate under deferred CGT.
    // The full-plan break-even target is calculated separately using the projection.
    let maxSustainableNetWithdrawal = 0;
    if (monthsInRetirement > 0 && balanceAtRetirement > 0) {
        if (taxRateDecimal > 0 && totalPrincipal !== null && Number.isFinite(totalPrincipal)) {
            const initialPrincipalRatio = Math.max(0, Math.min(1, totalPrincipal / balanceAtRetirement));
            let pvFactorSum = 0;
            let growthFactor = 1;
            let indexFactor = 1;
            for (let m = 1; m <= monthsInRetirement; m++) {
                growthFactor *= (1 + rawPerpMonthlyRate);
                indexFactor *= (1 + basisMonthlyIndex);
                const profitFrac = growthFactor > 0
                    ? Math.max(0, 1 - (initialPrincipalRatio * indexFactor) / growthFactor)
                    : 0;
                const effTax = profitFrac * taxRateDecimal;
                const denom = (1 - effTax) * growthFactor;
                if (denom > 0) {
                    pvFactorSum += 1 / denom;
                }
            }
            maxSustainableNetWithdrawal = pvFactorSum > 0 ? balanceAtRetirement / pvFactorSum : 0;
        } else if (effectiveMonthlyRate !== 0) {
            maxSustainableNetWithdrawal = balanceAtRetirement * effectiveMonthlyRate / (1 - Math.pow(1 + effectiveMonthlyRate, -monthsInRetirement));
        } else {
            maxSustainableNetWithdrawal = balanceAtRetirement / monthsInRetirement;
        }
    }

    return {
        requiredCapitalForPerpetuity,
        pvOfDeficit,
        pvOfCapitalPreservation,
        surplus,
        averageGrossWithdrawal,
        averageNetWithdrawal,
        maxSustainableNetWithdrawal
    };
}
