import { calculateRetirementProjection } from '../calculator';
import { WITHDRAWAL_STRATEGIES } from '../../constants';
import { getMonthsBetweenAges } from '../dateUtils';
import { calculateMonthlyBreakEven, findFirstMatchingAmount } from './monthlyBreakEven.js';

function withFixedWithdrawalTarget(inputs) {
    return {
        ...inputs,
        withdrawalStrategy: WITHDRAWAL_STRATEGIES.FIXED,
        yearlyIncomeOverrides: {},
        targetEndBalance: '',
    };
}

function isFunded(projection) {
    return Number.isFinite(projection.balanceAtEnd) && !projection.hasRetirementFundingShortfall;
}

/**
 * Find a whole-currency monthly spending target using one target for all retirement months.
 * External income and life events still affect what the portfolio actually pays each month.
 */
export function findMonthlyWithdrawalForTargetEndBalance(inputs, targetEndBalance) {
    const targetEnd = parseFloat(targetEndBalance);
    if (!Number.isFinite(targetEnd) || targetEnd < 0 ||
        getMonthsBetweenAges(inputs.retirementStartAge, inputs.retirementEndAge) <= 0) return null;

    const fixedInputs = withFixedWithdrawalTarget(inputs);
    const initial = calculateRetirementProjection({ ...fixedInputs, monthlyNetIncomeDesired: 1 }, null, { skipNI: true });
    const probeOptions = { precomputedAccum: initial._accumResult, skipValidation: true, skipNI: true };
    const project = monthlyNetIncomeDesired => calculateRetirementProjection(
        { ...fixedInputs, monthlyNetIncomeDesired }, null, probeOptions
    );
    const firstTooHigh = findFirstMatchingAmount(amount => {
        const result = project(amount);
        return !isFunded(result) || result.balanceAtEnd < targetEnd;
    }, parseFloat(inputs.monthlyNetIncomeDesired) || 0);

    if (firstTooHigh === null) return null;
    const lowerAmount = Math.max(0, firstTooHigh - 1);
    const lower = project(lowerAmount);
    if (!isFunded(lower)) return null;

    // For a positive target, the next whole amount can be closer if it's still fully funded.
    if (targetEnd > 0 && firstTooHigh > 0) {
        const higher = project(firstTooHigh);
        if (isFunded(higher) && Math.abs(higher.balanceAtEnd - targetEnd) < Math.abs(lower.balanceAtEnd - targetEnd)) {
            return firstTooHigh;
        }
    }
    return lowerAmount;
}

export function findGoalSeekResultForTargetEndBalance(inputs, targetEndBalance) {
    const baseWithdrawal = findMonthlyWithdrawalForTargetEndBalance(inputs, targetEndBalance);
    if (baseWithdrawal === null) return null;

    const effectiveInputs = { ...withFixedWithdrawalTarget(inputs), monthlyNetIncomeDesired: baseWithdrawal };
    const projection = calculateRetirementProjection(effectiveInputs, null, { skipValidation: baseWithdrawal === 0 });
    return {
        baseWithdrawal,
        effectiveWithdrawal: Math.round(projection.averageNetWithdrawal),
        effectiveInputs,
        projection,
    };
}

export function runProjectionWithGoalSeek(inputs, { includeMonthlyBreakEven = false } = {}) {
    const targetEnd = parseFloat(inputs.targetEndBalance);
    const seekResult = Number.isFinite(targetEnd) && targetEnd >= 0
        ? findGoalSeekResultForTargetEndBalance(inputs, targetEnd)
        : null;
    const projection = seekResult?.projection ?? calculateRetirementProjection(inputs);
    const goalSeekWithdrawal = seekResult?.baseWithdrawal ?? null;

    if (seekResult) {
        projection.goalSeekBaseWithdrawal = seekResult.baseWithdrawal;
        projection.goalSeekEffectiveWithdrawal = seekResult.effectiveWithdrawal;
        projection.goalSeekTargetEndBalance = targetEnd;
    }

    if (includeMonthlyBreakEven) {
        projection.monthlyBreakEven = calculateMonthlyBreakEven(seekResult?.effectiveInputs ?? inputs, projection);
        const zeroTargetResult = targetEnd === 0 ? seekResult : findGoalSeekResultForTargetEndBalance(inputs, 0);
        projection.withdrawalAtZero = zeroTargetResult ? {
            averageNetWithdrawal: zeroTargetResult.effectiveWithdrawal,
            balanceAtEnd: zeroTargetResult.projection.balanceAtEnd,
        } : null;
    }

    return { projection, goalSeekWithdrawal };
}
