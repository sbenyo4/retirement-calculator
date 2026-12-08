import { describe, it, expect } from 'vitest';
import { DEFAULT_INPUTS, EVENT_TYPES, WITHDRAWAL_STRATEGIES } from '../../constants';
import { calculateRetirementProjection } from '../calculator';
import {
    evaluateLevers,
    withLowerSpending,
    withExtraContribution,
    withRetirementWork,
    withHigherReturn,
    withoutLifeEvent,
    expenseLifeEvents,
    PER_UNIT_AMOUNT,
} from '../levers';

const year = new Date().getFullYear();
const inputs = {
    ...DEFAULT_INPUTS,
    currentAge: 50,
    retirementStartAge: 55,
    retirementEndAge: 90,
    currentSavings: 3_000_000,
    monthlyContribution: 8000,
    monthlyNetIncomeDesired: 15000,
    annualReturnRate: 6,
    taxRate: 25,
    lifeEvents: [
        { id: 'car', type: EVENT_TYPES.ONE_TIME_EXPENSE, amount: 200000, description: 'רכב', startDate: { year: year + 8, month: 3 }, enabled: true },
        { id: 'off', type: EVENT_TYPES.ONE_TIME_EXPENSE, amount: 50000, description: 'כבוי', startDate: { year: year + 9, month: 1 }, enabled: false },
        { id: 'gift', type: EVENT_TYPES.ONE_TIME_INCOME, amount: 100000, description: 'ירושה', startDate: { year: year + 10, month: 1 }, enabled: true },
    ],
};
const ctx = { yearsToRetirement: 5, retirementStartYear: year + 5 };
const endOf = (i) => calculateRetirementProjection(i, null, { skipNI: true, skipRequiredCapitalSearch: true }).balanceAtEnd;

describe('levers', () => {
    it('base matches the projection, and every lever equals a direct run with that one change', () => {
        const r = evaluateLevers(inputs, {}, ctx);
        expect(r.base.end).toBeCloseTo(endOf(inputs), 0);
        const byId = Object.fromEntries(r.rows.map(row => [row.id, row]));
        expect(byId.expense.end).toBeCloseTo(endOf(withLowerSpending(inputs, 500)), 0);
        expect(byId.contribution.end).toBeCloseTo(endOf(withExtraContribution(inputs, 1000)), 0);
        expect(byId.work.end).toBeCloseTo(endOf(withRetirementWork(inputs, 3000, 5, year + 5)), 0);
        expect(byId.return.end).toBeCloseTo(endOf(withHigherReturn(inputs, 0.3)), 0);
        expect(byId['event:car'].end).toBeCloseTo(endOf(withoutLifeEvent(inputs, 'car')), 0);
        for (const row of r.rows) expect(row.delta).toBeCloseTo(row.end - r.base.end, 6);
    });

    it('every lever raises the end balance and rows are sorted by effect', () => {
        const { rows } = evaluateLevers(inputs, {}, ctx);
        for (const row of rows) expect(row.delta).toBeGreaterThan(0);
        for (let i = 1; i < rows.length; i++) expect(rows[i - 1].delta).toBeGreaterThanOrEqual(rows[i].delta);
    });

    it('only enabled expense events become levers', () => {
        expect(expenseLifeEvents(inputs).map(e => e.id)).toEqual(['car']);
        const ids = evaluateLevers(inputs, {}, ctx).rows.map(r => r.id);
        expect(ids).toContain('event:car');
        expect(ids).not.toContain('event:off');
        expect(ids).not.toContain('event:gift');
    });

    it('no saving lever once retired; adjustable levers stay listed at 0', () => {
        const retired = evaluateLevers(inputs, { expenseCut: 0 }, { ...ctx, yearsToRetirement: 0 });
        const ids = retired.rows.map(r => r.id);
        expect(ids).not.toContain('contribution');
        expect(ids).toContain('expense');
        expect(retired.rows.find(r => r.id === 'expense').delta).toBeCloseTo(0, 6);
        expect(retired.perUnit.map(p => p.id)).not.toContain('contribution');
    });

    it('lower spending also lowers per-year income overrides', () => {
        const next = withLowerSpending({ ...inputs, yearlyIncomeOverrides: { [year + 6]: 20000, [year + 7]: 300 } }, 500);
        expect(next.monthlyNetIncomeDesired).toBe(14500);
        expect(next.yearlyIncomeOverrides).toEqual({ [year + 6]: 19500, [year + 7]: 0 });
    });

    it('higher return shifts the surplus bucket and per-year maps, not the safe bucket', () => {
        const next = withHigherReturn({
            ...inputs, enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 7,
            variableRates: { 2030: 5 }, surplusVariableRates: { 2030: 8 }, safeVariableRates: { 2030: 3 },
        }, 0.5);
        expect(next.annualReturnRate).toBe(6.5);
        expect(next.bucketSurplusRate).toBe(7.5);
        expect(next.bucketSafeRate).toBe(3);
        expect(next.variableRates).toEqual({ 2030: 5.5 });
        expect(next.surplusVariableRates).toEqual({ 2030: 8.5 });
        expect(next.safeVariableRates).toEqual({ 2030: 3 });
    });

    it('spending has no effect under a portfolio-defined strategy, and says so', () => {
        const r = evaluateLevers({ ...inputs, withdrawalStrategy: WITHDRAWAL_STRATEGIES.FOUR_PERCENT }, {}, ctx);
        expect(r.spendingHasNoEffect).toBe(true);
        expect(r.rows.find(row => row.id === 'expense').delta).toBeCloseTo(0, 6);
    });

    it('per-unit comparison uses the same monthly amount in each lever', () => {
        const r = evaluateLevers(inputs, {}, ctx);
        const byId = Object.fromEntries(r.perUnit.map(p => [p.id, p]));
        expect(byId.expense.end).toBeCloseTo(endOf(withLowerSpending(inputs, PER_UNIT_AMOUNT)), 0);
        expect(byId.contribution.end).toBeCloseTo(endOf(withExtraContribution(inputs, PER_UNIT_AMOUNT)), 0);
        expect(byId.work.end).toBeCloseTo(endOf(withRetirementWork(inputs, PER_UNIT_AMOUNT, 5, year + 5)), 0);
    });

    it('levers do not mutate the inputs', () => {
        const snapshot = JSON.stringify(inputs);
        evaluateLevers(inputs, {}, ctx);
        expect(JSON.stringify(inputs)).toBe(snapshot);
    });
});
