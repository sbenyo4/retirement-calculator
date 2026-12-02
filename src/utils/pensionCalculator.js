/**
 * Pension Income Calculator Utilities
 * מחשבון הכנסות פנסיוניות
 */

import {
    DEFAULT_NATIONAL_INSURANCE,
    DEFAULT_TAX_BRACKETS,
    DEFAULT_PENSION_EXEMPTION,
    DEFAULT_TAX_CREDIT_POINTS
} from './fiscalDefaults.js';

// Re-export centralized defaults for backward compatibility
// These are imported from fiscalDefaults.js - the single source of truth
const NATIONAL_INSURANCE_RATES = {
    ...DEFAULT_NATIONAL_INSURANCE,
    baseRates: {
        ...DEFAULT_NATIONAL_INSURANCE.baseRates,
        single_all_seniority: 2757 // Base 1838 + 50% seniority (derived value)
    }
};

const PENSION_TAX_BRACKETS = DEFAULT_TAX_BRACKETS;

// Pension income exemption (Pshur - פטור מזכה) - January 2026
const PENSION_EXEMPTION = DEFAULT_PENSION_EXEMPTION;

// Capital gains tax rates
const CAPITAL_TAX_RATES = {
    standard: 0.25,          // 25% standard capital gains tax
    realEstate: 0.25,        // Real estate capital gains (with exemptions)
    pensionExemption: 0.35   // 35% of pension lump sum is tax-exempt
};

/**
 * Calculate estimated National Insurance pension based on age and contribution years
 * @param {number} age - Age at which pension starts
 * @param {number} contributionYears - Years of contributions to National Insurance
 * @param {object} properties - Additional properties (parameters, familyStatus, otherIncome)
 * @returns {object} Estimated monthly pension amount and calculation details
 */
export function calculateNationalInsurance(age, contributionYears = 35, parameters = null, familyStatus = 'single', otherIncome = 0) {
    const niParams = parameters?.nationalInsurance || {};

    // Robust merging with defaults
    const baseRates = {
        ...NATIONAL_INSURANCE_RATES.baseRates,
        ...(niParams.baseRates || {})
    };
    const incomeTestThreshold = {
        ...NATIONAL_INSURANCE_RATES.incomeTestThreshold,
        ...(niParams.incomeTestThreshold || {})
    };
    const rates = {
        ...NATIONAL_INSURANCE_RATES,
        ...niParams,
        baseRates,
        incomeTestThreshold
    };

    const status = familyStatus || 'single';
    const thresholdKey = status === 'couple' ? 'couple' : 'single';
    const threshold = rates.incomeTestThreshold[thresholdKey]
        || NATIONAL_INSURANCE_RATES.incomeTestThreshold[thresholdKey];

    // Eligibility check - Old Age pension starts at official retirement age (default 67)
    const eligibilityAge = Number(parameters?.officialRetirementAge) >= 60 && Number(parameters?.officialRetirementAge) <= 70
        ? Number(parameters.officialRetirementAge)
        : 67;
    if (age < eligibilityAge) {
        return {
            basePension: 0, seniorityBonus: 0, seniorityBonusPercent: 0,
            deferralBonus: 0, deferralBonusPercent: 0, totalMonthly: 0,
            incomeTest: { applied: false, threshold, otherIncome, reductionAmount: 0 },
            details: { contributionYears, age, familyStatus: status }
        };
    }

    const rawBase = rates.baseRates[status] || rates.baseRates.single;

    /**
     * Normalize percentage rate values to a consistent format (whole number percentage).
     * Handles multiple input formats that may come from user input, AI responses, or stored data:
     *
     * Expected OUTPUT: whole number percentage (e.g., 2 = 2%, 5 = 5%)
     *
     * INPUT formats handled:
     * - Whole percentage: 2, 5 → returns as-is (2, 5)
     * - Yearly decimal: 0.02, 0.05 → multiplied by 100 (2, 5)
     * - Monthly decimal: 0.00417 (which is 5%/12) → converted to yearly % (5)
     *
     * @param {number|undefined|null} val - Input value in any format
     * @param {number} defaultValue - Default if val is missing/zero
     * @returns {number} - Normalized percentage as whole number
     */
    const normalizePercentageRate = (val, defaultValue) => {
        // Handle missing or zero values
        if (val === undefined || val === null || val === 0) {
            return defaultValue;
        }

        // Constants for format detection thresholds
        const MONTHLY_DECIMAL_THRESHOLD = 0.01;    // Values like 0.00417 (monthly 5%/12)
        const YEARLY_DECIMAL_THRESHOLD = 0.25;     // Values like 0.02-0.20 (2%-20% as decimal)
        const MONTHS_PER_YEAR = 12;
        const DECIMAL_TO_PERCENT = 100;

        // Format: Monthly decimal (e.g., 0.00417 = 5%/12 per month)
        // Detected by: very small positive number < 1%
        if (val > 0 && val < MONTHLY_DECIMAL_THRESHOLD) {
            return Math.round(val * MONTHS_PER_YEAR * DECIMAL_TO_PERCENT);
        }

        // Format: Yearly decimal (e.g., 0.02 = 2%, 0.05 = 5%)
        // Detected by: small decimal between 1% and 25%
        if (val > 0 && val < YEARLY_DECIMAL_THRESHOLD) {
            return Math.round(val * DECIMAL_TO_PERCENT);
        }

        // Format: Already a whole percentage (e.g., 2 = 2%, 5 = 5%)
        // Return as-is
        return val;
    };

    // Default rates: seniorityAdditionPerYear = 2% per year, deferralBonusPerMonth = 5% per year of deferral
    const seniorityRate = normalizePercentageRate(rates.baseRates.seniorityAdditionPerYear, 2);
    const deferralRate = normalizePercentageRate(rates.deferralBonusPerMonth, 5);

    // Seniority bonus: calculated on rawBase (1,838), capped at 50%
    const seniorityYears = Math.max(0, Math.min(contributionYears - 10, 25));
    const seniorityBonusPercent = Math.round(seniorityYears * seniorityRate);
    const seniorityBonus = rawBase * (seniorityBonusPercent / 100);

    // Deferral bonus: fixed by the age the user first claims NI (claimAge), NOT current aging!
    // Per Israeli NI rules, the 5% per year applies to the total pension amount (max 5 yrs = 25%).
    const rawClaimAge = Number(parameters?.niStartAge);
    const claimAge = Number.isFinite(rawClaimAge) && rawClaimAge >= eligibilityAge ? rawClaimAge : age;
    const deferralYears = Math.max(0, Math.min(claimAge - eligibilityAge, 5));
    const deferralBonusPercent = Math.round(deferralYears * deferralRate);
    const deferralBonus = (rawBase + seniorityBonus) * (deferralBonusPercent / 100);

    // Effective base pension (includes age 80+ supplement)
    let basePension = rawBase;
    if (age >= 80) {
        basePension += (rates.baseRates.age80PlusAddon || 103);
    }

    let totalMonthly = Math.round(basePension + seniorityBonus + deferralBonus);
    let incomeTestApplied = false;
    let reductionAmount = 0;

    // Income Test (Mivchan Hakhnasot) - Applied between eligibilityAge and 70 (work income only)
    // Per Israeli NI rules: 60% gradual reduction above workEarningsLimit, 0 above threshold.
    const workLimitKey = status === 'couple' ? 'coupleWorkEarningsLimit' : 'workEarningsLimit';
    const workEarningsLimit = rates.incomeTestThreshold[workLimitKey]
        || NATIONAL_INSURANCE_RATES.incomeTestThreshold[workLimitKey]
        || threshold;

    if (age >= eligibilityAge && age < 70 && otherIncome > workEarningsLimit && !parameters?.ignoreIncomeTest) {
        incomeTestApplied = true;
        if (otherIncome >= threshold) {
            reductionAmount = totalMonthly;
            totalMonthly = 0;
        } else {
            const excess = otherIncome - workEarningsLimit;
            reductionAmount = Math.min(totalMonthly, Math.round(excess * 0.6));
            totalMonthly = Math.max(0, totalMonthly - reductionAmount);
        }
    }

    return {
        basePension: Math.round(basePension),
        seniorityBonus: Math.round(seniorityBonus),
        seniorityBonusPercent,
        deferralBonus: Math.round(deferralBonus),
        deferralBonusPercent,
        totalMonthly: Math.max(0, totalMonthly),
        incomeTest: { applied: incomeTestApplied, threshold, otherIncome, reductionAmount },
        details: { contributionYears, age, familyStatus: status }
    };
}

/**
 * Calculate tax on pension income using Israeli tax brackets and Pshur exemption
 * @param {number} qualifiedPension - Portion of income eligible for Pshur exemption (pension annuity)
 * @param {number} otherTaxableIncome - Other taxable income (rent, work, etc.)
 * @param {object} parameters - Optional fiscal parameters override
 * @param {number} age - Current age for the calculation
 * @param {number} retirementAge - Age the user officially retires
 * @returns {object} Tax calculation details
 */
export function calculatePensionTax(qualifiedPension, otherTaxableIncome = 0, parameters = null, age = null, retirementAge = 67) {
    const brackets = parameters?.taxBrackets || PENSION_TAX_BRACKETS;
    const exemptionRules = parameters?.pensionExemption || PENSION_EXEMPTION;

    let exemptionAmount = 0;
    const isPensionAge = age !== null && age >= retirementAge;

    if (isPensionAge && qualifiedPension > 0) {
        // Exemption is 57.5% of the qualified income (capped)
        exemptionAmount = Math.min(qualifiedPension * exemptionRules.rate, exemptionRules.maxMonthly);
    }

    // Total taxable income = (Pension - Exemption) + Other Taxable
    const taxableIncome = Math.max(0, qualifiedPension - exemptionAmount) + otherTaxableIncome;
    const totalGross = qualifiedPension + otherTaxableIncome;

    let grossTax = 0;
    let remainingIncome = taxableIncome;
    let previousLimit = 0;

    for (const bracket of brackets) {
        if (remainingIncome <= 0) break;

        const effectiveLimit = bracket.limit === null ? Infinity : bracket.limit;
        const taxableInBracket = Math.min(remainingIncome, effectiveLimit - previousLimit);

        if (taxableInBracket > 0) {
            grossTax += taxableInBracket * bracket.rate;
            remainingIncome -= taxableInBracket;
            previousLimit = effectiveLimit;
        }
    }

    // Apply Israeli income tax credit points (נקודות זיכוי)
    const creditCfg = parameters?.taxCreditPoints;
    const creditPoints = typeof creditCfg === 'number'
        ? Math.max(0, creditCfg)
        : (creditCfg?.defaultPoints ?? DEFAULT_TAX_CREDIT_POINTS.defaultPoints);
    const pointValue = (typeof creditCfg === 'object' && creditCfg?.valuePerPointMonthly != null)
        ? creditCfg.valuePerPointMonthly
        : DEFAULT_TAX_CREDIT_POINTS.valuePerPointMonthly;
    const creditPointsDiscount = taxableIncome > 0 ? Math.max(0, creditPoints * pointValue) : 0;
    const tax = Math.max(0, grossTax - creditPointsDiscount);

    return {
        grossMonthly: totalGross,
        qualifiedPension: Math.round(qualifiedPension),
        otherTaxableIncome: Math.round(otherTaxableIncome),
        exemptionAmount: Math.round(exemptionAmount),
        taxableMonthly: Math.round(taxableIncome),
        grossTaxMonthly: Math.round(grossTax),
        creditPointsDiscount: Math.round(creditPointsDiscount),
        taxMonthly: Math.round(tax),
        netMonthly: Math.round(totalGross - tax),
        effectiveRate: totalGross > 0
            ? (tax / totalGross) * 100
            : 0,
        isPensionAge
    };
}

/**
 * Calculate tax on capital (lump sum) withdrawals
 * @param {number} capitalAmount - Total capital amount
 * @param {number} taxExemptAmount - Amount that is tax-exempt
 * @returns {object} Tax calculation details
 */
export function calculateCapitalTax(capitalAmount, taxExemptAmount = 0) {
    const taxableAmount = Math.max(0, capitalAmount - taxExemptAmount);
    const tax = taxableAmount * CAPITAL_TAX_RATES.standard;

    return {
        grossCapital: capitalAmount,
        taxExempt: taxExemptAmount,
        taxableAmount,
        tax: Math.round(tax),
        netCapital: Math.round(capitalAmount - tax),
        effectiveRate: capitalAmount > 0
            ? Math.round((tax / capitalAmount) * 1000) / 10
            : 0
    };
}

/**
 * Calculate how many years capital will last given monthly deficit
 * @param {number} capital - Starting capital
 * @param {number} monthlyDeficit - Monthly shortfall (expenses - income)
 * @param {number} annualReturnRate - Annual return rate on capital (percentage)
 * @returns {object} Years calculation details
 */
export function calculateCapitalDuration(capital, monthlyDeficit, annualReturnRate = 4) {
    if (monthlyDeficit <= 0) {
        // No deficit - capital lasts forever (or there's a surplus)
        return {
            yearsUntilDepletion: Infinity,
            ageAtDepletion: null,
            remainingCapital: capital,
            monthlyDeficit
        };
    }

    const monthlyRate = Math.pow(1 + Math.max(-99.99, annualReturnRate) / 100, 1 / 12) - 1;
    let remainingCapital = capital;
    let months = 0;
    const maxMonths = 100 * 12; // Cap at 100 years

    while (remainingCapital > 0 && months < maxMonths) {
        // Add interest
        remainingCapital *= (1 + monthlyRate);
        // Subtract deficit
        remainingCapital -= monthlyDeficit;
        months++;
    }

    // If capital is still positive after the cap, the return rate sustains the withdrawal —
    // capital never depletes. Return Infinity so callers display correctly (no depletion age).
    if (remainingCapital > 0) {
        return {
            yearsUntilDepletion: Infinity,
            months,
            monthlyDeficit,
            annualReturnRate
        };
    }

    const years = months / 12;

    return {
        yearsUntilDepletion: Math.round(years * 10) / 10,
        months,
        monthlyDeficit,
        annualReturnRate
    };
}

/**
 * Convert a pension asset balance that exists at its saved data date into the income/capital source
 * consumed by the pension summary. Existing manual sources pass through unchanged.
 */
export function projectCurrentPensionSource(source, currentAge, defaultStartAge, annualReturnRate = 0) {
    if (!source?.currentAsset) return source;

    const balance = Math.max(0, parseFloat(source.currentAsset.balance) || 0);
    const startAge = parseFloat(source.startAge) || defaultStartAge;
    const endAge = source.endAge === null || source.endAge === ''
        ? null
        : parseFloat(source.endAge);
    const assetAge = parseFloat(source.currentAsset.ageAtDate);
    const projectionAge = !isNaN(assetAge)
        ? assetAge
        : (parseFloat(currentAge) || startAge);
    const yearsUntilUse = Math.max(0, startAge - projectionAge);
    const sourceReturnRate = source.currentAsset.returnRate !== undefined && source.currentAsset.returnRate !== ''
        ? parseFloat(source.currentAsset.returnRate)
        : parseFloat(annualReturnRate);
    const projectedBalance = balance * Math.pow(1 + (!isNaN(sourceReturnRate) ? sourceReturnRate : 0) / 100, yearsUntilUse);

    const manualCoefficient = parseFloat(source.currentAsset.coefficient);
    const coefficientEndAge = endAge && endAge > startAge
        ? endAge
        : Math.max(startAge + 20, 87);
    const autoCoefficient = Math.round((coefficientEndAge - startAge) * 12);
    const coefficient = manualCoefficient > 0 ? manualCoefficient : autoCoefficient;

    if (source.currentAsset.kind !== 'pension') {
        const targetAnnuity = source.currentAsset.kind === 'provident'
            ? Math.max(0, parseFloat(source.currentAsset.targetAnnuity) || 0)
            : 0;
        const providentAnnuityCapitalUsed = targetAnnuity > 0 && coefficient > 0
            ? Math.min(projectedBalance, targetAnnuity * coefficient)
            : 0;
        const providentAnnuityAmount = providentAnnuityCapitalUsed > 0 && coefficient > 0
            ? Math.round(providentAnnuityCapitalUsed / coefficient)
            : 0;

        return {
            ...source,
            type: 'capital',
            amount: Math.round(projectedBalance - providentAnnuityCapitalUsed),
            isLumpSum: true,
            isTaxable: false,
            projectedBalance: Math.round(projectedBalance),
            appliedReturnRate: !isNaN(sourceReturnRate) ? sourceReturnRate : 0,
            ...(providentAnnuityAmount > 0 ? {
                providentAnnuityAmount,
                providentAnnuityCapitalUsed: Math.round(providentAnnuityCapitalUsed),
                providentAnnuityCoefficient: coefficient
            } : {})
        };
    }

    return {
        ...source,
        type: 'pension',
        amount: coefficient > 0 ? Math.round(projectedBalance / coefficient) : 0,
        isLumpSum: false,
        isTaxable: true,
        projectedBalance: Math.round(projectedBalance),
        appliedCoefficient: coefficient,
        appliedReturnRate: !isNaN(sourceReturnRate) ? sourceReturnRate : 0,
        coefficientCalculated: !(manualCoefficient > 0)
    };
}

function getIncomeSourcesWithProvidentAnnuities(incomeSources) {
    return incomeSources.flatMap(source => {
        const providentAnnuityAmount = !source.derivedFromProvident && source.currentAsset?.kind === 'provident'
            ? parseFloat(source.providentAnnuityAmount) || 0
            : 0;
        const sources = source.isLumpSum ? [] : [source];

        if (providentAnnuityAmount > 0) {
            sources.push({
                ...source,
                id: `${source.id}_provident_annuity`,
                type: 'pension',
                amount: providentAnnuityAmount,
                isLumpSum: false,
                isTaxable: true,
                derivedFromProvident: true
            });
        }

        return sources;
    });
}

/**
 * Pension income source entry
 * @typedef {Object} PensionIncomeSource
 * @property {string} type - Type of income (pension, nationalInsurance, rent, etc.)
 * @property {string} name - Display name
 * @property {number} amount - Monthly amount (gross)
 * @property {number} startAge - Age when this income starts
 * @property {number} endAge - Age when this income ends (null for lifetime)
 * @property {boolean} isTaxable - Whether this income is taxable
 */

/**
 * Calculate total pension income at a specific age
 * @param {PensionIncomeSource[]} incomeSources - Array of income sources
 * @param {number} age - Age to calculate at
 * @param {object} parameters - Optional fiscal parameters override
 * @returns {object} Total income details at that age
 */
export function calculateIncomeAtAge(incomeSources, age, parameters = null) {
    const activeIncome = getIncomeSourcesWithProvidentAnnuities(incomeSources).filter(source => {
        const startAge = parseFloat(source.startAge);
        const endAge = source.endAge === null || source.endAge === ''
            ? null
            : parseFloat(source.endAge);
        const startOk = isNaN(startAge) || age >= startAge;
        const endOk = endAge === null || isNaN(endAge) || age < endAge;
        return startOk && endOk && source.enabled !== false;
    });

    const totalGross = activeIncome.reduce((sum, source) => sum + source.amount, 0);

    // Separate work vs non-work income for NI income test
    // Per Israeli law, the income test (age 67-70) only applies to WORK income
    const nonWorkIncome = activeIncome
        .filter(s => s.type !== 'work' && s.type !== 'nationalInsurance')
        .reduce((sum, source) => sum + source.amount, 0);

    const workIncome = activeIncome
        .filter(s => s.type === 'work')
        .reduce((sum, source) => sum + source.amount, 0);

    // Differentiate components for tax calculation
    // 1. Qualified Pension: Eligible for Pshur (57.5%)
    const qualifiedPension = activeIncome
        .filter(s => s.type === 'pension' && s.isTaxable !== false)
        .reduce((sum, source) => sum + source.amount, 0);

    // 2. Other Taxable Income: Taxed normally without Pshur (rent, other taxable)
    const otherTaxableIncome = activeIncome
        .filter(s => s.type !== 'pension' && s.type !== 'nationalInsurance' && s.isTaxable !== false)
        .reduce((sum, source) => sum + source.amount, 0);

    // 3. Tax Exempt Income: Bypasses tax logic entirely (National Insurance)
    const taxExemptIncome = activeIncome
        .filter(s => s.isTaxable === false || s.type === 'nationalInsurance')
        .reduce((sum, source) => sum + source.amount, 0);

    const taxCalc = calculatePensionTax(
        qualifiedPension,
        otherTaxableIncome,
        parameters,
        age,
        parameters?.retirementAge || 67
    );

    return {
        age,
        sources: activeIncome,
        totalGross,
        qualifiedPension,
        otherTaxableIncome,
        taxExemptIncome,
        nonWorkIncome,
        workIncome,
        tax: taxCalc.taxMonthly,
        totalNet: taxCalc.netMonthly + taxExemptIncome,
        effectiveTaxRate: totalGross > 0
            ? Math.round((taxCalc.taxMonthly / totalGross) * 1000) / 10
            : 0
    };
}

/**
 * Calculate retirement income summary at key ages
 * @param {PensionIncomeSource[]} incomeSources - Array of income sources
 * @param {number} retirementStartAge - Age retirement begins
 * @param {number} retirementEndAge - Age retirement planning ends
 * @param {number} capital - Capital at retirement
 * @param {number} monthlyExpenses - Monthly expenses/desired income
 * @param {number} capitalReturnRate - Annual return rate on capital
 * @returns {object} Summary by milestone ages
 */
export function calculateRetirementIncomeSummary({
    incomeSources = [],
    retirementStartAge,
    retirementEndAge,
    capital,
    monthlyExpenses,
    capitalReturnRate = 4,
    parameters = null
}) {
    // Find all unique milestone ages from income sources only
    // Collect start ages from all enabled income sources
    const milestoneAges = new Set();
    incomeSources.forEach(source => {
        if (source.enabled !== false) {
            // Add start age
            milestoneAges.add(source.startAge);
            // Add end age if defined
            if (source.endAge) {
                milestoneAges.add(source.endAge);
            }
        }
    });

    // Always include the pension summary baseline and every source change from that point on.
    // A source that already started earlier still affects the baseline income at this age.
    milestoneAges.add(retirementEndAge);

    // Sort ages
    const sortedAges = Array.from(new Set(
        Array.from(milestoneAges)
            .map(age => parseFloat(age))
            .filter(age => !isNaN(age) && age >= retirementEndAge)
    ))
        .sort((a, b) => a - b);

    // Get lump sum additions indexed by numeric age
    const lumpSumsByAge = {};
    const lumpSumItemsByAge = {};
    incomeSources.forEach(source => {
        if (source.isLumpSum && source.enabled !== false) {
            const age = parseFloat(source.startAge);
            const amount = parseFloat(source.amount) || 0;
            if (!isNaN(age) && amount > 0) {
                lumpSumsByAge[age] = (lumpSumsByAge[age] || 0) + amount;
                if (!lumpSumItemsByAge[age]) lumpSumItemsByAge[age] = [];
                lumpSumItemsByAge[age].push({
                    id: source.id,
                    name: source.name,
                    nameEn: source.nameEn || source.name,
                    amount,
                    startAge: age
                });
            }
        }
    });

    // Calculate income and accumulated capital at each milestone age
    // Start from retirementEndAge (where capital is calculated)
    let accumulatedCapital = capital;
    let previousAge = retirementEndAge;
    let cumulativeLumpSums = [];

    // Get annuity sources (excluding lump sums)
    const annuitySources = getIncomeSourcesWithProvidentAnnuities(incomeSources);

    // Track current income to use for the NEXT period's calculation
    // Start with income at retirementStartAge
    // We must calculate NI separately to account for the income test at the initial retirement age
    const nonNISources = annuitySources.filter(s => s.type !== 'nationalInsurance');
    const incomeExcludingNIInitial = calculateIncomeAtAge(nonNISources, retirementStartAge, parameters);
    const niBaseSource = annuitySources.find(s => s.type === 'nationalInsurance');
    let niAmountInitial = 0;
    let niDetailsInitial = null;

    const niSourceIsActiveAtAge = (age) => {
        if (!niBaseSource || niBaseSource.enabled === false) return false;
        const niStartAge = parseFloat(niBaseSource.startAge);
        const niEndAge = niBaseSource.endAge === null || niBaseSource.endAge === ''
            ? null
            : parseFloat(niBaseSource.endAge);
        return (isNaN(niStartAge) || age >= niStartAge) &&
            (niEndAge === null || isNaN(niEndAge) || age < niEndAge);
    };

    if (niSourceIsActiveAtAge(retirementStartAge)) {
        niDetailsInitial = calculateNationalInsurance(
            retirementStartAge,
            niBaseSource.details?.contributionYears || 35,
            parameters,
            parameters?.familyStatus || 'single',
            incomeExcludingNIInitial.workIncome
        );
        niAmountInitial = niDetailsInitial.totalMonthly;
    }

    const activeSourcesInitial = [...incomeExcludingNIInitial.sources];
    if (niAmountInitial > 0 && niBaseSource) {
        activeSourcesInitial.push({
            ...niBaseSource,
            amount: niAmountInitial
        });
    }

    let incomeAtPreviousAge = {
        ...incomeExcludingNIInitial,
        sources: activeSourcesInitial,
        totalGross: incomeExcludingNIInitial.totalGross + niAmountInitial,
        totalNet: incomeExcludingNIInitial.totalNet + niAmountInitial,
        niDetails: niDetailsInitial
    };

    const milestones = sortedAges.map((age) => {
        // Calculate income from all sources *except* National Insurance first,
        // as NI income test depends on work income at this age.
        const incomeExcludingNI = calculateIncomeAtAge(nonNISources, age, parameters);

        // Find NI source and recalculate with income test
        let niDetails = null;
        let niAmount = 0;

        if (niSourceIsActiveAtAge(age)) {
            const niClaimAge = parseFloat(niBaseSource.startAge);
            const niParams = !isNaN(niClaimAge) ? { ...(parameters || {}), niStartAge: niClaimAge } : parameters;
            niDetails = calculateNationalInsurance(
                age,
                niBaseSource.details?.contributionYears || 35,
                niParams,
                parameters?.familyStatus || 'single',
                incomeExcludingNI.workIncome // Per Israeli law, income test only applies to work income
            );
            niAmount = niDetails.totalMonthly;
        }

        // Combining income excluding NI with the (potentially adjusted) NI amount
        const totalGrossAtAge = incomeExcludingNI.totalGross + niAmount;
        // NI is generally tax-exempt, so add directly to net
        const totalNetAtAge = incomeExcludingNI.totalNet + niAmount;

        // Add NI to the active sources list so it shows up in UI badges
        const activeSources = [...incomeExcludingNI.sources];
        if (niAmount > 0 && niBaseSource) {
            activeSources.push({
                ...niBaseSource,
                amount: niAmount
            });
        }

        const currentMilestoneIncome = {
            ...incomeExcludingNI,
            sources: activeSources,
            totalGross: totalGrossAtAge,
            totalNet: totalNetAtAge,
            niDetails
        };

        const monthlyDeficit = monthlyExpenses - totalNetAtAge;

        // Calculate years since last milestone (or from retirementStartAge)
        const yearsSincePrevious = age - previousAge;

        // Calculate income for the PREVIOUS period (from previousAge to this age)
        // During this period, income was at the level it was at previousAge, not at 'age'
        if (yearsSincePrevious > 0) {
            // Income during the previous period (before this milestone's income kicks in)
            const previousMonthlyDeficit = monthlyExpenses - incomeAtPreviousAge.totalNet;

            const monthlyRate = Math.pow(1 + Math.max(-99.99, capitalReturnRate) / 100, 1 / 12) - 1;
            const months = Math.round(yearsSincePrevious * 12);

            // Apply interest and deficit/surplus each month; clamp at 0 so debt doesn't eat future lump sums
            for (let m = 0; m < months; m++) {
                accumulatedCapital = Math.max(0, accumulatedCapital * (1 + monthlyRate) - previousMonthlyDeficit);
            }
        }

        // Add any lump sum at this age
        if (lumpSumsByAge[age]) {
            accumulatedCapital += lumpSumsByAge[age];
            cumulativeLumpSums = [...cumulativeLumpSums, ...(lumpSumItemsByAge[age] || [])];
        }

        // Ensure capital doesn't go below 0 for display
        const displayCapital = Math.max(0, Math.round(accumulatedCapital));
        const totalLumpSumsCapital = cumulativeLumpSums.reduce((sum, item) => sum + item.amount, 0);
        const portfolioCapital = Math.max(0, displayCapital - Math.round(totalLumpSumsCapital));
        const capitalBreakdown = [
            ...(portfolioCapital > 0 ? [{
                id: 'base_portfolio',
                isPortfolio: true,
                name: 'הון מתיק השקעות',
                nameEn: 'Investment Portfolio',
                amount: portfolioCapital
            }] : []),
            ...cumulativeLumpSums.map(item => ({
                ...item,
                isPortfolio: false,
                amount: Math.round(item.amount)
            }))
        ];

        const capitalDuration = calculateCapitalDuration(displayCapital, monthlyDeficit, capitalReturnRate);

        previousAge = age;
        incomeAtPreviousAge = currentMilestoneIncome;

        return {
            age,
            income: currentMilestoneIncome,
            accumulatedCapital: displayCapital,
            capitalBreakdown,
            monthlyDeficit: Math.max(0, monthlyDeficit),
            monthlySurplus: Math.max(0, -monthlyDeficit),
            capitalDuration,
            ageAtDepletion: capitalDuration.yearsUntilDepletion !== Infinity
                ? Math.round((age + capitalDuration.yearsUntilDepletion) * 10) / 10
                : null
        };
    });

    return {
        milestones,
        capital,
        monthlyExpenses,
        retirementStartAge,
        retirementEndAge
    };
}

/**
 * Create default income sources based on retirement profile
 * @param {object} inputs - Profile inputs
 * @returns {PensionIncomeSource[]} Default income sources
 */
export function createDefaultIncomeSources(inputs) {
    const retirementEndAge = parseFloat(inputs.retirementEndAge) || 67;

    // Pension starts at retirement END age (after early retirement self-funded period)
    const pensionStartAge = retirementEndAge;
    const contributionYears = Math.max(10, pensionStartAge - 22); // Assume work started at 22

    const niCalc = calculateNationalInsurance(Math.max(67, pensionStartAge), contributionYears, inputs.fiscalParameters, inputs.familyStatus);

    return [
        {
            id: 'pension_1',
            type: 'pension',
            name: 'קצבת פנסיה',
            nameEn: 'Pension Annuity',
            amount: 0,
            startAge: pensionStartAge, // Pension starts at end age
            endAge: null,
            isTaxable: true,
            enabled: true,
            isEditable: true
        },
        {
            id: 'national_insurance',
            type: 'nationalInsurance',
            name: 'ביטוח לאומי',
            nameEn: 'National Insurance',
            amount: niCalc.totalMonthly,
            startAge: Math.max(67, pensionStartAge), // NI starts at 67 minimum
            endAge: null,
            isTaxable: false,
            enabled: true,
            isEditable: true,
            autoCalculated: true,
            calculationDetails: niCalc
        }
    ];
}

/**
 * Build both month-indexed and calendarYear-averaged net pension + National Insurance income maps
 * for integrating pension sources into the main decumulation projection.
 * Applies Fisher inflation deflation to currentAsset pension returns when inflationRate > 0,
 * fixes NI deferral bonus to claim startAge, and evaluates exact mid-year eligibility.
 */
export function buildProjectedPensionSchedule(inputs, startYear, startMonth, startMonthIndex, monthsInRetirement) {
    if (!inputs?.includePensionInProjection || !Array.isArray(inputs.pensionIncomeSources) || inputs.pensionIncomeSources.length === 0) {
        return { byMonth: [], byYear: {} };
    }
    const currentAge = parseFloat(inputs.currentAge) || 30;
    const retirementStartAge = parseFloat(inputs.retirementStartAge) || 67;
    const officialAge = parseFloat(inputs.pensionOfficialRetirementAge) || 67;
    const inflationRate = parseFloat(inputs.inflationRate) || 0;
    const toRealRate = (nominal) => (
        inflationRate !== 0
            ? (((1 + (nominal || 0) / 100) / (1 + inflationRate / 100)) - 1) * 100
            : (nominal || 0)
    );
    const nominalPensionRate = parseFloat(inputs.pensionInterestRate ?? inputs.annualReturnRate) || 0;
    const realPensionReturnRate = toRealRate(nominalPensionRate);
    const contribYears = parseFloat(inputs.contributionYears) || 35;
    const familyStatus = inputs.familyStatus || 'single';
    const ignoreIncomeTest = Boolean(inputs.fiscalParameters?.ignoreIncomeTest);
    const baseParams = inputs.fiscalParameters
        ? { ...inputs.fiscalParameters, retirementAge: officialAge, officialRetirementAge: officialAge, familyStatus, ignoreIncomeTest }
        : { familyStatus, retirementAge: officialAge, officialRetirementAge: officialAge, ignoreIncomeTest };

    const projected = inputs.pensionIncomeSources
        .filter(s => s && s.enabled !== false)
        .map(s => {
            if (s.currentAsset && inflationRate !== 0 && s.currentAsset.returnRate !== undefined && s.currentAsset.returnRate !== '') {
                const realSourceRate = toRealRate(parseFloat(s.currentAsset.returnRate));
                return projectCurrentPensionSource(
                    { ...s, currentAsset: { ...s.currentAsset, returnRate: realSourceRate } },
                    currentAge,
                    officialAge,
                    realPensionReturnRate
                );
            }
            return projectCurrentPensionSource(s, currentAge, officialAge, realPensionReturnRate);
        });

    const annuitySources = getIncomeSourcesWithProvidentAnnuities(projected);
    const nonNISources = annuitySources.filter(s => s.type !== 'nationalInsurance');
    const niBaseSource = annuitySources.find(s => s.type === 'nationalInsurance');
    const niClaimAge = niBaseSource ? parseFloat(niBaseSource.startAge) : NaN;
    const niParams = !isNaN(niClaimAge) ? { ...baseParams, niStartAge: niClaimAge } : baseParams;

    const niSourceActiveAtAge = (age) => {
        if (!niBaseSource || niBaseSource.enabled === false) return false;
        const niStart = parseFloat(niBaseSource.startAge);
        const niEnd = niBaseSource.endAge === null || niBaseSource.endAge === '' ? null : parseFloat(niBaseSource.endAge);
        return (isNaN(niStart) || age >= niStart) && (niEnd === null || isNaN(niEnd) || age < niEnd);
    };

    const totalMonths = Math.max(0, Math.round(monthsInRetirement || 0));
    const byMonth = new Float64Array(totalMonths + 1);
    const yearSums = {};
    const yearCounts = {};

    for (let i = 1; i <= totalMonths; i++) {
        const mIdx = startMonthIndex + i;
        const year = startYear + Math.floor((startMonth - 1 + mIdx) / 12);
        const ageAtMonth = retirementStartAge + (i / 12);

        const incomeExclNI = calculateIncomeAtAge(nonNISources, ageAtMonth, baseParams);
        let niMonthly = 0;
        if (niSourceActiveAtAge(ageAtMonth)) {
            if (niBaseSource.autoCalculated) {
                const niRes = calculateNationalInsurance(
                    Math.floor(ageAtMonth),
                    niBaseSource.details?.contributionYears || contribYears,
                    niParams,
                    familyStatus,
                    incomeExclNI.workIncome
                );
                niMonthly = niRes.totalMonthly;
            } else {
                niMonthly = parseFloat(niBaseSource.amount) || 0;
            }
        }
        const netMonthly = Math.max(0, Math.round((incomeExclNI.totalNet || 0) + niMonthly));
        byMonth[i] = netMonthly;
        yearSums[year] = (yearSums[year] || 0) + netMonthly;
        yearCounts[year] = (yearCounts[year] || 0) + 1;
    }

    const byYear = {};
    for (const [yr, sum] of Object.entries(yearSums)) {
        const avg = Math.round(sum / (yearCounts[yr] || 1));
        if (avg > 0) byYear[yr] = avg;
    }

    return { byMonth, byYear };
}

export function buildProjectedPensionByYear(inputs, startYear, startMonth, startMonthIndex, monthsInRetirement) {
    return buildProjectedPensionSchedule(inputs, startYear, startMonth, startMonthIndex, monthsInRetirement).byYear;
}

export { NATIONAL_INSURANCE_RATES, PENSION_TAX_BRACKETS, CAPITAL_TAX_RATES, PENSION_EXEMPTION };
