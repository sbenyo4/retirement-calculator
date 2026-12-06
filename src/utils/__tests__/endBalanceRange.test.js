import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator.js';
import { computeEndBalanceRange } from '../endBalanceRange.js';
import { EVENT_TYPES } from '../../constants.js';

const monthFromNow = (offset) => {
    const d = new Date();
    const t = new Date(d.getFullYear(), d.getMonth() + offset, 1);
    return { year: t.getFullYear(), month: t.getMonth() + 1 };
};

const base = {
    currentAge: 52.8,
    retirementStartAge: 54.7,
    retirementEndAge: 65,
    currentSavings: 4630000,
    monthlyContribution: 18000,
    annualReturnRate: 6,
    taxRate: 25,
    monthlyNetIncomeDesired: 13500,
    inflationRate: 0,
    bucketSafeRate: 3,
    bucketSurplusRate: 6,
    bucketSafeTaxRate: 15,
    bucketSafeTaxMode: 'nominal',
    withdrawalStrategy: 'fixed',
    variableRatesEnabled: false,
    language: 'he',
    lifeEvents: [
        { id: 'a', type: EVENT_TYPES.ONE_TIME_INCOME, amount: 80000, startDate: monthFromNow(4), enabled: true },
        { id: 'b', type: EVENT_TYPES.ONE_TIME_INCOME, amount: 60000, startDate: monthFromNow(18), enabled: true },
        { id: 'c', type: EVENT_TYPES.ONE_TIME_INCOME, amount: 200000, startDate: monthFromNow(30), enabled: true },
    ],
};

describe('market end-balance range', () => {
    it.each([
        ['buckets, fixed safe amount', { enableBuckets: true, bucketSafeAmount: 500000, bucketSafeDrawMode: 'drawdown' }],
        ['buckets, auto safe amount', { enableBuckets: true }],
        ['no buckets', { enableBuckets: false }],
        ['no buckets, high spending', { enableBuckets: false, monthlyNetIncomeDesired: 25000 }],
    ])('contains the steady-rate end balance (%s)', (_name, overrides) => {
        const inputs = { ...base, ...overrides };
        const results = calculateRetirementProjection(inputs);
        const range = computeEndBalanceRange({ inputs, activeResults: results, mode: 'market' });
        expect(range).not.toBeNull();
        // Same compound return as the steady path: only the ORDER of returns differs
        expect(range.minBal).toBeLessThanOrEqual(results.balanceAtEnd + 1);
        expect(range.maxBal).toBeGreaterThanOrEqual(results.balanceAtEnd - 1);
        expect(range.maxBal - range.minBal).toBeGreaterThan(0);
    });
});
