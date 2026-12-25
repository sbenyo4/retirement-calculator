/**
 * Pension Income Calculator Utilities
 * מחשבון הכנסות פנסיוניות
 */

import {
    DEFAULT_NATIONAL_INSURANCE,
    DEFAULT_TAX_BRACKETS,
    DEFAULT_PENSION_EXEMPTION,
    DEFAULT_TAX_CREDIT_POINTS,
    DEFAULT_EARLY_PENSION_NI,
    getPensionExemptionForYear
} from './fiscalDefaults.js';
import { pensionRatePct } from './postPlanGrowth.js';
import { stepSavingsMonth } from './savingsStep.js';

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

/**
 * Pension exemption at `age`: with `parameters.currentAge` known, the legislated rate of the year that age
 * is reached; otherwise the entered rate.
 */
export function resolvePensionExemption(parameters, age, now = new Date()) {
    const rules = parameters?.pensionExemption || PENSION_EXEMPTION;
    const currentAge = parseFloat(parameters?.currentAge);
    const targetAge = parseFloat(age);
    if (!Number.isFinite(currentAge) || !Number.isFinite(targetAge)) return rules;
    const months = now.getMonth() + Math.round(Math.max(0, targetAge - currentAge) * 12);
    return getPensionExemptionForYear(rules, now.getFullYear() + Math.floor(months / 12));
}

/** The exemption that will apply when this plan reaches the official retirement age */
export function pensionExemptionAtOfficialAge(inputs) {
    return resolvePensionExemption(
        { ...(inputs?.fiscalParameters || {}), currentAge: inputs?.currentAge },
        parseFloat(inputs?.pensionOfficialRetirementAge) || 67
    );
}

/**
 * How pension amounts are shown:
 *  - account view (default): the shekels that will be paid. A CPI-linked annuity rises with the CPI from
 *    the day it starts.
 *  - today view: the same money in today's purchasing power, so a CPI-linked annuity stays level.
 * National Insurance and the tax brackets are always today's known values, in both views.
 * The legacy real-terms model is already in today's money, so it has only the today view.
 */
export function getPensionView(inputs, purchasingPower = false) {
    return {
        currentAge: parseFloat(inputs?.currentAge),
        inflationRate: parseFloat(inputs?.inflationRate) || 0,
        today: Boolean(purchasingPower) || inputs?.inflationModel === 'real',
    };
}

/** Money marked as already inside the savings must not be paid out a second time by its pension source. */
export function isCountedPensionSource(source) {
    return Boolean(source) && source.enabled !== false && !source.includedInSavings;
}

/** Amounts projected from a balance are in the shekels of their start age; typed amounts are in today's money. */
export function isProjectedFromBalance(source) {
    return Boolean(source?.derivedFromAsset) || (parseFloat(source?.currentAsset?.balance) || 0) > 0;
}

/** Converts a source's stored amount to what is shown at `age` in the given view */
export function getPensionAmountFactor(source, age, view) {
    const cpi = (view?.inflationRate || 0) / 100;
    if (!view || cpi === 0 || !Number.isFinite(view.currentAge) || source?.type === 'nationalInsurance') return 1;
    const yearsFromNow = Math.max(0, age - view.currentAge);
    const startAge = parseFloat(source?.startAge);
    const amountAge = isProjectedFromBalance(source) && Number.isFinite(startAge)
        ? Math.max(view.currentAge, startAge)
        : view.currentAge;
    const yearsSinceAmount = age - amountAge;
    return Math.pow(1 + cpi, view.today ? yearsSinceAmount - yearsFromNow : Math.max(0, yearsSinceAmount));
}

/** A lump sum in the given view: money projected to its payment age is deflated in the today view */
function getLumpSumFactor(age, view, projected) {
    const cpi = (view?.inflationRate || 0) / 100;
    if (!view?.today || !projected || cpi === 0 || !Number.isFinite(view.currentAge)) return 1;
    return Math.pow(1 + cpi, -Math.max(0, age - view.currentAge));
}

/** A source as listed on screen: its amounts at its start age, in the given view. Typed amounts stay as entered. */
export function showSourceInView(source, view, startAge = parseFloat(source?.startAge)) {
    if (!source || !isProjectedFromBalance(source)) return source;
    const factor = getLumpSumFactor(startAge, view, true);
    if (factor === 1 || !Number.isFinite(factor)) return source;
    const scaled = { ...source };
    for (const key of ['amount', 'projectedBalance', 'providentAnnuityAmount']) {
        if (Number.isFinite(source[key])) scaled[key] = source[key] * factor;
    }
    if (source.deferredClaim) {
        const deferredFactor = getLumpSumFactor(source.deferredClaim.startAge, view, true);
        scaled.deferredClaim = { ...source.deferredClaim, amount: source.deferredClaim.amount * deferredFactor };
    }
    return scaled;
}

// Capital gains tax rates
const CAPITAL_TAX_RATES = {
    standard: 0.25,          // 25% standard capital gains tax
    realEstate: 0.25,        // Real estate capital gains (with exemptions)
    pensionExemption: 0.35   // 35% of pension lump sum is tax-exempt
};

/**
 * National Insurance contribution years with a default only for missing / invalid input.
 * A real 0 stays 0 (it must not silently become the 35-year default).
 * @param {*} value
 * @param {number} fallback
 * @returns {number}
 */
export function resolveContributionYears(value, fallback = 35) {
    if (value === undefined || value === null || value === '') return fallback;
    const n = parseFloat(value);
    return Number.isFinite(n) ? Math.max(0, n) : fallback;
}

export function getNationalInsuranceSourceParameters(source, parameters) {
    if (!source) return parameters;
    return {
        ...parameters,
        niStartAge: source.startAge,
        niQualifiedDeferralYears: source.niQualifiedDeferralYears,
        niHealthInsuranceDeduction: source.niHealthInsuranceDeduction,
    };
}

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
    const isCouple = status === 'couple' || status === 'couple_child';
    const thresholdKey = isCouple ? 'couple' : 'single';
    const threshold = rates.incomeTestThreshold[thresholdKey]
        || NATIONAL_INSURANCE_RATES.incomeTestThreshold[thresholdKey];

    // Eligibility check - Old Age pension starts at official retirement age (default 67)
    const eligibilityAge = Number(parameters?.officialRetirementAge) >= 60 && Number(parameters?.officialRetirementAge) <= 70
        ? Number(parameters.officialRetirementAge)
        : 67;
    if (age < eligibilityAge) {
        return {
            basePension: 0, seniorityBonus: 0, seniorityBonusPercent: 0,
            deferralBonus: 0, deferralBonusPercent: 0, totalMonthly: 0, netMonthly: 0, healthInsuranceDeduction: 0,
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

    // Effective base pension (includes age 80+ supplement before seniority & deferral bonuses per BTL rules)
    const basePension = rawBase + (age >= 80 ? (rates.baseRates.age80PlusAddon || 103) : 0);

    // Seniority bonus (Amendment 200, effective 2019): 2% per year from year 1, capped at 50% (25 years)
    const seniorityYears = Math.max(0, Math.min(contributionYears, 25));
    const seniorityBonusPercent = Math.round(seniorityYears * seniorityRate);
    const seniorityBonus = basePension * (seniorityBonusPercent / 100);

    // Count qualifying years supplied by the user. Claim age only limits how many can count.
    const rawClaimAge = Number(parameters?.niStartAge);
    const claimAge = Number.isFinite(rawClaimAge) && rawClaimAge >= eligibilityAge ? rawClaimAge : eligibilityAge;
    const effectiveDeferralEndAge = Math.min(claimAge, 70);
    const elapsedYears = Math.floor((Math.round(effectiveDeferralEndAge * 12) - Math.round(eligibilityAge * 12)) / 12);
    const qualifyingYears = Math.max(0, parseInt(parameters?.niQualifiedDeferralYears, 10) || 0);
    const deferralYears = Math.min(elapsedYears, qualifyingYears);
    const deferralBonusPercent = Math.round(deferralYears * deferralRate);
    const deferralBonus = (basePension + seniorityBonus) * (deferralBonusPercent / 100);

    let totalMonthly = Math.round(basePension + seniorityBonus + deferralBonus);
    let incomeTestApplied = false;
    let reductionAmount = 0;

    // Income Test (Mivchan Hakhnasot) - Applied between eligibilityAge and 70 (work income only)
    // Per Israeli NI rules: 60% gradual reduction above workEarningsLimit, 0 above threshold.
    const workLimitKey = isCouple ? 'coupleWorkEarningsLimit' : 'workEarningsLimit';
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

    const healthInsuranceRates = {
        ...NATIONAL_INSURANCE_RATES.healthInsuranceMonthly,
        ...niParams.healthInsuranceMonthly,
    };
    const healthOverride = parseFloat(parameters?.niHealthInsuranceDeduction);
    const healthInsuranceDeduction = Math.min(totalMonthly, Number.isFinite(healthOverride)
        ? Math.max(0, healthOverride)
        : healthInsuranceRates[isCouple ? 'couple' : 'single']);
    return {
        basePension: Math.round(basePension),
        seniorityBonus: Math.round(seniorityBonus),
        seniorityBonusPercent,
        deferralBonus: Math.round(deferralBonus),
        deferralBonusPercent,
        totalMonthly: Math.max(0, totalMonthly),
        healthInsuranceDeduction,
        netMonthly: totalMonthly - healthInsuranceDeduction,
        incomeTest: { applied: incomeTestApplied, threshold, otherIncome, reductionAmount },
        details: { contributionYears, age, familyStatus: status }
    };
}

/**
 * Calculate mandatory Israeli National Insurance + Health Insurance deductions on EARLY pension
 * (received before official retirement age, e.g. age 60–66 for men).
 * Per Bituach Leumi 2026 rules (assuming no special exemption):
 *   - 4.25% up to ₪7,703/mo (60% of average wage)
 *   - 11.96% from ₪7,703/mo up to ₪51,910/mo (max insurable income)
 * Drops to ₪0 once `age >= officialRetirementAge`.
 */
export function calculateEarlyPensionNIDeduction(qualifiedPensionMonthly, age, officialRetirementAge = 67, parameters = null) {
    const gross = Math.max(0, Number(qualifiedPensionMonthly) || 0);
    if (gross <= 0 || !Number.isFinite(age) || age >= officialRetirementAge) {
        return { totalMonthly: 0, reducedBracketAmount: 0, regularBracketAmount: 0, effectiveRate: 0 };
    }
    const rules = {
        ...DEFAULT_EARLY_PENSION_NI,
        ...(parameters?.earlyPensionNI || {}),
    };
    const reducedCeiling = Math.max(0, Number(rules.reducedCeiling) || DEFAULT_EARLY_PENSION_NI.reducedCeiling);
    const maxCeiling = Math.max(reducedCeiling, Number(rules.maxCeiling) || DEFAULT_EARLY_PENSION_NI.maxCeiling);
    const reducedRate = Math.max(0, Number(rules.reducedRate) || DEFAULT_EARLY_PENSION_NI.reducedRate);
    const regularRate = Math.max(0, Number(rules.regularRate) || DEFAULT_EARLY_PENSION_NI.regularRate);

    const insurable = Math.min(gross, maxCeiling);
    const inReduced = Math.min(insurable, reducedCeiling);
    const inRegular = Math.max(0, insurable - reducedCeiling);
    const reducedBracketAmount = inReduced * reducedRate;
    const regularBracketAmount = inRegular * regularRate;
    const totalMonthly = reducedBracketAmount + regularBracketAmount;
    return {
        totalMonthly: Math.round(totalMonthly),
        reducedBracketAmount: Math.round(reducedBracketAmount),
        regularBracketAmount: Math.round(regularBracketAmount),
        effectiveRate: gross > 0 ? Math.round((totalMonthly / gross) * 1000) / 10 : 0,
    };
}

export function getClampedForm161dCommutation(parameters) {
    const rawCommutation = Math.max(0, parseFloat(parameters?.form161d?.commutationAmount) || 0);
    if (rawCommutation <= 0) return 0;
    const officialAge = parseFloat(parameters?.officialRetirementAge ?? parameters?.retirementAge) || 67;
    const exemptionRules = resolvePensionExemption(parameters, officialAge);
    const totalBasket = (exemptionRules?.maxMonthly || PENSION_EXEMPTION.maxMonthly) * 180;
    const pastSev = Math.max(0, parseFloat(parameters?.form161d?.pastExemptSeverance) || 0);
    const maxAllowedCommutation = Math.max(0, totalBasket - pastSev * 1.35);
    return Math.min(rawCommutation, maxAllowedCommutation);
}

/**
 * A Form 161d commutation from a provident fund ('provident' source) does not bring new money:
 * it withdraws money already in the fund, tax-exempt via the exemption basket. When such a fund
 * is listed as a capital source (Masleka import creates one for every provident / study fund),
 * that source already carries the money and the commutation must not be added on top of it.
 * Only when no capital source is listed is the commutation amount the sole representation.
 */
export function isCommutationCoveredByCapitalSources(form161d, incomeSources = []) {
    if (form161d?.commutationSource === 'pension') return false;
    return (Array.isArray(incomeSources) ? incomeSources : []).some(s => s && s.enabled !== false && (
        s.isLumpSum || s.type === 'capital' ||
        s.currentAsset?.kind === 'provident' || s.currentAsset?.kind === 'severance'
    ));
}

/**
 * Annuity coefficient used to convert a 161d commutation taken from the pension fund into a
 * monthly annuity reduction: explicit form161d.pensionCoefficient, else the coefficient of the
 * qualifying pension source (manual or auto-calculated from the current asset), else 200.
 */
function getCommutationCoefficient(parameters, qualifiedSources = []) {
    const explicit = parseFloat(parameters?.form161d?.pensionCoefficient);
    if (Number.isFinite(explicit) && explicit >= 100) return explicit;
    for (const s of qualifiedSources) {
        const c = parseFloat(s.appliedCoefficient ?? s.currentAsset?.coefficient);
        if (Number.isFinite(c) && c >= 100) return c;
    }
    return 200;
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
    const exemptionRules = resolvePensionExemption(parameters, age);

    let exemptionAmount = 0;
    const isPensionAge = age !== null && age >= retirementAge;

    if (isPensionAge && qualifiedPension > 0) {
        // Apply Israeli Form 161d (קיבוע זכויות) exempt capital basket if configured
        const totalBasket = exemptionRules.maxMonthly * 180;
        const pastSev = Math.max(0, parseFloat(parameters?.form161d?.pastExemptSeverance) || 0);
        // Same clamped amount as the annuity reduction / lump sum (cannot exceed the remaining basket)
        const commutation = getClampedForm161dCommutation(parameters);
        const remainingBasket = Math.max(0, totalBasket - pastSev * 1.35 - commutation);
        const effectiveMaxMonthly = Math.min(exemptionRules.maxMonthly, remainingBasket / 180);
        // Section 9A: monthly exempt ceiling (exemption rate × qualifying pension ceiling) applies up to actual pension
        exemptionAmount = Math.min(qualifiedPension, effectiveMaxMonthly);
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
export function calculateCapitalDuration(capital, monthlyDeficit, annualReturnRate = 4, capitalGainsTaxRate = 0, initialPrincipalRatio = 1, rateAtMonth = () => annualReturnRate) {
    if (monthlyDeficit <= 0) {
        // No deficit - capital lasts forever (or there's a surplus)
        return {
            yearsUntilDepletion: Infinity,
            ageAtDepletion: null,
            remainingCapital: capital,
            monthlyDeficit
        };
    }

    const taxDecimal = Math.min(0.99, Math.max(0, (parseFloat(capitalGainsTaxRate) || 0) / 100));
    const safePrincipalRatio = Math.min(1, Math.max(0, Number.isFinite(initialPrincipalRatio) ? initialPrincipalRatio : 1));
    let remainingCapital = capital;
    let principal = Math.max(0, capital) * safePrincipalRatio;
    let months = 0;
    const maxMonths = 100 * 12; // Cap at 100 years

    while (remainingCapital > 0 && months < maxMonths) {
        // Add interest (growth compounds pre-tax; principal stays fixed)
        remainingCapital *= Math.pow(1 + Math.max(-99.99, rateAtMonth(months)) / 100, 1 / 12);
        // Gross up deficit for deferred capital gains tax on the profit portion
        let grossWithdrawal = monthlyDeficit;
        if (taxDecimal > 0 && remainingCapital > 0) {
            const profitRatio = Math.max(0, Math.min(1, (remainingCapital - principal) / remainingCapital));
            const effTax = profitRatio * taxDecimal;
            grossWithdrawal = effTax < 1 ? monthlyDeficit / (1 - effTax) : monthlyDeficit;
        }
        const principalRatio = remainingCapital > 0 ? Math.min(1, principal / remainingCapital) : 0;
        remainingCapital -= grossWithdrawal;
        principal = Math.max(0, principal - grossWithdrawal * principalRatio);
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
export const MIN_LEGAL_ANNUITY_AGE = 60;
export const MAX_ANNUITY_AGE = 75;

/**
 * Calibrated Israeli actuarial annuity conversion factor (months) by claiming age (55..75).
 * Reflects conditional remaining life expectancy discounted at ~2.8% net real actuarial rate
 * (~200 at 67, ~231 at 60, ~186 at 70).
 */
export function actuarialAnnuityCoefficient(age) {
    const clampedAge = Math.max(55, Math.min(75, Number(age) || 67));
    const expectedDeathAge = 86.5 + (clampedAge - 60) * 0.30;
    const years = Math.max(10, expectedDeathAge - clampedAge);
    const r = 0.028;
    const pvFactorYears = (1 - Math.pow(1 + r, -years)) / r;
    return Math.round(pvFactorYears * 12 * 1.04);
}

/**
 * Returns true if a pension income source represents an annuity whose start age
 * is governed by the Israeli statutory minimum annuity age (60).
 */
export function isAnnuityPensionSource(source) {
    if (!source || source.isLumpSum) return false;
    if (source.type === 'nationalInsurance' || source.type === 'capital' || source.type === 'work' || source.type === 'rent') {
        return false;
    }
    if (source.currentAsset) {
        if (source.currentAsset.kind === 'pension') return true;
        if (source.currentAsset.kind === 'provident' && (parseFloat(source.currentAsset.targetAnnuity) || 0) > 0) return true;
        return false;
    }
    return source.type === 'pension' || source.type === 'managersInsurance';
}

/** Yearly return above inflation (%) */
export function toRealRatePct(nominalPct, inflationPct) {
    const inflation = parseFloat(inflationPct) || 0;
    return inflation !== 0 ? ((1 + nominalPct / 100) / (1 + inflation / 100) - 1) * 100 : nominalPct;
}

/**
 * Updates an annuity source's start age (clamped to Israeli legal minimum age 60..75),
 * actuarially adjusting its conversion coefficient relative to its preserved base anchor
 * `(baseStartAge, baseCoefficient)` so shifting back and forth never drifts due to rounding,
 * and re-projecting its balance and monthly gross annuity.
 */
export function adjustPensionSourceStartAge(source, nextStartAge, {
    inflationRate = 0,
    currentAge = null,
    defaultReturnRate = 4,
    officialAge = 67,
    earlyClaimFraction = undefined,
    deferredStartAge = undefined,
} = {}) {
    if (!source) return source;
    const parsedNext = parseFloat(nextStartAge);
    if (!Number.isFinite(parsedNext)) return source;

    const isAnnuity = isAnnuityPensionSource(source);
    const minAllowed = isAnnuity ? MIN_LEGAL_ANNUITY_AGE : 0;
    const clampedAge = Math.round(Math.max(minAllowed, Math.min(MAX_ANNUITY_AGE, parsedNext)));
    const curStartAge = parseFloat(source.startAge) || officialAge;

    if (!isAnnuity) {
        return { ...source, startAge: clampedAge };
    }

    const baseStartAge = parseFloat(source.currentAsset?.baseStartAge ?? source.baseStartAge) || curStartAge;
    const rawDeferred = deferredStartAge !== undefined
        ? parseFloat(deferredStartAge)
        : (parseFloat(source.deferredStartAge) || baseStartAge);
    const minDeferredAge = Math.min(MAX_ANNUITY_AGE, Math.max(MIN_LEGAL_ANNUITY_AGE, clampedAge + 1));
    const effectiveDeferredAge = Number.isFinite(rawDeferred)
        ? Math.round(Math.max(minDeferredAge, Math.min(MAX_ANNUITY_AGE, rawDeferred)))
        : Math.max(minDeferredAge, baseStartAge);

    const rawFrac = earlyClaimFraction !== undefined
        ? parseFloat(earlyClaimFraction)
        : (parseFloat(source.earlyClaimFraction) || 1);
    const canSplit = clampedAge < effectiveDeferredAge && clampedAge < baseStartAge;
    const effectiveFraction = canSplit && Number.isFinite(rawFrac)
        ? Math.max(0.05, Math.min(1, Math.round(rawFrac * 100) / 100))
        : 1;
    const coeffRatio = actuarialAnnuityCoefficient(clampedAge) / actuarialAnnuityCoefficient(baseStartAge);

    if (source.currentAsset && (parseFloat(source.currentAsset.balance) || 0) > 0) {
        const curCoeff = parseFloat(source.currentAsset.coefficient) || parseFloat(source.pensionCoefficient) || 0;
        const baseAutoCoeff = Math.round((Math.max(baseStartAge + 20, 87) - baseStartAge) * 12);
        const baseCoeff = parseFloat(source.currentAsset.baseCoefficient) || (curCoeff > 0 ? curCoeff : baseAutoCoeff);
        const adjustedCoeff = clampedAge === baseStartAge
            ? Math.round(baseCoeff)
            : Math.max(100, Math.round(baseCoeff * coeffRatio));

        const updatedDraft = {
            ...source,
            startAge: clampedAge,
            earlyClaimFraction: effectiveFraction,
            deferredStartAge: effectiveFraction < 1 ? effectiveDeferredAge : null,
            pensionCoefficient: adjustedCoeff,
            currentAsset: {
                ...source.currentAsset,
                baseStartAge,
                baseCoefficient: Math.round(baseCoeff),
                coefficient: adjustedCoeff,
            },
        };
        const projected = projectCurrentPensionSource(updatedDraft, currentAge, officialAge, defaultReturnRate);
        const {
            projectedBalance: _projectedBalance,
            appliedCoefficient: _appliedCoefficient,
            appliedReturnRate: _appliedReturnRate,
            coefficientCalculated: _coefficientCalculated,
            autoCalculated: _autoCalculated,
            ...cleanProjected
        } = projected;
        return {
            ...cleanProjected,
            calculated: source.calculated ?? true,
            pensionCoefficient: adjustedCoeff,
            earlyClaimFraction: effectiveFraction,
            deferredStartAge: effectiveFraction < 1 ? effectiveDeferredAge : null,
        };
    }

    // Manual annuity source without currentAsset: scale amount by compounding + actuarial coefficient
    const baseAmount = parseFloat(source.baseAmount) || parseFloat(source.amount) || 0;
    const yearsShift = clampedAge - baseStartAge;
    const nominalRatePct = Number.isFinite(parseFloat(defaultReturnRate)) ? parseFloat(defaultReturnRate) : 4;
    // A typed amount is in today's money, so it shifts at the return above inflation
    const ratePct = toRealRatePct(nominalRatePct, inflationRate);
    const fullShiftedAmount = clampedAge === baseStartAge
        ? Math.round(baseAmount)
        : Math.max(0, Math.round((baseAmount * Math.pow(1 + ratePct / 100, yearsShift)) / coeffRatio));
    const curCoeff = parseFloat(source.pensionCoefficient) || actuarialAnnuityCoefficient(baseStartAge);
    const baseCoeff = parseFloat(source.baseCoefficient) || curCoeff;
    const adjustedCoeff = clampedAge === baseStartAge
        ? Math.round(baseCoeff)
        : Math.max(100, Math.round(baseCoeff * coeffRatio));

    const deferredFraction = Math.round((1 - effectiveFraction) * 100) / 100;
    const deferredCoeffRatio = actuarialAnnuityCoefficient(effectiveDeferredAge) / actuarialAnnuityCoefficient(baseStartAge);
    const deferredCoeff = effectiveDeferredAge === baseStartAge
        ? Math.round(baseCoeff)
        : Math.max(100, Math.round(baseCoeff * deferredCoeffRatio));
    const deferredYearsShift = effectiveDeferredAge - baseStartAge;
    const deferredFullAmount = effectiveDeferredAge === baseStartAge
        ? Math.round(baseAmount)
        : Math.max(0, Math.round((baseAmount * Math.pow(1 + ratePct / 100, deferredYearsShift)) / deferredCoeffRatio));
    const deferredClaim = deferredFraction > 0 && clampedAge < effectiveDeferredAge
        ? {
            startAge: effectiveDeferredAge,
            amount: Math.round(deferredFullAmount * deferredFraction),
            coefficient: deferredCoeff,
            fraction: deferredFraction,
        }
        : null;

    return {
        ...source,
        startAge: clampedAge,
        baseStartAge,
        baseAmount,
        baseCoefficient: Math.round(baseCoeff),
        pensionCoefficient: adjustedCoeff,
        earlyClaimFraction: effectiveFraction,
        deferredStartAge: deferredClaim ? effectiveDeferredAge : null,
        amount: Math.round(fullShiftedAmount * effectiveFraction),
        deferredClaim,
    };
}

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
    const parsedSourceRate = source.currentAsset.returnRate != null && source.currentAsset.returnRate !== ''
        ? parseFloat(source.currentAsset.returnRate)
        : NaN;
    const sourceReturnRate = Number.isFinite(parsedSourceRate)
        ? parsedSourceRate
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

    // Support partial early claiming: if earlyClaimFraction < 1 and startAge < deferredAge,
    // split balance into early slice (compounded to startAge, divided by coefficient)
    // and deferred slice (compounded to deferredAge, divided by actuarial coefficient at deferredAge).
    const parsedEarlyFrac = parseFloat(source.earlyClaimFraction);
    const baseStartAge = parseFloat(source.currentAsset?.baseStartAge);
    const effectiveDeferredAge = parseFloat(source.deferredStartAge) || baseStartAge;
    const isPartialEarly = Number.isFinite(parsedEarlyFrac) && parsedEarlyFrac > 0 && parsedEarlyFrac < 0.999
        && Number.isFinite(effectiveDeferredAge) && effectiveDeferredAge > startAge;

    if (isPartialEarly) {
        const earlyBalance = projectedBalance * parsedEarlyFrac;
        const deferredFrac = Math.round((1 - parsedEarlyFrac) * 100) / 100;
        const yearsToDeferred = Math.max(0, effectiveDeferredAge - projectionAge);
        const deferredProjectedBalance = (balance * deferredFrac) * Math.pow(1 + (!isNaN(sourceReturnRate) ? sourceReturnRate : 0) / 100, yearsToDeferred);
        const anchorAge = Number.isFinite(baseStartAge) ? baseStartAge : effectiveDeferredAge;
        const baseCoeff = parseFloat(source.currentAsset?.baseCoefficient) || Math.round((Math.max(anchorAge + 20, 87) - anchorAge) * 12);
        const deferredCoeffRatio = actuarialAnnuityCoefficient(effectiveDeferredAge) / actuarialAnnuityCoefficient(anchorAge);
        const deferredCoeff = effectiveDeferredAge === anchorAge
            ? Math.round(baseCoeff)
            : Math.max(100, Math.round(baseCoeff * deferredCoeffRatio));
        const deferredAmount = deferredCoeff > 0 ? Math.round(deferredProjectedBalance / deferredCoeff) : 0;

        return {
            ...source,
            type: 'pension',
            amount: coefficient > 0 ? Math.round(earlyBalance / coefficient) : 0,
            isLumpSum: false,
            isTaxable: true,
            projectedBalance: Math.round(earlyBalance),
            appliedCoefficient: coefficient,
            appliedReturnRate: !isNaN(sourceReturnRate) ? sourceReturnRate : 0,
            coefficientCalculated: !(manualCoefficient > 0),
            deferredClaim: deferredAmount > 0 ? {
                startAge: effectiveDeferredAge,
                amount: deferredAmount,
                coefficient: deferredCoeff,
                fraction: deferredFrac,
                projectedBalance: Math.round(deferredProjectedBalance),
            } : null,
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
        coefficientCalculated: !(manualCoefficient > 0),
        deferredClaim: null,
    };
}

export function getIncomeSourcesWithProvidentAnnuities(incomeSources) {
    return incomeSources.flatMap(source => {
        const providentAnnuityAmount = !source.derivedFromProvident && source.currentAsset?.kind === 'provident'
            ? parseFloat(source.providentAnnuityAmount) || 0
            : 0;
        const hasDeferred = !source.derivedDeferredClaim && !source.deferredClaimExpanded
            && source.deferredClaim && source.deferredClaim.amount > 0
            && source.deferredClaim.startAge > (parseFloat(source.startAge) || 0);
        const sources = source.isLumpSum
            ? []
            : [hasDeferred ? { ...source, deferredClaimExpanded: true } : source];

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

        if (hasDeferred) {
            const pct = Math.round((source.deferredClaim.fraction || 0) * 100);
            sources.push({
                ...source,
                id: `${source.id}__deferred`,
                _parentId: source.id,
                name: `${source.name} (${pct}% יתרה)`,
                nameEn: `${source.nameEn || source.name} (${pct}% deferred)`,
                type: 'pension',
                amount: source.deferredClaim.amount,
                startAge: source.deferredClaim.startAge,
                pensionCoefficient: source.deferredClaim.coefficient,
                isLumpSum: false,
                isTaxable: true,
                deferredClaim: null,
                deferredClaimExpanded: true,
                earlyClaimFraction: 1,
                derivedFromAsset: isProjectedFromBalance(source),
                currentAsset: null,
                derivedDeferredClaim: true,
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
    const view = parameters?.pensionView;
    const activeAsEntered = getIncomeSourcesWithProvidentAnnuities(incomeSources).filter(source => {
        const startAge = parseFloat(source.startAge);
        const endAge = source.endAge === null || source.endAge === ''
            ? null
            : parseFloat(source.endAge);
        const startOk = isNaN(startAge) || age >= startAge;
        const endOk = endAge === null || isNaN(endAge) || age < endAge;
        return startOk && endOk && source.enabled !== false;
    });
    const activeIncome = view
        ? activeAsEntered.map(source => ({ ...source, amount: source.amount * getPensionAmountFactor(source, age, view) }))
        : activeAsEntered;

    const totalGross = activeIncome.reduce((sum, source) => sum + source.amount, 0);

    // Separate work vs non-work income for NI income test
    // Per Israeli law, the income test (age 67-70) only applies to WORK income
    const nonWorkIncome = activeIncome
        .filter(s => s.type !== 'work' && s.type !== 'nationalInsurance')
        .reduce((sum, source) => sum + source.amount, 0);

    // Used only for the National Insurance income test, whose thresholds are today's: amounts as entered
    const workIncome = activeAsEntered
        .filter(s => s.type === 'work')
        .reduce((sum, source) => sum + source.amount, 0);

    // Differentiate components for tax calculation
    // 1. Qualified Pension: Eligible for Pshur
    const qualifiedSources = activeIncome.filter(s => s.type === 'pension' && s.isTaxable !== false);
    const qualifiedPension = qualifiedSources.reduce((sum, source) => sum + source.amount, 0);

    // 2. Other Taxable Income: Taxed normally without Pshur (rent, other taxable)
    const otherTaxableIncome = activeIncome
        .filter(s => s.type !== 'pension' && s.type !== 'nationalInsurance' && s.isTaxable !== false)
        .reduce((sum, source) => sum + source.amount, 0);

    // 3. Tax Exempt Income: Bypasses tax logic entirely (National Insurance)
    const taxExemptIncome = activeIncome
        .filter(s => s.isTaxable === false || s.type === 'nationalInsurance')
        .reduce((sum, source) => sum + source.amount, 0);

    // If Form 161d commutation is taken out of the pension fund itself, reduce qualifying monthly annuity at official retirement age+
    const officialRetAge = parseFloat(parameters?.officialRetirementAge ?? parameters?.retirementAge) || 67;
    const pensionCommutation = (parameters?.form161d?.commutationSource === 'pension' && age >= officialRetAge)
        ? getClampedForm161dCommutation(parameters)
        : 0;
    const pensionAnnuityReduction = pensionCommutation > 0
        ? Math.min(qualifiedPension, (pensionCommutation / getCommutationCoefficient(parameters, qualifiedSources))
            // The commuted slice would have been paid from the official age, CPI-linked like the rest
            * getPensionAmountFactor({ derivedFromAsset: true, startAge: officialRetAge }, age, view))
        : 0;
    const effectiveQualifiedPension = Math.max(0, qualifiedPension - pensionAnnuityReduction);
    const effectiveTotalGross = Math.max(0, totalGross - pensionAnnuityReduction);

    const taxCalc = calculatePensionTax(
        effectiveQualifiedPension,
        otherTaxableIncome,
        parameters,
        age,
        officialRetAge
    );

    const earlyNIDeduction = calculateEarlyPensionNIDeduction(
        effectiveQualifiedPension,
        age,
        officialRetAge,
        parameters
    );
    const totalDeductions = taxCalc.taxMonthly + earlyNIDeduction.totalMonthly;
    const totalNet = Math.max(0, taxCalc.netMonthly - earlyNIDeduction.totalMonthly) + taxExemptIncome;

    return {
        age,
        sources: activeIncome,
        totalGross: effectiveTotalGross,
        qualifiedPension: effectiveQualifiedPension,
        otherTaxableIncome,
        taxExemptIncome,
        nonWorkIncome,
        workIncome,
        tax: taxCalc.taxMonthly,
        earlyPensionNIDeduction: earlyNIDeduction.totalMonthly,
        totalDeductions,
        totalNet,
        effectiveTaxRate: effectiveTotalGross > 0
            ? Math.round((totalDeductions / effectiveTotalGross) * 1000) / 10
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
 * @param {object} postPlan - The savings after the plan (simulatePostPlanSavings). Every screen passes it, so capital, target and
 *   draw are the same everywhere. Without it they follow `capital`, `monthlyExpenses` and the return rate given here.
 * @returns {object} Summary by milestone ages
 */
export function calculateRetirementIncomeSummary({
    incomeSources: allSources = [],
    retirementStartAge,
    retirementEndAge,
    // End balance of the main projection. It already includes pension money paid before retirementEndAge.
    capital,
    monthlyExpenses,
    capitalReturnRate = 4,
    postPlan = null,
    // Optional: yearly rate (%) by age, when it changes after the plan ends (getPostPlanGrowth().rateAt)
    rateAtAge = () => capitalReturnRate,
    parameters = null,
    // Optional: lump sums dated before the current age are treated as already received
    currentAge = null,
    // Optional: capital gains tax rate (%) applied to profit portion of deficit withdrawals
    capitalGainsTaxRate = 0,
    // Optional: per-year income target overrides, additional yearly income & lifeEvents (for overlapping years)
    yearlyIncomeOverrides = null,
    additionalYearlyIncome = null,
    lifeEvents = null
}) {
    const incomeSources = allSources.filter(isCountedPensionSource);
    const view = parameters?.pensionView;
    // Income targets and extra income are fixed account shekels, so the today view deflates them too
    const yearlyAmountToView = (amount, yearsFromNow) => (view?.today
        ? amount * Math.pow(1 + (view.inflationRate || 0) / 100, -Math.max(0, yearsFromNow))
        : amount);
    // Find all unique milestone ages from income sources only
    // Collect start ages from all enabled income sources
    const milestoneAges = new Set();
    incomeSources.forEach(source => {
        if (source.enabled !== false) {
            // Add start age
            milestoneAges.add(source.startAge);
            if (source.deferredClaim?.amount > 0 && source.deferredClaim?.startAge) {
                milestoneAges.add(source.deferredClaim.startAge);
            }
            // Add end age if defined
            if (source.endAge) {
                milestoneAges.add(source.endAge);
            }
        }
    });

    // Always include the pension summary baseline and every source change from that point on.
    // A source that already started earlier still affects the baseline income at this age.
    milestoneAges.add(retirementEndAge);
    const form161dAge = parseFloat(parameters?.officialRetirementAge ?? parameters?.retirementAge) || 67;
    const form161dCommutation = getClampedForm161dCommutation(parameters)
        * getLumpSumFactor(form161dAge, view, true);
    if (form161dCommutation > 0 && form161dAge >= retirementEndAge) {
        milestoneAges.add(form161dAge);
    }

    // If National Insurance is active and work income spans across age 70, add age 70 as a milestone
    // because the Israeli NI income test expires at age 70 and full NI pension kicks in.
    const hasEnabledNI = incomeSources.some(s => s && s.enabled !== false && s.type === 'nationalInsurance');
    const hasWorkSpanning70 = !parameters?.ignoreIncomeTest && incomeSources.some(s => {
        if (!s || s.enabled === false || s.type !== 'work' || !(parseFloat(s.amount) > 0)) return false;
        const sStart = parseFloat(s.startAge);
        const sEnd = s.endAge === null || s.endAge === '' ? null : parseFloat(s.endAge);
        return (isNaN(sStart) || sStart < 70) && (sEnd === null || isNaN(sEnd) || sEnd > 70);
    });
    if (hasEnabledNI && hasWorkSpanning70 && 70 >= retirementEndAge) {
        milestoneAges.add(70);
    }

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
            const sourceAge = parseFloat(source.startAge);
            const rawAmount = parseFloat(source.amount) || 0;
            if (isNaN(sourceAge) || rawAmount <= 0) return;
            // Paid before the plan ends: already inside `capital`
            if (sourceAge < retirementEndAge) return;
            const parsedCurrentAge = parseFloat(currentAge);
            if (Number.isFinite(parsedCurrentAge) && sourceAge < parsedCurrentAge) return;
            const age = sourceAge;
            const amount = rawAmount * getLumpSumFactor(sourceAge, view, isProjectedFromBalance(source));
            lumpSumsByAge[age] = (lumpSumsByAge[age] || 0) + amount;
            if (!lumpSumItemsByAge[age]) lumpSumItemsByAge[age] = [];
            lumpSumItemsByAge[age].push({
                id: source.id,
                name: source.name,
                nameEn: source.nameEn || source.name,
                amount,
                startAge: sourceAge
            });
        }
    });
    const commutationInCapital = parameters?.form161d?.commutationSource === 'pension' && form161dAge < retirementEndAge;
    const commutationInCapitalSources = isCommutationCoveredByCapitalSources(parameters?.form161d, allSources);
    if (form161dCommutation > 0 && !commutationInCapital && !commutationInCapitalSources) {
        const effective161dAge = Math.max(form161dAge, retirementEndAge);
        lumpSumsByAge[effective161dAge] = (lumpSumsByAge[effective161dAge] || 0) + form161dCommutation;
        if (!lumpSumItemsByAge[effective161dAge]) lumpSumItemsByAge[effective161dAge] = [];
        lumpSumItemsByAge[effective161dAge].push({
            id: 'form161d_commutation',
            name: 'היוון 161ד (פטור ממס)',
            nameEn: 'Form 161d Commutation (tax-free)',
            amount: form161dCommutation,
            startAge: effective161dAge
        });
    }

    // Calculate income and accumulated capital at each milestone age
    // Start from retirementEndAge (where capital is calculated)
    let accumulatedCapital = capital;
    let capitalPrincipal = Math.max(0, capital);
    const cgtDecimal = Math.min(0.99, Math.max(0, (parseFloat(capitalGainsTaxRate) || 0) / 100));
    // Part of accumulatedCapital that came from pension capital sources (lump sums / 161d commutation);
    // the rest is the savings accumulated in the plan. Both grow at the same rate and the monthly
    // deficit is taken from both in proportion, so the split always adds up to the total.
    let sourcesCapital = 0;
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
    const niParams = getNationalInsuranceSourceParameters(niBaseSource, parameters);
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
        if (niBaseSource.autoCalculated !== false) {
            niDetailsInitial = calculateNationalInsurance(
                retirementStartAge,
                resolveContributionYears(niBaseSource.details?.contributionYears),
                niParams,
                parameters?.familyStatus || 'single',
                incomeExcludingNIInitial.workIncome
            );
        }
        niAmountInitial = niDetailsInitial?.totalMonthly ?? (parseFloat(niBaseSource.amount) || 0);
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
        totalNet: incomeExcludingNIInitial.totalNet + (niDetailsInitial?.netMonthly ?? niAmountInitial),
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
            if (niBaseSource.autoCalculated !== false) {
                niDetails = calculateNationalInsurance(
                    age,
                    resolveContributionYears(niBaseSource.details?.contributionYears),
                    niParams,
                    parameters?.familyStatus || 'single',
                    incomeExcludingNI.workIncome
                );
            }
            niAmount = niDetails?.totalMonthly ?? (parseFloat(niBaseSource.amount) || 0);
        }

        // Combining income excluding NI with the (potentially adjusted) NI amount
        const totalGrossAtAge = incomeExcludingNI.totalGross + niAmount;
        const totalNetAtAge = incomeExcludingNI.totalNet + (niDetails?.netMonthly ?? niAmount);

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

        const planned = postPlan?.at(age);
        const plannedInView = (amount) => postPlan.toView(amount, age, view?.today);
        const targetAtAge = planned ? plannedInView(planned.spending) : monthlyExpenses;
        const monthlyDeficit = planned
            ? Math.round(targetAtAge - plannedInView(planned.additional) - totalNetAtAge)
            : monthlyExpenses - totalNetAtAge;

        // Calculate years since last milestone (or from retirementStartAge)
        const yearsSincePrevious = age - previousAge;

        // Calculate income for the PREVIOUS period (from previousAge to this age)
        // During this period, income was at the level it was at previousAge, not at 'age'
        if (yearsSincePrevious > 0 && !planned) {
            // Income during the previous period (before this milestone's income kicks in)
            const previousMonthlyDeficit = monthlyExpenses - incomeAtPreviousAge.totalNet;

            const months = Math.round(yearsSincePrevious * 12);

            // Apply interest and deficit/surplus each month; clamp at 0 so debt doesn't eat future lump sums
            for (let m = 0; m < months; m++) {
                const step = stepSavingsMonth({ balance: accumulatedCapital, basis: capitalPrincipal }, {
                    factor: Math.pow(1 + Math.max(-99.99, rateAtAge(previousAge + m / 12)) / 100, 1 / 12),
                    need: previousMonthlyDeficit,
                    taxRate: cgtDecimal,
                });
                accumulatedCapital = step.balance;
                capitalPrincipal = step.basis;
                sourcesCapital *= step.keptShare;
            }
        }

        // Add any lump sum at this age (new cost basis)
        if (planned) {
            accumulatedCapital = plannedInView(planned.balance);
            cumulativeLumpSums = planned.items.map((item) => ({ ...item, amount: plannedInView(item.amount) }));
            sourcesCapital = cumulativeLumpSums.reduce((sum, item) => sum + item.amount, 0);
        } else if (lumpSumsByAge[age]) {
            accumulatedCapital += lumpSumsByAge[age];
            capitalPrincipal += lumpSumsByAge[age];
            sourcesCapital += lumpSumsByAge[age];
            cumulativeLumpSums = [...cumulativeLumpSums, ...(lumpSumItemsByAge[age] || [])];
        }

        // Ensure capital doesn't go below 0 for display
        const displayCapital = Math.max(0, Math.round(accumulatedCapital));
        const totalLumpSumsCapital = cumulativeLumpSums.reduce((sum, item) => sum + item.amount, 0);
        const capitalFromSources = Math.min(displayCapital, Math.max(0, Math.round(sourcesCapital)));
        const capitalFromSavings = displayCapital - capitalFromSources;
        const portfolioCapital = capitalFromSavings;
        // Each source's share of the sources capital (with its growth since it arrived)
        const lumpSumScale = totalLumpSumsCapital > 0 ? capitalFromSources / totalLumpSumsCapital : 1;
        const capitalBreakdown = [
            ...(portfolioCapital > 0 ? [{
                id: 'base_portfolio',
                isPortfolio: true,
                name: 'הון מתיק השקעות',
                nameEn: 'Investment Portfolio',
                amount: portfolioCapital
            }] : []),
            ...cumulativeLumpSums
                .map(item => ({
                    ...item,
                    isPortfolio: false,
                    amount: Math.round(item.amount * lumpSumScale)
                }))
                .filter(item => item.amount > 0)
        ];

        const currentPrincipalRatio = accumulatedCapital > 0
            ? Math.min(1, Math.max(0, capitalPrincipal / accumulatedCapital))
            : 1;
        const savingsNet = !planned ? null : Math.max(0, monthlyDeficit)
            * (planned.net + planned.unfunded > 0 ? planned.net / (planned.net + planned.unfunded) : 1);
        const capitalDuration = planned
            ? { yearsUntilDepletion: postPlan.depletedAtAge === null ? Infinity : Math.max(0, postPlan.depletedAtAge - age), monthlyDeficit }
            : calculateCapitalDuration(displayCapital, monthlyDeficit, capitalReturnRate, capitalGainsTaxRate, currentPrincipalRatio, (month) => rateAtAge(age + month / 12));

        previousAge = age;
        incomeAtPreviousAge = currentMilestoneIncome;

        return {
            age,
            income: currentMilestoneIncome,
            accumulatedCapital: displayCapital,
            capitalFromSavings,
            capitalFromSources,
            capitalBreakdown,
            monthlyDeficit: Math.max(0, monthlyDeficit),
            monthlySurplus: Math.max(0, -monthlyDeficit),
            targetMonthly: Math.round(targetAtAge),
            // What the savings pay each month from this age to complete the target, before and after tax
            savingsDraw: savingsNet === null ? null : {
                net: Math.round(savingsNet),
                tax: Math.round(savingsNet * planned.taxPerNet),
            },
            capitalDuration,
            ageAtDepletion: planned && postPlan.depletedAtAge !== null
                ? Math.round(postPlan.depletedAtAge * 10) / 10
                : capitalDuration.yearsUntilDepletion !== Infinity
                ? Math.round((age + capitalDuration.yearsUntilDepletion) * 10) / 10
                : null
        };
    });

    // Early pension milestones: enabled annuity sources starting BEFORE retirementEndAge
    // (lets the user inspect pension income at ages 60..retirementEndAge-1 independently of plan end age)
    const earlyAnnuityAges = Array.from(new Set(
        annuitySources
            .filter(s => s && s.enabled !== false && s.type !== 'nationalInsurance')
            .map(s => parseFloat(s.startAge))
            .filter(age => Number.isFinite(age) && age < retirementEndAge)
    )).sort((a, b) => a - b);

    const nowYearForOverlap = new Date().getFullYear();
    const parsedCurAgeForOverlap = parseFloat(currentAge);
    const additionalByCalYear = {};
    (Array.isArray(additionalYearlyIncome) ? additionalYearlyIncome : []).forEach((e) => {
        if (!e || e.enabled === false) return;
        const from = parseInt(e.startYear, 10);
        const to = e.endYear ? parseInt(e.endYear, 10) : from;
        const amt = parseFloat(e.monthlyAmount) || 0;
        if (amt > 0 && Number.isFinite(from) && Number.isFinite(to) && to >= from) {
            for (let y = from; y <= to; y++) {
                additionalByCalYear[y] = (additionalByCalYear[y] || 0) + amt;
            }
        }
    });
    (Array.isArray(lifeEvents) ? lifeEvents : []).forEach((ev) => {
        if (!ev || ev.enabled === false) return;
        if (ev.type !== 'incomeChange') return;
        const amt = parseFloat(ev.monthlyChange) || 0;
        if (amt <= 0) return;
        const startYr = parseInt(ev.startDate?.year, 10);
        const endYr = parseInt(ev.endDate?.year, 10);
        if (!Number.isFinite(startYr)) return;
        const maxYr = Number.isFinite(endYr) && endYr >= startYr ? endYr : startYr + 40;
        for (let y = startYr; y <= maxYr; y++) {
            additionalByCalYear[y] = (additionalByCalYear[y] || 0) + amt;
        }
    });

    const getAvgAdditionalForAgeWindow = (fromAge, toAgeExclusive) => {
        if (!Number.isFinite(parsedCurAgeForOverlap)) return 0;
        const sAge = Math.round(fromAge);
        const eAge = Math.max(sAge, Math.round(toAgeExclusive) - 1);
        let sum = 0;
        let cnt = 0;
        for (let a = sAge; a <= eAge; a++) {
            const calYr = Math.round(nowYearForOverlap + (a - parsedCurAgeForOverlap));
            sum += yearlyAmountToView(additionalByCalYear[calYr] || 0, calYr - nowYearForOverlap);
            cnt += 1;
        }
        return cnt > 0 ? Math.round(sum / cnt) : 0;
    };

    const milestonesWithExtra = milestones.map((m, i) => {
        const nextAge = milestones[i + 1]?.age ?? (m.age + 1);
        return {
            ...m,
            avgAdditionalIncomeMonthly: getAvgAdditionalForAgeWindow(m.age, nextAge),
        };
    });

    const earlyMilestones = earlyAnnuityAges.map((age, idx) => {
        const incomeExclNI = calculateIncomeAtAge(nonNISources, age, parameters);
        let niAmt = 0;
        let niDet = null;
        if (niSourceIsActiveAtAge(age)) {
            if (niBaseSource.autoCalculated !== false) {
                niDet = calculateNationalInsurance(
                    age,
                    resolveContributionYears(niBaseSource.details?.contributionYears),
                    niParams,
                    parameters?.familyStatus || 'single',
                    incomeExclNI.workIncome
                );
            }
            niAmt = niDet?.totalMonthly ?? (parseFloat(niBaseSource.amount) || 0);
        }
        const totalGross = (incomeExclNI.totalGross || 0) + niAmt;
        const totalNet = (incomeExclNI.totalNet || 0) + niAmt;
        const activeSources = annuitySources
            .filter(s => {
                if (!s || s.enabled === false || s.type === 'nationalInsurance') return false;
                const sStart = parseFloat(s.startAge);
                const sEnd = s.endAge === null || s.endAge === '' ? null : parseFloat(s.endAge);
                return Number.isFinite(sStart) && age >= sStart && (sEnd === null || isNaN(sEnd) || age < sEnd);
            })
            .map(s => ({
                id: s.id,
                name: s.name,
                nameEn: s.nameEn || s.name,
                grossMonthly: Math.round((parseFloat(s.amount) || 0) * getPensionAmountFactor(s, age, view)),
                coefficient: parseFloat(s.pensionCoefficient) || parseFloat(s.currentAsset?.coefficient) || null,
                startAge: parseFloat(s.startAge),
                earlyFractionPct: s.deferredClaim?.amount > 0 ? Math.round((parseFloat(s.earlyClaimFraction) || 1) * 100) : null,
            }));

        // Overlapping window: from `age` up to next early milestone or `retirementEndAge`
        const overlapEndAge = earlyAnnuityAges[idx + 1] ?? retirementEndAge;
        const startAgeInt = Math.round(age);
        const endAgeInt = Math.max(startAgeInt, Math.round(overlapEndAge) - 1);
        let addSum = 0;
        let targetSum = 0;
        let yrCount = 0;
        if (Number.isFinite(parsedCurAgeForOverlap)) {
            for (let a = startAgeInt; a <= endAgeInt; a++) {
                const calYr = Math.round(nowYearForOverlap + (a - parsedCurAgeForOverlap));
                addSum += yearlyAmountToView(additionalByCalYear[calYr] || 0, calYr - nowYearForOverlap);
                const ov = yearlyIncomeOverrides && typeof yearlyIncomeOverrides === 'object'
                    ? parseFloat(yearlyIncomeOverrides[calYr])
                    : NaN;
                targetSum += Number.isFinite(ov) && ov > 0
                    ? yearlyAmountToView(ov, calYr - nowYearForOverlap)
                    : (monthlyExpenses || 0);
                yrCount += 1;
            }
        }
        const avgAdditionalIncomeMonthly = yrCount > 0 ? Math.round(addSum / yrCount) : 0;
        const avgOverlapTargetMonthly = yrCount > 0 ? Math.round(targetSum / yrCount) : Math.round(monthlyExpenses || 0);
        const totalCombinedNetMonthly = Math.round(totalNet + avgAdditionalIncomeMonthly);
        const diffFromTargetMonthly = avgOverlapTargetMonthly > 0
            ? Math.round(totalCombinedNetMonthly - avgOverlapTargetMonthly)
            : null;
        const coveragePct = avgOverlapTargetMonthly > 0
            ? Math.round((totalCombinedNetMonthly / avgOverlapTargetMonthly) * 100)
            : null;

        return {
            age,
            overlapEndAge,
            isBeforeRetirementEnd: true,
            income: {
                ...incomeExclNI,
                totalGross,
                totalNet,
                niAmount: niAmt,
                niDetails: niDet,
            },
            activeSources,
            avgAdditionalIncomeMonthly,
            avgOverlapTargetMonthly,
            totalCombinedNetMonthly,
            diffFromTargetMonthly,
            coveragePct,
            remainingFromPortfolio: Math.max(0, Math.round(avgOverlapTargetMonthly - totalCombinedNetMonthly)),
        };
    });

    return {
        milestones: milestonesWithExtra,
        earlyMilestones,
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

    const officialAge = parseFloat(inputs.pensionOfficialRetirementAge) || 67;
    const niStartAge = Math.max(officialAge, pensionStartAge);
    const niCalc = calculateNationalInsurance(niStartAge, contributionYears,
        { ...inputs.fiscalParameters, officialRetirementAge: officialAge }, inputs.familyStatus);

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
            startAge: niStartAge,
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
 * Projects enabled pension sources (current assets grown at real rates) the same way for
 * every consumer of the main projection: the monthly annuity schedule and the lump sums.
 */
/**
 * Shared pension projection pipeline: projects enabled pension/provident/capital sources,
 * resolves Form 161d + National Insurance parameters, and splits annuity vs NI sources.
 * The main projection uses `deflateReturns: true` (today's money, which it then links to the CPI itself).
 * Screens pass `view` (see getPensionView) to get amounts as they will be paid or in today's money.
 */
export function buildPensionProjectionModel(inputs, {
    sources = null,
    deflateReturns = false,
    fallbackReturnRate = null,
    view = null,
} = {}) {
    const currentAge = parseFloat(inputs?.currentAge) || 30;
    const officialAge = parseFloat(inputs?.pensionOfficialRetirementAge) || 67;
    const inflationRate = parseFloat(inputs?.inflationRate) || 0;
    const toRealRate = (nominal) => (
        inflationRate !== 0
            ? (((1 + (nominal || 0) / 100) / (1 + inflationRate / 100)) - 1) * 100
            : (nominal || 0)
    );
    const parsedFallback = fallbackReturnRate !== null && fallbackReturnRate !== undefined
        ? parseFloat(fallbackReturnRate)
        : pensionRatePct(inputs);
    const nominalPensionRate = Number.isFinite(parsedFallback) ? parsedFallback : 0;
    const effectiveFallbackRate = deflateReturns ? toRealRate(nominalPensionRate) : nominalPensionRate;
    const contribYears = resolveContributionYears(inputs?.contributionYears);
    const familyStatus = inputs?.familyStatus || 'single';
    const ignoreIncomeTest = Boolean(inputs?.fiscalParameters?.ignoreIncomeTest);
    const form161d = inputs?.pensionForm161d || null;
    const baseParams = inputs?.fiscalParameters
        ? { ...inputs.fiscalParameters, retirementAge: officialAge, officialRetirementAge: officialAge, familyStatus, ignoreIncomeTest, ...(form161d ? { form161d } : {}) }
        : { familyStatus, retirementAge: officialAge, officialRetirementAge: officialAge, ignoreIncomeTest, ...(form161d ? { form161d } : {}) };
    baseParams.currentAge = currentAge;
    if (view) baseParams.pensionView = view;

    const rawSources = Array.isArray(sources) ? sources : (Array.isArray(inputs?.pensionIncomeSources) ? inputs.pensionIncomeSources : []);
    const projected = rawSources
        .filter(isCountedPensionSource)
        .map(s => {
            if (deflateReturns && s.currentAsset && inflationRate !== 0 && s.currentAsset.returnRate != null && s.currentAsset.returnRate !== '') {
                const parsedRate = parseFloat(s.currentAsset.returnRate);
                if (Number.isFinite(parsedRate)) {
                    const realSourceRate = toRealRate(parsedRate);
                    return projectCurrentPensionSource(
                        { ...s, currentAsset: { ...s.currentAsset, returnRate: realSourceRate } },
                        currentAge,
                        officialAge,
                        effectiveFallbackRate
                    );
                }
            }
            return projectCurrentPensionSource(s, currentAge, officialAge, effectiveFallbackRate);
        });

    const annuitySources = getIncomeSourcesWithProvidentAnnuities(projected);
    const nonNISources = annuitySources.filter(s => s.type !== 'nationalInsurance');
    const niSource = annuitySources.find(s => s.type === 'nationalInsurance') || null;
    const niParams = getNationalInsuranceSourceParameters(niSource, baseParams);

    return {
        projected,
        annuitySources,
        nonNISources,
        niSource,
        niParams,
        baseParams,
        contribYears,
        officialAge,
        familyStatus,
    };
}

const hasPensionSources = (inputs) =>
    Array.isArray(inputs.pensionIncomeSources) && inputs.pensionIncomeSources.length > 0;

/**
 * Lump sums paid by the pension sources (the main portfolio takes those paid before the plan ends):
 *  - capital sources (lump-sum entries, provident / study funds projected to their start age);
 *  - the Form 161d commutation when it is taken out of the pension fund itself
 *    ('pension' source — the annuity is reduced accordingly in calculateIncomeAtAge).
 *    With the 'provident' source the money comes from a provident fund that is already
 *    listed as a capital source, so it is not added a second time.
 * Amounts are in today's money (real), like the rest of the projection.
 * @returns {Array<{id: string, age: number, amount: number, label: string}>}
 */
export function buildProjectedPensionLumpSums(inputs) {
    if (!hasPensionSources(inputs)) return [];
    const { projected, baseParams, officialAge } = buildPensionProjectionModel(inputs, { deflateReturns: true });
    const lumpSums = [];

    projected.forEach((s) => {
        if (!s || s.enabled === false || !s.isLumpSum) return;
        const amount = parseFloat(s.amount) || 0;
        const parsedAge = parseFloat(s.startAge);
        const age = Number.isFinite(parsedAge) ? parsedAge : officialAge;
        if (amount > 0) {
            lumpSums.push({ id: String(s.id ?? `lump_${lumpSums.length}`), age, amount, label: s.name || s.nameEn || '' });
        }
    });

    if (baseParams.form161d?.commutationSource === 'pension') {
        const commutation = getClampedForm161dCommutation(baseParams);
        if (commutation > 0) {
            lumpSums.push({ id: 'form161d_commutation', age: officialAge, amount: commutation, label: 'היוון 161ד' });
        }
    }

    return lumpSums;
}

/**
 * Build both month-indexed and calendarYear-averaged net pension + National Insurance income maps
 * for integrating pension sources into the main decumulation projection.
 * Amounts are those every pension screen shows (see getPensionView): account shekels in the nominal model.
 * fixes NI deferral bonus to claim startAge, and evaluates exact mid-year eligibility.
 */
export function buildProjectedPensionSchedule(inputs, startYear, startMonth, startMonthIndex, monthsInRetirement) {
    if (!hasPensionSources(inputs)) {
        return { byMonth: [], byYear: {} };
    }
    const retirementStartAge = parseFloat(inputs.retirementStartAge) || 67;
    const contribYears = resolveContributionYears(inputs.contributionYears);
    const { projected, baseParams, familyStatus } = buildPensionProjectionModel(inputs, { view: getPensionView(inputs) });

    const annuitySources = getIncomeSourcesWithProvidentAnnuities(projected);
    const nonNISources = annuitySources.filter(s => s.type !== 'nationalInsurance');
    const niBaseSource = annuitySources.find(s => s.type === 'nationalInsurance');
    const niParams = getNationalInsuranceSourceParameters(niBaseSource, baseParams);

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
        const ageAtMonth = (Math.round(retirementStartAge * 12) + i - 1) / 12;

        const incomeExclNI = calculateIncomeAtAge(nonNISources, ageAtMonth, baseParams);
        let niMonthly = 0;
        if (niSourceActiveAtAge(ageAtMonth)) {
            if (niBaseSource.autoCalculated) {
                const niRes = calculateNationalInsurance(
                    ageAtMonth,
                    resolveContributionYears(niBaseSource.details?.contributionYears, contribYears),
                    niParams,
                    familyStatus,
                    incomeExclNI.workIncome
                );
                niMonthly = niRes.netMonthly;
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

/**
 * Simulate management fee drag across Masleka products and calculate how much extra
 * capital & monthly annuity is preserved by lowering accumulation/deposit fees to target caps.
 */
export function analyzeMaslekaFeeDrag(products, {
    targetBalanceFee = 0.2,
    targetDepositFee = 1.0,
    yearsToRetirement = 15,
    depositYears = null,
    fallbackReturnRate = 4,
} = {}) {
    const validProducts = (Array.isArray(products) ? products : []).filter(p => p && (parseFloat(p.currentBalance) || 0) > 0);
    const totalYears = Math.max(0, parseFloat(yearsToRetirement) || 0);
    const depYears = depositYears != null ? Math.max(0, Math.min(totalYears, parseFloat(depositYears) || 0)) : totalYears;
    const remYears = Math.max(0, totalYears - depYears);
    const capBalFee = targetBalanceFee === null || targetBalanceFee === undefined ? null : Math.max(0, parseFloat(targetBalanceFee) || 0);
    const capDepFee = targetDepositFee === null || targetDepositFee === undefined ? null : Math.max(0, parseFloat(targetDepositFee) || 0);

    const simulateFV = (balance, monthlyDeposit, annualNetRatePct, depositFeePct) => {
        const monthlyRate = Math.pow(1 + Math.max(-99.99, annualNetRatePct) / 100, 1 / 12) - 1;
        const netDeposit = Math.max(0, monthlyDeposit) * (1 - Math.min(100, Math.max(0, depositFeePct)) / 100);
        const depMonths = Math.round(depYears * 12);
        const remMonths = Math.round(remYears * 12);
        let fv = balance;
        if (depMonths > 0) {
            if (Math.abs(monthlyRate) < 1e-9) {
                fv = balance + netDeposit * depMonths;
            } else {
                const factor = Math.pow(1 + monthlyRate, depMonths);
                fv = balance * factor + netDeposit * ((factor - 1) / monthlyRate);
            }
        }
        if (remMonths > 0) {
            fv *= Math.pow(1 + monthlyRate, remMonths);
        }
        return Math.max(0, fv);
    };

    let totalCurrentBalance = 0;
    let weightedCurrentFeeSum = 0;
    let weightedTargetFeeSum = 0;
    let totalCurrentFeeDrag = 0;
    let totalCapitalSaved = 0;
    let totalMonthlyAnnuityGain = 0;

    const items = validProducts.map((p) => {
        const balance = parseFloat(p.currentBalance) || 0;
        const monthlyDep = parseFloat(p.monthlyDeposits) || 0;
        const curBalFee = Math.max(0, parseFloat(p.feesFromBalance) || 0);
        const curDepFee = Math.max(0, parseFloat(p.feesFromDeposits) || 0);
        const newBalFee = capBalFee === null ? curBalFee : Math.min(curBalFee, capBalFee);
        const newDepFee = capDepFee === null ? curDepFee : Math.min(curDepFee, capDepFee);

        const baseNetRate = Number.isFinite(p.impliedNoDepositRate) ? p.impliedNoDepositRate : fallbackReturnRate;
        const grossRate = baseNetRate + curBalFee;

        const fvZeroFee = simulateFV(balance, monthlyDep, grossRate, 0);
        const fvCurrent = simulateFV(balance, monthlyDep, grossRate - curBalFee, curDepFee);
        const fvTarget = simulateFV(balance, monthlyDep, grossRate - newBalFee, newDepFee);

        const currentFeeDrag = Math.max(0, fvZeroFee - fvCurrent);
        const capitalSaved = Math.max(0, fvTarget - fvCurrent);
        const hasAnnuity = (p.projectedNoContribAnnuity || 0) > 0 && (p.projectedNoContribBalance || 0) > 0;
        const coeff = hasAnnuity
            ? p.projectedNoContribBalance / p.projectedNoContribAnnuity
            : (['newPensionFunds', 'insuranceCompanies'].includes(p.categoryKey) ? 200 : null);
        const monthlyAnnuityGain = coeff ? capitalSaved / coeff : 0;

        totalCurrentBalance += balance;
        weightedCurrentFeeSum += balance * curBalFee;
        weightedTargetFeeSum += balance * newBalFee;
        totalCurrentFeeDrag += currentFeeDrag;
        totalCapitalSaved += capitalSaved;
        totalMonthlyAnnuityGain += monthlyAnnuityGain;

        return {
            id: p.id,
            productName: p.productName || p.company,
            company: p.company || '',
            categoryKey: p.categoryKey,
            status: p.status,
            currentBalance: balance,
            monthlyDeposits: monthlyDep,
            currentBalanceFee: curBalFee,
            currentDepositFee: curDepFee,
            targetBalanceFee: newBalFee,
            targetDepositFee: newDepFee,
            currentFeeDrag: Math.round(currentFeeDrag),
            capitalSaved: Math.round(capitalSaved),
            monthlyAnnuityGain: Math.round(monthlyAnnuityGain),
            isHighFee: curBalFee >= 0.5,
            isModerateFee: curBalFee >= 0.3 && curBalFee < 0.5,
        };
    }).sort((a, b) => b.capitalSaved - a.capitalSaved || b.currentBalanceFee - a.currentBalanceFee);

    return {
        totalCurrentBalance: Math.round(totalCurrentBalance),
        weightedCurrentFee: totalCurrentBalance > 0 ? weightedCurrentFeeSum / totalCurrentBalance : 0,
        weightedTargetFee: totalCurrentBalance > 0 ? weightedTargetFeeSum / totalCurrentBalance : 0,
        totalCurrentFeeDrag: Math.round(totalCurrentFeeDrag),
        totalCapitalSaved: Math.round(totalCapitalSaved),
        totalMonthlyAnnuityGain: Math.round(totalMonthlyAnnuityGain),
        highFeeCount: items.filter(i => i.isHighFee).length,
        products: items,
    };
}

/**
 * Israeli Form 161d (קיבוע זכויות) optimization simulator:
 * Models the statutory 180-month exempt capital basket split between:
 *   1. Past tax-exempt severance withdrawn (reduces basket by 1.35x)
 *   2. Tax-exempt lump-sum commutation (reduces basket 1:1)
 *   3. Remaining monthly pension exemption (up to the maxMonthly cap)
 */
export function calculateForm161dOptimization({
    monthlyGrossPension = 0,
    otherTaxableMonthlyIncome = 0,
    pastExemptSeverance = 0,
    commutationAmount = 0,
    commutationSource = 'provident', // 'provident' (separate lump-sum fund) | 'pension' (reduces pension annuity by /200)
    pensionCoefficient = 200,
    portfolioRealReturnPct = 4,
    yearsInRetirement = 23,
    parameters = {},
} = {}) {
    const exemption = resolvePensionExemption(parameters, parseFloat(parameters?.officialRetirementAge) || 67);
    const maxMonthlyCap = Number(exemption.maxMonthly) || PENSION_EXEMPTION.maxMonthly;
    const totalBasket = Math.round(maxMonthlyCap * 180);

    const grossPension = Math.max(0, parseFloat(monthlyGrossPension) || 0);
    const otherIncome = Math.max(0, parseFloat(otherTaxableMonthlyIncome) || 0);
    const severance = Math.max(0, parseFloat(pastExemptSeverance) || 0);
    const years = Math.max(1, parseFloat(yearsInRetirement) || 23);
    const coeff = Math.max(100, parseFloat(pensionCoefficient) || 200);
    const realPortfolioRate = Math.max(-50, parseFloat(portfolioRealReturnPct) || 0) / 100;

    // Statutory 1.35x reduction for past tax-exempt severance
    const severanceImpact = Math.min(totalBasket, Math.round(severance * 1.35));
    const basketAfterSeverance = Math.max(0, totalBasket - severanceImpact);

    // Commutation (lump sum) consumes remaining basket 1:1
    const effectiveCommutation = Math.min(basketAfterSeverance, Math.max(0, parseFloat(commutationAmount) || 0));
    const remainingBasket = Math.max(0, basketAfterSeverance - effectiveCommutation);

    // If commutation comes out of the pension fund itself, gross monthly pension decreases by commutation / coeff
    const pensionAnnuityReductionGross = commutationSource === 'pension' && effectiveCommutation > 0
        ? Math.min(grossPension, effectiveCommutation / coeff)
        : 0;
    const effectiveGrossPension = Math.max(0, grossPension - pensionAnnuityReductionGross);

    // Monthly exemption caps (full after severance vs after chosen commutation)
    const fullMonthlyExemptionCap = Math.min(maxMonthlyCap, basketAfterSeverance / 180);
    const chosenMonthlyExemptionCap = Math.min(maxMonthlyCap, remainingBasket / 180);

    const fullMonthlyExemption = Math.min(grossPension, fullMonthlyExemptionCap);
    const chosenMonthlyExemption = Math.min(effectiveGrossPension, chosenMonthlyExemptionCap);

    // Income tax calculations using exact brackets & credit points (age=null skips auto-exemption so we apply exact 161d exemption)
    const brackets = parameters?.taxBrackets || PENSION_TAX_BRACKETS;
    const getMarginalRate = (taxable) => {
        for (const b of brackets) {
            if (b.limit === null || taxable <= b.limit) return b.rate;
        }
        return brackets[brackets.length - 1]?.rate || 0.31;
    };
    const taxableWithout161d = grossPension + otherIncome;
    const taxWithout161d = calculatePensionTax(0, taxableWithout161d, parameters, null, 67).taxMonthly;
    const taxFullPension = calculatePensionTax(0, Math.max(0, grossPension - fullMonthlyExemption) + otherIncome, parameters, null, 67).taxMonthly;
    const taxWithSplit = calculatePensionTax(0, Math.max(0, effectiveGrossPension - chosenMonthlyExemption) + otherIncome, parameters, null, 67).taxMonthly;
    const taxOnReducedWithout161d = calculatePensionTax(0, effectiveGrossPension + otherIncome, parameters, null, 67).taxMonthly;

    const monthlyTaxSaving = Math.max(0, taxOnReducedWithout161d - taxWithSplit);
    const monthlyTaxSavingFullPension = Math.max(0, taxWithout161d - taxFullPension);
    const monthlyNetFullPension = Math.round(grossPension + otherIncome - taxFullPension);
    const monthlyNetWithSplit = Math.round(effectiveGrossPension + otherIncome - taxWithSplit);
    const monthlyLossVsFullPension = Math.max(0, monthlyNetFullPension - monthlyNetWithSplit);

    // Marginal tax rate applied to lump-sum commutation
    const marginalRate = Math.max(0.1, getMarginalRate(taxableWithout161d));
    const lumpSumTaxSavedToday = Math.round(effectiveCommutation * marginalRate);

    const lifetimePensionTaxSaved = Math.round(monthlyTaxSaving * 12 * years);
    const lifetimeFullPensionTaxSaved = Math.round(monthlyTaxSavingFullPension * 12 * years);
    const totalTaxBenefitWithSplit = lumpSumTaxSavedToday + lifetimePensionTaxSaved;

    // Portfolio compounding & 4% withdrawal boost when the tax-free commutation is invested in the liquid portfolio
    const lumpSumMonthly4Pct = Math.round((effectiveCommutation * 0.04) / 12);
    const lumpSumFutureValue = Math.round(effectiveCommutation * Math.pow(1 + realPortfolioRate, years));

    // Break-even years: how long until higher monthly net pension surpasses immediate lump-sum value/tax benefit
    const immediateAdvantage = commutationSource === 'pension' ? effectiveCommutation : lumpSumTaxSavedToday;
    const breakEvenYears = monthlyLossVsFullPension > 0
        ? immediateAdvantage / (monthlyLossVsFullPension * 12)
        : (effectiveCommutation > 0 ? Infinity : 0);

    return {
        totalBasket,
        severanceImpact,
        basketAfterSeverance,
        effectiveCommutation: Math.round(effectiveCommutation),
        commutationSource,
        pensionAnnuityReductionGross: Math.round(pensionAnnuityReductionGross),
        remainingBasket: Math.round(remainingBasket),
        fullMonthlyExemption: Math.round(fullMonthlyExemption),
        chosenMonthlyExemption: Math.round(chosenMonthlyExemption),
        monthlyNetWithout161d: Math.round(grossPension + otherIncome - taxWithout161d),
        monthlyNetFullPension,
        monthlyNetWithSplit,
        monthlyTaxSaving: Math.round(monthlyTaxSaving),
        monthlyLossVsFullPension: Math.round(monthlyLossVsFullPension),
        marginalRate,
        lumpSumTaxSavedToday,
        lumpSumMonthly4Pct,
        lumpSumFutureValue,
        lifetimePensionTaxSaved,
        lifetimeFullPensionTaxSaved,
        totalTaxBenefitWithSplit,
        breakEvenYears,
    };
}

export { NATIONAL_INSURANCE_RATES, PENSION_TAX_BRACKETS, CAPITAL_TAX_RATES, PENSION_EXEMPTION };
