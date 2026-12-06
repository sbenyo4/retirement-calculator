import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator.js';
import { summarizeAccumulation } from '../accumulationSummary.js';
import { EVENT_TYPES } from '../../constants.js';

const baseInputs = {
    currentAge: 52.8,
    retirementStartAge: 53.7, // round(52.8*12)=634 → round(53.7*12)=644 → 10 whole months
    retirementEndAge: 65,
    currentSavings: 4630000,
    monthlyContribution: 18000,
    annualReturnRate: 6,
    taxRate: 25,
    monthlyNetIncomeDesired: 13538,
    inflationRate: 0,
    withdrawalStrategy: 'fixed',
    lifeEvents: [],
    language: 'he',
};

const monthFromNow = (offset) => {
    const d = new Date();
    const t = new Date(d.getFullYear(), d.getMonth() + offset, 1);
    return { year: t.getFullYear(), month: t.getMonth() + 1 };
};

describe('summarizeAccumulation', () => {
    it('uses the engine month count for deposits (not years × 12)', () => {
        const r = calculateRetirementProjection(baseInputs);
        const s = summarizeAccumulation(r, baseInputs);
        expect(s.months).toBe(10);
        expect(s.contributions).toBeCloseTo(180000, 6); // not 18,000 × 12 × 0.9 = 194,400
        expect(s.events).toBe(0);
        expect(s.contributions + s.interest + s.events).toBeCloseTo(r.balanceAtRetirement - 4630000, 4);
        // 10 months at 6%: interest on 4.63M plus on the deposits
        expect(s.interest).toBeGreaterThan(230000);
        expect(s.interest).toBeLessThan(240000);
    });

    it('reports a pre-retirement one-time income as events, not as interest', () => {
        const inputs = {
            ...baseInputs,
            lifeEvents: [{ id: 'e1', type: EVENT_TYPES.ONE_TIME_INCOME, amount: 80000, startDate: monthFromNow(3), enabled: true }],
        };
        const withEvent = summarizeAccumulation(calculateRetirementProjection(inputs), inputs);
        const without = summarizeAccumulation(calculateRetirementProjection(baseInputs), baseInputs);
        expect(withEvent.events).toBeCloseTo(80000, 6);
        expect(withEvent.contributions).toBeCloseTo(180000, 6);
        // Only the growth earned on the 80K (7 months at 6%) is added to interest
        expect(withEvent.interest - without.interest).toBeGreaterThan(2000);
        expect(withEvent.interest - without.interest).toBeLessThan(3500);
    });

    it('growth factor follows the engine months and per-year variable rates', () => {
        const flat = summarizeAccumulation(calculateRetirementProjection(baseInputs), baseInputs);
        expect(flat.growthFactor).toBeCloseTo(Math.pow(1.06, 10 / 12), 10);

        const now = new Date();
        const nextYear = now.getFullYear() + 1;
        const varInputs = { ...baseInputs, variableRatesEnabled: true, variableRates: { [nextYear]: 10 } };
        const r = calculateRetirementProjection(varInputs);
        const s = summarizeAccumulation(r, varInputs);
        let expected = 1;
        for (let m = 1; m <= 10; m++) {
            const yearOfMonth = new Date(now.getFullYear(), now.getMonth() + m, 1).getFullYear();
            expected *= Math.pow(yearOfMonth === nextYear ? 1.10 : 1.06, 1 / 12);
        }
        expect(s.growthFactor).toBeCloseTo(expected, 10);
        // Discounting the retirement balance's current-savings part reproduces current savings
        const savingsPart = r.balanceAtRetirement - s.contributions - s.events;
        expect(savingsPart).toBeGreaterThan(4630000 * s.growthFactor - 1); // deposits also earn interest
    });

    it('falls back to whole months when no breakdown is available', () => {
        const s = summarizeAccumulation({ balanceAtRetirement: 5000000 }, baseInputs);
        expect(s.months).toBe(10);
        expect(s.contributions).toBe(180000);
        expect(s.interest).toBe(5000000 - 4630000 - 180000);
        expect(s.growthFactor).toBeCloseTo(Math.pow(1.06, 10 / 12), 10);
    });
});
