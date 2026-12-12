import { translations } from '../translations.js';

/**
 * Validates retirement calculation inputs
 * @param {Object} inputs - User inputs to validate
 * @param {Function} t - Translation function (optional)
 * @returns {Array<string>} Array of error messages (empty if all valid)
 */
export function validateInputs(inputs, t = null) {
    const errors = [];

    // Only parse the specific numeric fields we need for validation
    const currentAge = parseFloat(inputs.currentAge);
    const retirementStartAge = parseFloat(inputs.retirementStartAge);
    const retirementEndAge = parseFloat(inputs.retirementEndAge);
    const currentSavings = parseFloat(inputs.currentSavings);
    const monthlyContribution = parseFloat(inputs.monthlyContribution);
    const monthlyNetIncomeDesired = parseFloat(inputs.monthlyNetIncomeDesired);
    const annualReturnRate = parseFloat(inputs.annualReturnRate);
    const taxRate = parseFloat(inputs.taxRate);

    // Helper to get translation: prefer t() from React context, fall back to
    // direct translation lookup (used inside Web Workers where t is unavailable)
    const lang = inputs.language || 'en';
    const dict = translations[lang] || translations['en'];
    const getText = (key, fallback) => t ? t(key) : (dict[key] || fallback);

    // Age validations
    if (isNaN(currentAge) || currentAge < 0 || currentAge > 120) {
        errors.push(getText('validationCurrentAgeBetween', 'Current age must be between 0 and 120'));
    }
    if (isNaN(retirementStartAge) || retirementStartAge < 0 || retirementStartAge > 120) {
        errors.push(getText('validationRetirementStartAgeBetween', 'Retirement start age must be between 0 and 120'));
    }
    if (isNaN(retirementEndAge) || retirementEndAge < 0 || retirementEndAge > 120) {
        errors.push(getText('validationRetirementEndAgeBetween', 'Retirement end age must be between 0 and 120'));
    }

    // Age sequence validations
    if (!isNaN(currentAge) && !isNaN(retirementStartAge) && retirementStartAge < currentAge) {
        errors.push(getText('validationRetirementStartGreater', 'Retirement start age must be greater than or equal to current age'));
    }
    if (!isNaN(retirementStartAge) && !isNaN(retirementEndAge) && retirementEndAge <= retirementStartAge) {
        errors.push(getText('validationRetirementEndGreater', 'Retirement end age must be greater than retirement start age'));
    }

    // Financial validations
    if (!Number.isFinite(currentSavings) || currentSavings < 0) {
        errors.push(getText('validationCurrentSavingsNonNegative', 'Current savings cannot be negative'));
    }
    if (!Number.isFinite(monthlyContribution) || monthlyContribution < 0) {
        errors.push(getText('validationMonthlyContributionNonNegative', 'Monthly contribution cannot be negative'));
    }
    if (!Number.isFinite(monthlyNetIncomeDesired) || monthlyNetIncomeDesired < 0) {
        errors.push(getText('validationMonthlyIncomeNonNegative', 'Desired monthly net income cannot be negative'));
    }

    // Rate validations
    if (isNaN(annualReturnRate) || annualReturnRate < -100 || annualReturnRate > 100) {
        errors.push(getText('validationAnnualReturnBetween', 'Annual return rate must be between -100% and 100%'));
    }
    if (isNaN(taxRate) || taxRate < 0 || taxRate > 100) {
        errors.push(getText('validationTaxRateBetween', 'Tax rate must be between 0% and 100%'));
    }
    const inflationRate = inputs.inflationRate !== undefined && inputs.inflationRate !== ''
        ? parseFloat(inputs.inflationRate)
        : 0;
    if (isNaN(inflationRate) || inflationRate <= -100 || inflationRate > 100) {
        errors.push(getText('validationInflationRateBetween', 'Inflation rate must be greater than -100% and at most 100%'));
    }

    if (inputs.contributionYears !== undefined && inputs.contributionYears !== null && inputs.contributionYears !== '') {
        const contributionYears = parseFloat(inputs.contributionYears);
        if (!Number.isFinite(contributionYears) || contributionYears < 0 || contributionYears > 100) {
            errors.push(getText('validationContributionYearsBetween', 'National Insurance contribution years must be between 0 and 100'));
        }
    }

    // Strategy-specific validations
    // (a missing value falls back to the engine default of 4%)
    if (inputs.withdrawalStrategy === 'percentage'
        && inputs.withdrawalPercentage !== undefined && inputs.withdrawalPercentage !== null) {
        const withdrawalPercentage = parseFloat(inputs.withdrawalPercentage);
        if (!Number.isFinite(withdrawalPercentage) || withdrawalPercentage <= 0 || withdrawalPercentage > 100) {
            errors.push(getText('validationWithdrawalPercentageBetween', 'Withdrawal percentage must be greater than 0% and at most 100%'));
        }
    }

    // Bucket validations (only when buckets are active)
    if (inputs.enableBuckets) {
        const isBlank = (v) => v === undefined || v === null || v === '';
        const safeRate = isBlank(inputs.bucketSafeRate) ? 0 : parseFloat(inputs.bucketSafeRate);
        const surplusRate = isBlank(inputs.bucketSurplusRate) ? 0 : parseFloat(inputs.bucketSurplusRate);
        if (!Number.isFinite(safeRate) || safeRate < -100 || safeRate > 100
            || !Number.isFinite(surplusRate) || surplusRate < -100 || surplusRate > 100) {
            errors.push(getText('validationBucketRatesBetween', 'Bucket return rates must be between -100% and 100%'));
        }
        if (!isBlank(inputs.bucketSafeAmount)) {
            const safeAmount = parseFloat(inputs.bucketSafeAmount);
            if (!Number.isFinite(safeAmount) || safeAmount < 0) {
                errors.push(getText('validationBucketSafeAmountNonNegative', 'Safe bucket amount cannot be negative'));
            }
        }
    }

    return errors;
}
