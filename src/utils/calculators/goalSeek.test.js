import { describe, expect, it } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import {
    findGoalSeekResultForTargetEndBalance,
    findMonthlyWithdrawalForTargetEndBalance,
    runProjectionWithGoalSeek
} from './goalSeek';

describe('monthly break-even alternatives', () => {
    const inputs = {
        currentAge: 64,
        retirementStartAge: 65,
        retirementEndAge: 66,
        currentSavings: 0,
        monthlyContribution: 200,
        monthlyNetIncomeDesired: 1000,
        annualReturnRate: 0,
        taxRate: 0,
        additionalYearlyIncome: [{ startYear: 2000, endYear: 2200, monthlyAmount: 100 }],
    };
    const run = overrides => runProjectionWithGoalSeek(
        { ...inputs, ...overrides },
        { includeMonthlyBreakEven: true }
    ).projection;

    it('finds the two independent amounts when the end balance is clamped to zero', () => {
        const projection = run({});
        expect(projection.balanceAtEnd).toBe(0);
        expect(projection.hasRetirementFundingShortfall).toBe(true);
        expect(projection.maxSustainableNetWithdrawal).toBe(200);
        expect(projection.monthlyBreakEven).toMatchObject({
            additionalMonthlyIncome: 700,
        });
        expect(projection.withdrawalAtZero).toEqual({ monthlySpendingTarget: 300, averageNetWithdrawal: 200, balanceAtEnd: 0 });
        const replay = calculateRetirementProjection({ ...inputs, monthlyNetIncomeDesired: 300 });
        expect(replay.hasRetirementFundingShortfall).toBe(false);
        expect(replay.balanceAtEnd).toBe(0);
        expect(calculateRetirementProjection({ ...inputs, monthlyNetIncomeDesired: 200 }).balanceAtEnd).toBe(1200);
        expect(calculateRetirementProjection({ ...inputs, monthlyNetIncomeDesired: 301 }).hasRetirementFundingShortfall).toBe(true);
    });

    it('shows zero extra income at exact break-even', () => {
        const projection = run({ monthlyContribution: 900 });
        expect(projection.balanceAtEnd).toBe(0);
        expect(projection.hasRetirementFundingShortfall).toBe(false);
        expect(projection.monthlyBreakEven).toMatchObject({ additionalMonthlyIncome: 0, savingsTopUp: 0 });
        expect(projection.withdrawalAtZero).toEqual({ monthlySpendingTarget: 1000, averageNetWithdrawal: 900, balanceAtEnd: 0 });
    });

    it('shows how much the withdrawal target can increase when the end balance is positive', () => {
        const projection = run({ monthlyContribution: 1200 });
        expect(projection.balanceAtEnd).toBeGreaterThan(0);
        expect(projection.monthlyBreakEven).toMatchObject({ additionalMonthlyIncome: 0, savingsTopUp: 0 });
        expect(projection.withdrawalAtZero).toEqual({ monthlySpendingTarget: 1300, averageNetWithdrawal: 1200, balanceAtEnd: 0 });
        expect(run({ monthlyContribution: 1200, monthlyNetIncomeDesired: 1300 }).balanceAtEnd).toBe(0);
    });

    it('finds both alternatives when retirement starts immediately', () => {
        const projection = run({ currentAge: 65 });
        expect(projection.monthlyBreakEven.additionalMonthlyIncome).toBe(900);
        expect(projection.withdrawalAtZero).toEqual({ monthlySpendingTarget: 100, averageNetWithdrawal: 0, balanceAtEnd: 0 });
    });

    it('rounds each alternative toward a funded plan', () => {
        const projection = run({ monthlyContribution: 200.5 });
        expect(projection.monthlyBreakEven.additionalMonthlyIncome).toBe(700);
        expect(projection.withdrawalAtZero).toEqual({ monthlySpendingTarget: 300, averageNetWithdrawal: 200, balanceAtEnd: 6 });
    });

    it('keeps income available when a yearly schedule sets all withdrawal targets', () => {
        const year = new Date().getFullYear();
        const projection = run({
            yearlyIncomeOverrides: { [year + 1]: 1000, [year + 2]: 1000 },
        });
        expect(projection.monthlyBreakEven.additionalMonthlyIncome).toBe(700);
        expect(projection.withdrawalAtZero).toEqual({ monthlySpendingTarget: 300, averageNetWithdrawal: 200, balanceAtEnd: 0 });
    });

    it('finds the minimum one-time addition to existing savings independently of monthly income', () => {
        const { savingsTopUp, totalSavingsAfterTopUp, additionalMonthlyIncome } = run({ currentSavings: '1200' }).monthlyBreakEven;
        expect(savingsTopUp).toBe(7200);
        expect(totalSavingsAfterTopUp).toBe(8400);
        expect(additionalMonthlyIncome).toBe(600);

        const balanced = calculateRetirementProjection({ ...inputs, currentSavings: totalSavingsAfterTopUp });
        expect(balanced.balanceAtEnd).toBe(0);
        expect(balanced.hasRetirementFundingShortfall).toBe(false);
        expect(calculateRetirementProjection({ ...inputs, currentSavings: totalSavingsAfterTopUp - 1 }).hasRetirementFundingShortfall).toBe(true);
    });

    it('requires a savings top-up when a later inflow hides a pre-retirement shortfall', () => {
        const now = new Date();
        const date = (months) => {
            const eventDate = new Date(now.getFullYear(), now.getMonth() + months, 1);
            return { year: eventDate.getFullYear(), month: eventDate.getMonth() + 1 };
        };
        const overrides = {
            currentSavings: 1200,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 200,
            targetEndBalance: '0',
            lifeEvents: [
                { enabled: true, type: 'oneTimeExpense', amount: 5000, startDate: date(1) },
                { enabled: true, type: 'oneTimeIncome', amount: 1200, startDate: date(2) },
            ],
        };
        const projection = run(overrides);
        expect(projection.balanceAtEnd).toBe(0);
        expect(projection.ranOutAtAge).toBeCloseTo(64 + 1 / 12);
        expect(projection.unfundedAccumulationExpenses).toBe(3800);
        expect(projection.withdrawalAtZero).toBeNull();
        expect(projection.monthlyBreakEven).toEqual({
            additionalMonthlyIncome: null,
            savingsTopUp: 3800,
            totalSavingsAfterTopUp: 5000,
        });
        expect(run({ ...overrides, currentSavings: 5000 }).ranOutAtAge).toBeNull();
    });

    it('records a monthly pre-retirement expense that exceeds the available cash', () => {
        const now = new Date();
        const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
        const nextMonth = { year: next.getFullYear(), month: next.getMonth() + 1 };
        const projection = run({
            lifeEvents: [{ enabled: true, type: 'expenseChange', monthlyChange: 300, startDate: nextMonth, endDate: nextMonth }],
        });
        expect(projection.unfundedAccumulationExpenses).toBe(100);
        expect(projection.ranOutAtAge).toBeCloseTo(64 + 1 / 12);
    });
});

describe('goal seek target end balance', () => {
    it('reports an unreachable end balance and still solves a reachable zero-withdrawal target', () => {
        const inputs = { ...baseInputs, currentAge: 60, retirementStartAge: 60, retirementEndAge: 61,
            currentSavings: 120000, annualReturnRate: 0, inflationRate: 0, monthlyNetIncomeDesired: 1000,
            lifeEvents: [], targetEndBalance: '200000' };
        const { projection, goalSeekWithdrawal } = runProjectionWithGoalSeek(inputs);
        expect(goalSeekWithdrawal).toBeNull();
        expect(projection.goalSeekUnreachableTarget).toBe(200000);
        expect(projection.balanceAtEnd).toBeCloseTo(108000);
        expect(findMonthlyWithdrawalForTargetEndBalance(inputs, 120000)).toBe(0);
    });
    const baseInputs = {
        currentAge: 30,
        retirementStartAge: 50,
        retirementEndAge: 70,
        currentSavings: 500000,
        monthlyContribution: 5000,
        monthlyNetIncomeDesired: 10000,
        annualReturnRate: 5,
        taxRate: 25,
        withdrawalStrategy: 'fixed',
    };

    it('returns an income that reproduces the same final balance when entered directly', () => {
        const inputs = {
            ...baseInputs,
            targetEndBalance: '1000000',
        };

        const { projection, goalSeekWithdrawal } = runProjectionWithGoalSeek(inputs);
        const direct = calculateRetirementProjection({
            ...inputs,
            targetEndBalance: '',
            monthlyNetIncomeDesired: goalSeekWithdrawal,
        });

        expect(goalSeekWithdrawal).toBeGreaterThan(0);
        expect(direct.balanceAtEnd).toBe(projection.balanceAtEnd);
    });

    it('uses the same solver for chart-style target balance lookups', () => {
        const targetEndBalance = 750000;
        const withdrawal = findMonthlyWithdrawalForTargetEndBalance(baseInputs, targetEndBalance);
        const direct = calculateRetirementProjection({
            ...baseInputs,
            monthlyNetIncomeDesired: withdrawal,
            targetEndBalance: '',
        });

        const lower = calculateRetirementProjection({
            ...baseInputs,
            monthlyNetIncomeDesired: withdrawal - 1,
            targetEndBalance: '',
        });
        const higher = calculateRetirementProjection({
            ...baseInputs,
            monthlyNetIncomeDesired: withdrawal + 1,
            targetEndBalance: '',
        });

        expect(Math.abs(direct.balanceAtEnd - targetEndBalance)).toBeLessThanOrEqual(
            Math.abs(lower.balanceAtEnd - targetEndBalance)
        );
        expect(Math.abs(direct.balanceAtEnd - targetEndBalance)).toBeLessThanOrEqual(
            Math.abs(higher.balanceAtEnd - targetEndBalance)
        );
    });

    it('expands the search range above the old fixed chart cap', () => {
        const largePortfolioInputs = {
            ...baseInputs,
            currentAge: 60,
            retirementStartAge: 61,
            retirementEndAge: 62,
            currentSavings: 100000000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 1000,
            annualReturnRate: 0,
            taxRate: 0,
        };

        const withdrawal = findMonthlyWithdrawalForTargetEndBalance(largePortfolioInputs, 0);
        const direct = calculateRetirementProjection({
            ...largePortfolioInputs,
            monthlyNetIncomeDesired: withdrawal,
            targetEndBalance: '',
        });

        expect(withdrawal).toBeGreaterThan(100000);
        expect(direct.balanceAtEnd).toBe(4);
        expect(direct.hasRetirementFundingShortfall).toBe(false);
    });

    it('replaces yearly targets and strategy when an end-balance target is set', () => {
        const retirementYear = new Date().getFullYear() + 20;
        const inputs = {
            ...baseInputs,
            monthlyNetIncomeDesired: 14000,
            withdrawalStrategy: 'vpw',
            yearlyIncomeOverrides: {
                [retirementYear]: 6000,
                [retirementYear + 1]: 8000,
                [retirementYear + 2]: 10000,
                [retirementYear + 3]: 12000,
                [retirementYear + 4]: 14000,
                [retirementYear + 5]: 16000,
            },
            targetEndBalance: '6500000',
        };

        const { projection, goalSeekWithdrawal } = runProjectionWithGoalSeek(inputs);
        const seekResult = findGoalSeekResultForTargetEndBalance(inputs, inputs.targetEndBalance);

        expect(projection.goalSeekBaseWithdrawal).toBe(goalSeekWithdrawal);
        expect(projection.goalSeekEffectiveWithdrawal).toBe(seekResult.effectiveWithdrawal);
        expect(projection.goalSeekEffectiveWithdrawal).toBeCloseTo(projection.averageNetWithdrawal, 0);
        expect(goalSeekWithdrawal).toBe(findMonthlyWithdrawalForTargetEndBalance(baseInputs, inputs.targetEndBalance));
        expect(Math.abs(projection.balanceAtEnd - parseFloat(inputs.targetEndBalance))).toBeLessThan(200);
    });

    it('uses the funded withdrawal at a zero target and preserves other income', () => {
        const inputs = {
            ...baseInputs,
            currentAge: 64,
            retirementStartAge: 64,
            retirementEndAge: 65,
            currentSavings: 1200,
            monthlyContribution: 0,
            annualReturnRate: 0,
            taxRate: 0,
            targetEndBalance: '0',
            yearlyIncomeOverrides: { [new Date().getFullYear()]: 20 },
            additionalYearlyIncome: [{ startYear: 2000, endYear: 2200, monthlyAmount: 40 }],
        };
        const { projection, goalSeekWithdrawal } = runProjectionWithGoalSeek(inputs, { includeMonthlyBreakEven: true });
        expect(goalSeekWithdrawal).toBe(140);
        expect(projection.goalSeekTargetEndBalance).toBe(0);
        expect(projection.goalSeekEffectiveWithdrawal).toBe(100);
        expect(projection.averageNetWithdrawal).toBe(100);
        expect(projection.withdrawalAtZero).toEqual({ monthlySpendingTarget: 140, averageNetWithdrawal: 100, balanceAtEnd: 0 });
        expect(projection.hasRetirementFundingShortfall).toBe(false);
        expect(projection.balanceAtEnd).toBe(0);
    });

    it('shows the explicit zero-target average even when no target is entered', () => {
        const now = new Date();
        const firstRetirementYear = new Date(now.getFullYear(), now.getMonth() + 1, 1).getFullYear();
        const inputs = {
            ...baseInputs,
            currentAge: 64,
            retirementStartAge: 64,
            retirementEndAge: 66,
            currentSavings: 2400,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 25,
            annualReturnRate: 0,
            taxRate: 0,
            yearlyIncomeOverrides: { [firstRetirementYear]: 20 },
            additionalYearlyIncome: [{ startYear: 2000, endYear: 2200, monthlyAmount: 10 }],
        };
        const options = { includeMonthlyBreakEven: true };
        const noTarget = runProjectionWithGoalSeek({ ...inputs, targetEndBalance: '' }, options);
        const zeroTarget = runProjectionWithGoalSeek({ ...inputs, targetEndBalance: '0' }, options);
        expect(noTarget.goalSeekWithdrawal).toBeNull();
        expect(noTarget.projection.balanceAtEnd).toBeGreaterThan(0);
        expect(noTarget.projection.balanceAtEnd).toBe(calculateRetirementProjection(inputs).balanceAtEnd);
        expect(noTarget.projection.averageNetWithdrawal).toBeLessThan(100);
        expect(noTarget.projection.withdrawalAtZero).toEqual({ monthlySpendingTarget: 110, averageNetWithdrawal: 100, balanceAtEnd: 0 });
        expect(noTarget.projection.withdrawalAtZero).toEqual(zeroTarget.projection.withdrawalAtZero);
        expect(noTarget.projection.withdrawalAtZero.averageNetWithdrawal).toBe(zeroTarget.projection.averageNetWithdrawal);
    });

    it('leaves a small remainder when rounding up would cause a shortfall', () => {
        const { projection, goalSeekWithdrawal } = runProjectionWithGoalSeek({
            ...baseInputs,
            currentAge: 64,
            retirementStartAge: 64,
            retirementEndAge: 65,
            currentSavings: 1206,
            monthlyContribution: 0,
            annualReturnRate: 0,
            taxRate: 0,
            targetEndBalance: '0',
        });
        expect(goalSeekWithdrawal).toBe(100);
        expect(projection.balanceAtEnd).toBe(6);
        expect(projection.hasRetirementFundingShortfall).toBe(false);
    });
});
