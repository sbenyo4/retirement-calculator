import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import { toPurchasingPower, canShowPurchasingPower } from '../valueView';

const base = {
    currentAge: 50, retirementStartAge: 60, retirementEndAge: 70,
    currentSavings: 1_000_000, monthlyContribution: 0,
    annualReturnRate: 6, inflationRate: 2, taxRate: 25,
    monthlyNetIncomeDesired: 5000, withdrawalStrategy: 'fixed',
};
const run = (extra = {}) => calculateRetirementProjection({ ...base, ...extra }, null, { skipNI: true });

describe('purchasing-power view', () => {
    it('is only offered with inflation in the nominal model', () => {
        expect(canShowPurchasingPower(base)).toBe(true);
        expect(canShowPurchasingPower({ ...base, inflationRate: 0 })).toBe(false);
        expect(canShowPurchasingPower({ ...base, inflationModel: 'real' })).toBe(false);
    });

    it('deflates the balance at retirement exactly (₪1,790,848 → ₪1,469,120)', () => {
        const today = toPurchasingPower(run(), base);
        expect(today.valueView).toBe('today');
        expect(today.balanceAtRetirement).toBeCloseTo(1_000_000 * 1.06 ** 10 / 1.02 ** 10, 0);
        // Same as the legacy real-terms model before any withdrawals
        expect(today.balanceAtRetirement).toBeCloseTo(run({ inflationModel: 'real' }).balanceAtRetirement, 0);
    });

    it('deflates each history row at its own month', () => {
        const nominal = run();
        const today = toPurchasingPower(nominal, base);
        nominal.history.forEach((row, i) => {
            expect(today.history[i].balance).toBeCloseTo(row.balance / 1.02 ** (row.month / 12), 4);
        });
        expect(today.balanceAtEnd).toBeCloseTo(nominal.balanceAtEnd / 1.02 ** (nominal.history.at(-1).month / 12), 4);
    });

    it('fixed shekel withdrawals buy less every year', () => {
        const today = toPurchasingPower(run(), base);
        const nets = today.history
            .filter(h => h.phase === 'decumulation' && h.month > 120 && (h.month - 120) % 12 === 0)
            .map(h => h.yearlyNetWithdrawal);
        expect(nets.length).toBeGreaterThan(3);
        for (let i = 1; i < nets.length; i++) expect(nets[i]).toBeLessThan(nets[i - 1]);
        expect(today.averageNetWithdrawal).toBeLessThan(run().averageNetWithdrawal);
    });

    it('leaves results unchanged without inflation', () => {
        const r = run({ inflationRate: 0 });
        expect(toPurchasingPower(r, { ...base, inflationRate: 0 })).toBe(r);
    });
});
