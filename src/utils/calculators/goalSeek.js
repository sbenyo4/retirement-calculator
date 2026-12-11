import { calculateRetirementProjection } from '../calculator';
import { WITHDRAWAL_STRATEGIES } from '../../constants';
import { getMonthsBetweenAges } from '../dateUtils';
import { calculateMonthlyBreakEven, findFirstMatchingAmount } from './monthlyBreakEven.js';
import { isPlanFunded } from './helpers.js';

export function applyResolvedWithdrawalTarget(inputs, monthlyNetIncomeDesired) {
    if (!Number.isFinite(monthlyNetIncomeDesired)) return inputs;
    return {
        ...inputs,
        monthlyNetIncomeDesired,
        withdrawalStrategy: WITHDRAWAL_STRATEGIES.FIXED,
        yearlyIncomeOverrides: {},
        targetEndBalance: '',
    };
}

/**
 * Find a whole-currency monthly spending target using one target for all retirement months.
 * External income and life events still affect what the portfolio actually pays each month.
 */
export function findMonthlyWithdrawalForTargetEndBalance(inputs, targetEndBalance) {
    const targetEnd = parseFloat(targetEndBalance);
    if (!Number.isFinite(targetEnd) || targetEnd < 0 ||
        getMonthsBetweenAges(inputs.retirementStartAge, inputs.retirementEndAge) <= 0) return null;

    const fixedInputs = applyResolvedWithdrawalTarget(inputs, 1);
    const initial = calculateRetirementProjection(fixedInputs, null, { skipNI: true });
    if (initial._accumResult.ranOutAtAge != null) return null;
    const probeOptions = { precomputedAccum: initial._accumResult, skipValidation: true, skipNI: true };
    const project = monthlyNetIncomeDesired => calculateRetirementProjection(
        { ...fixedInputs, monthlyNetIncomeDesired }, null, probeOptions
    );
    const zeroWithdrawal = project(0);
    if (!isPlanFunded(zeroWithdrawal) || zeroWithdrawal.balanceAtEnd < targetEnd - 1e-7) return null;

    const firstTooHigh = findFirstMatchingAmount(amount => {
        if (amount === 0) return false;
        const result = project(amount);
        return !isPlanFunded(result) || result.balanceAtEnd < targetEnd;
    }, parseFloat(inputs.monthlyNetIncomeDesired) || 0);

    if (firstTooHigh === null) return null;
    const lowerAmount = Math.max(0, firstTooHigh - 1);
    const lower = project(lowerAmount);
    if (!isPlanFunded(lower)) return null;

    // For a positive target, the next whole amount can be closer if it's still fully funded.
    if (targetEnd > 0 && firstTooHigh > 0) {
        const higher = project(firstTooHigh);
        if (isPlanFunded(higher) && Math.abs(higher.balanceAtEnd - targetEnd) < Math.abs(lower.balanceAtEnd - targetEnd)) {
            return firstTooHigh;
        }
    }
    return lowerAmount;
}

export function findGoalSeekResultForTargetEndBalance(inputs, targetEndBalance) {
    const baseWithdrawal = findMonthlyWithdrawalForTargetEndBalance(inputs, targetEndBalance);
    if (baseWithdrawal === null) return null;

    const effectiveInputs = applyResolvedWithdrawalTarget(inputs, baseWithdrawal);
    const projection = calculateRetirementProjection(effectiveInputs);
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
    } else if (Number.isFinite(targetEnd) && targetEnd >= 0) {
        projection.goalSeekUnreachableTarget = targetEnd;
    }

    if (includeMonthlyBreakEven) {
        projection.monthlyBreakEven = calculateMonthlyBreakEven(seekResult?.effectiveInputs ?? inputs, projection);
        const zeroTargetResult = targetEnd === 0 ? seekResult : findGoalSeekResultForTargetEndBalance(inputs, 0);
        projection.withdrawalAtZero = zeroTargetResult ? {
            monthlySpendingTarget: zeroTargetResult.baseWithdrawal,
            averageNetWithdrawal: zeroTargetResult.effectiveWithdrawal,
            balanceAtEnd: zeroTargetResult.projection.balanceAtEnd,
        } : null;
    }

    return { projection, goalSeekWithdrawal };
}
