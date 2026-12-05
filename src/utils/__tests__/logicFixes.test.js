import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import { calculateSimulation, SIMULATION_TYPES } from '../simulation-calculator';
import { EVENT_TYPES, WITHDRAWAL_STRATEGIES } from '../../constants';

const futureDate = (yearsAhead) => ({ year: new Date().getFullYear() + yearsAhead, month: 6 });

describe('logic fixes — regression guards', () => {
    it('PERCENTAGE strategy withdraws X% of the portfolio GROSS (before tax)', () => {
        const inputs = {
            currentAge: 50, retirementStartAge: 50, retirementEndAge: 80,
            currentSavings: 1000000, monthlyContribution: 0,
            monthlyNetIncomeDesired: 1, annualReturnRate: 6, taxRate: 25,
            withdrawalStrategy: WITHDRAWAL_STRATEGIES.PERCENTAGE, withdrawalPercentage: 4,
        };
        const res = calculateRetirementProjection(inputs);
        const monthlyRate = Math.pow(1.06, 1 / 12) - 1;
        const expectedGross = 1000000 * (1 + monthlyRate) * 0.04 / 12;
        expect(res.initialGrossWithdrawal).toBeCloseTo(expectedGross, 2);
        // Net is lower than gross because tax is paid on the profit portion
        expect(res.initialNetWithdrawal).toBeLessThan(res.initialGrossWithdrawal);
    });

    it('CAPE strategy rate is applied to the GROSS withdrawal', () => {
        const inputs = {
            currentAge: 50, retirementStartAge: 50, retirementEndAge: 80,
            currentSavings: 1000000, monthlyContribution: 0,
            monthlyNetIncomeDesired: 1, annualReturnRate: 6, taxRate: 25,
            withdrawalStrategy: WITHDRAWAL_STRATEGIES.CAPE, capeRatio: 25,
        };
        const res = calculateRetirementProjection(inputs);
        const monthlyRate = Math.pow(1.06, 1 / 12) - 1;
        const capeRate = Math.max(0.025, 0.5 / 25 + 0.015);
        expect(res.initialGrossWithdrawal).toBeCloseTo(1000000 * (1 + monthlyRate) * capeRate / 12, 2);
    });

    it('DYNAMIC strategy in bucket mode does not cut spending when buckets earn exactly their configured rates', () => {
        const inputs = {
            currentAge: 60, retirementStartAge: 60, retirementEndAge: 80,
            currentSavings: 2000000, monthlyContribution: 0,
            monthlyNetIncomeDesired: 3000, annualReturnRate: 10, taxRate: 0,
            withdrawalStrategy: WITHDRAWAL_STRATEGIES.DYNAMIC,
            enableBuckets: true, bucketSafeAmount: 1000000,
            bucketSafeRate: 0, bucketSurplusRate: 6,
        };
        const res = calculateRetirementProjection(inputs);
        // Blended bucket return (~3%) is far below the 10% portfolio rate; the old benchmark
        // treated that as underperformance and cut spending every year.
        expect(res.averageNetWithdrawal).toBeCloseTo(3000, 0);
    });

    it('history.withdrawal is the actual gross withdrawn in the period, not last month × 12', () => {
        const inputs = {
            currentAge: 40, retirementStartAge: 41, retirementEndAge: 60,
            currentSavings: 2000000, monthlyContribution: 0,
            monthlyNetIncomeDesired: 5000, annualReturnRate: 5, taxRate: 25,
            lifeEvents: [{
                id: 'e1', type: EVENT_TYPES.EXPENSE_CHANGE, enabled: true, monthlyChange: 3000,
                startDate: futureDate(5), endDate: futureDate(8),
            }],
        };
        const res = calculateRetirementProjection(inputs);
        const decum = res.history.filter(h => h.phase === 'decumulation');
        expect(decum.length).toBeGreaterThan(0);
        decum.forEach(h => {
            expect(h.withdrawal).toBeCloseTo(h.yearlyGrossWithdrawal, 6);
        });
    });

    it('life events without an explicit `enabled` flag are applied (treated as enabled)', () => {
        const base = {
            currentAge: 40, retirementStartAge: 60, retirementEndAge: 85,
            currentSavings: 500000, monthlyContribution: 2000,
            monthlyNetIncomeDesired: 8000, annualReturnRate: 5, taxRate: 25,
        };
        const withoutEvent = calculateRetirementProjection(base);
        const withEvent = calculateRetirementProjection({
            ...base,
            lifeEvents: [{ id: 'e1', type: EVENT_TYPES.ONE_TIME_EXPENSE, amount: 100000, startDate: futureDate(3) }],
        });
        expect(withEvent.balanceAtRetirement).toBeLessThan(withoutEvent.balanceAtRetirement);

        const disabled = calculateRetirementProjection({
            ...base,
            lifeEvents: [{ id: 'e1', type: EVENT_TYPES.ONE_TIME_EXPENSE, amount: 100000, startDate: futureDate(3), enabled: false }],
        });
        expect(disabled.balanceAtRetirement).toBeCloseTo(withoutEvent.balanceAtRetirement, 6);
    });

    it('Monte Carlo is deterministic for identical inputs', () => {
        const inputs = {
            currentAge: 45, retirementStartAge: 60, retirementEndAge: 85,
            currentSavings: 800000, monthlyContribution: 3000,
            monthlyNetIncomeDesired: 9000, annualReturnRate: 7, taxRate: 25,
        };
        const a = calculateSimulation(inputs, SIMULATION_TYPES.MONTE_CARLO);
        const b = calculateSimulation(inputs, SIMULATION_TYPES.MONTE_CARLO);
        expect(a.balanceAtEnd).toBe(b.balanceAtEnd);
        expect(a.simulationFundingRatePct).toBe(b.simulationFundingRatePct);
        expect(a.simulationRange).toEqual(b.simulationRange);
    });
});
