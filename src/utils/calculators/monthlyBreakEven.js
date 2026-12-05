import { calculateRetirementProjection } from '../calculator.js';
import { getMonthsBetweenAges } from '../dateUtils.js';
import { getCalendarYearForMonth } from './helpers.js';

export function findFirstMatchingAmount(matches, initialUpperBound) {
    if (matches(0)) return 0;

    let low = 0;
    let high = Math.min(Number.MAX_SAFE_INTEGER, Math.max(1, Math.ceil(initialUpperBound)));
    while (!matches(high)) {
        if (high === Number.MAX_SAFE_INTEGER) return null;
        low = high;
        high = Math.min(Number.MAX_SAFE_INTEGER, high * 2);
    }

    while (high - low > 1) {
        const mid = low + Math.floor((high - low) / 2);
        if (matches(mid)) high = mid;
        else low = mid;
    }
    return high;
}

export function calculateMonthlyBreakEven(inputs, projection) {
    if (!Number.isFinite(projection.balanceAtEnd)) return null;

    const retirementMonths = getMonthsBetweenAges(inputs.retirementStartAge, inputs.retirementEndAge);
    if (retirementMonths <= 0) return null;

    const accumulation = projection._accumResult;
    const probeOptions = { skipValidation: true, skipNI: true };
    const retirementProbeOptions = { ...probeOptions, precomputedAccum: accumulation };
    const projectWith = (overrides, options = retirementProbeOptions) => (
        calculateRetirementProjection({ ...inputs, ...overrides }, null, options)
    );
    const coversPlan = (overrides, options) => {
        const result = projectWith(overrides, options);
        // A clamped end balance of zero can also occur with unpaid withdrawals or expenses.
        return Number.isFinite(result.balanceAtEnd) && !result.hasRetirementFundingShortfall;
    };

    const now = new Date();
    const startYear = getCalendarYearForMonth(accumulation.lastMonthIndex + 1, now.getFullYear(), now.getMonth() + 1);
    const endYear = getCalendarYearForMonth(accumulation.lastMonthIndex + retirementMonths, now.getFullYear(), now.getMonth() + 1);
    const currentMonthlyTarget = parseFloat(inputs.monthlyNetIncomeDesired) || 0;
    const existingIncome = Array.isArray(inputs.additionalYearlyIncome) ? inputs.additionalYearlyIncome : [];
    const additionalMonthlyIncome = projection.hasRetirementFundingShortfall
        ? findFirstMatchingAmount(
            monthlyAmount => coversPlan({
                additionalYearlyIncome: [...existingIncome, { startYear, endYear, monthlyAmount }],
            }),
            currentMonthlyTarget
        )
        : 0;
    const currentSavings = parseFloat(inputs.currentSavings) || 0;
    const savingsTopUp = projection.hasRetirementFundingShortfall
        ? findFirstMatchingAmount(
            amount => coversPlan({ currentSavings: currentSavings + amount }, probeOptions),
            projection.pvOfDeficit || 0
        )
        : 0;
    const totalSavingsAfterTopUp = savingsTopUp === null ? null : currentSavings + savingsTopUp;

    return { additionalMonthlyIncome, savingsTopUp, totalSavingsAfterTopUp };
}
