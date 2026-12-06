import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import { EVENT_TYPES } from '../../constants';

const now = new Date();
const inYears = (y) => ({ year: now.getFullYear() + y, month: 6 });
const expense = (amount, date) => ({ id: `x${date.year}`, type: EVENT_TYPES.ONE_TIME_EXPENSE, amount, startDate: date, enabled: true });

const base = {
    currentAge: 50, retirementStartAge: 60, retirementEndAge: 85,
    currentSavings: 1_000_000, monthlyContribution: 0,
    monthlyNetIncomeDesired: 5000, annualReturnRate: 6, taxRate: 25, inflationRate: 0,
};

describe('capital gains tax on one-time expenses in retirement', () => {
    it('in retirement: a one-time expense adds tax (non-bucket and bucket modes)', () => {
        const ev = [expense(150_000, inYears(15))];
        for (const bucketInputs of [{}, { enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 7, bucketSafeAmount: 300_000 }]) {
            const without = calculateRetirementProjection({ ...base, ...bucketInputs });
            const withExpense = calculateRetirementProjection({ ...base, ...bucketInputs, lifeEvents: ev });
            const extraTax = withExpense.totalTaxPaid - without.totalTaxPaid;
            // The expense itself is taxed; later withdrawals see a smaller balance, so compare loosely
            expect(extraTax).toBeGreaterThan(0);
            expect(Number.isFinite(withExpense.balanceAtEnd)).toBe(true);
        }
    });

    it('in retirement: the extra tax matches the profit share at the time of the sale (no withdrawals)', () => {
        // No spending, so the only sale is the expense: tax = gross × profitShare × 25%
        const inputs = { ...base, retirementStartAge: 50, monthlyNetIncomeDesired: 0, lifeEvents: [expense(100_000, inYears(10))] };
        const res = calculateRetirementProjection(inputs);
        expect(res.totalTaxPaid).toBeGreaterThan(0);
        // After ~10 years at 6% the profit share is ~44% → effective tax ≈ 11% → tax ≈ 12.4K on a 100K net expense
        expect(res.totalTaxPaid).toBeGreaterThan(10_000);
        expect(res.totalTaxPaid).toBeLessThan(15_000);
    });

    describe('income pays an exceptional expense first; only the rest is sold and taxed', () => {
        const income = (amount, date) => ({ id: `i${date.year}`, type: EVENT_TYPES.ONE_TIME_INCOME, amount, startDate: date, enabled: true });

        it('in retirement: a same-month one-time income pays the expense first', () => {
            const d = inYears(15);
            const inputs = { ...base, monthlyNetIncomeDesired: 0 };
            const res = calculateRetirementProjection({ ...inputs, lifeEvents: [expense(100_000, d), income(100_000, d)] });
            expect(res.totalTaxPaid).toBe(0);
        });

        it('in retirement: income above regular spending pays the expense before any sale', () => {
            // No regular spending; 3K of income in the expense month only
            const d = inYears(15);
            const spare = { id: 'inc', type: EVENT_TYPES.INCOME_CHANGE, monthlyChange: 3000, startDate: d, endDate: d, enabled: true };
            const inputs = { ...base, monthlyNetIncomeDesired: 0 };
            const small = calculateRetirementProjection({ ...inputs, lifeEvents: [spare, expense(2500, d)] });
            expect(small.totalTaxPaid).toBe(0);
            // 53K expense − 3K income → 50K sold: same tax as selling 50K with no income
            const large = calculateRetirementProjection({ ...inputs, lifeEvents: [spare, expense(53_000, d)] });
            const plain = calculateRetirementProjection({ ...inputs, lifeEvents: [expense(50_000, d)] });
            expect(plain.totalTaxPaid).toBeGreaterThan(0);
            expect(large.totalTaxPaid).toBeCloseTo(plain.totalTaxPaid, 0);
        });
    });

    it('in retirement: an expense marked not taxable is deducted as entered, with no tax', () => {
        const d = inYears(15);
        const inputs = { ...base, monthlyNetIncomeDesired: 0 };
        const untaxed = { ...expense(100_000, d), taxable: false };
        const plain = calculateRetirementProjection(inputs);
        for (const bucketInputs of [{}, { enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 7, bucketSafeAmount: 300_000 }]) {
            const res = calculateRetirementProjection({ ...inputs, ...bucketInputs, lifeEvents: [untaxed] });
            expect(res.totalTaxPaid).toBe(0);
            const taxed = calculateRetirementProjection({ ...inputs, ...bucketInputs, lifeEvents: [expense(100_000, d)] });
            expect(taxed.totalTaxPaid).toBeGreaterThan(0);
            expect(res.balanceAtEnd).toBeGreaterThan(taxed.balanceAtEnd);
        }
        // Non-bucket: exactly 100K less at the time of the expense
        const res = calculateRetirementProjection({ ...inputs, lifeEvents: [untaxed] });
        expect(plain.balanceAtEnd - res.balanceAtEnd).toBeGreaterThan(100_000);
    });
});
