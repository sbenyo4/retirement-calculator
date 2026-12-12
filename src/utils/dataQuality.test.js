import { expect, it } from 'vitest';
import { DEFAULT_INPUTS } from '../constants';
import { reviewPlan } from './dataQuality';
import { isBudgetItemPaused, toMonthly } from './budgetMonthly';

const now = new Date(2026, 0, 1);
const base = { ...DEFAULT_INPUTS, currentAge: 53, retirementStartAge: 54, retirementEndAge: 70 };
const review = (changes, options) => reviewPlan({ ...base, ...changes }, { now, t: key => key, ...options });
const codes = result => result.notes.map(note => note.id);

it('distinguishes missing dates from old data and ignores default NI when pension inclusion is off', () => {
    const ni = { type: 'nationalInsurance', amount: 2200 };
    expect(codes(review({ pensionIncomeSources: [ni] }))).toEqual([]);
    expect(review({}).missing).toHaveLength(3);
    expect(codes(review({ pensionIncomeSources: [{ amount: 2000, type: 'pension' }],
        pensionMaslekaSummary: { asOfDate: '2024-01-01' } }, { fiscalUpdatedAt: Date.UTC(2024, 0, 1) })))
        .toEqual(['excluded', 'pension', 'fiscal']);
});

it('checks active overlapping events and equal recurring income within the retirement period', () => {
    const event = { type: 'incomeChange', startDate: { year: 2027, month: 3 }, endDate: { year: 2027, month: 5 }, monthlyChange: 1500 };
    const extra = { startYear: 2027, monthlyAmount: 1500 };
    expect(codes(review({ lifeEvents: [event, { ...event, startDate: { year: 2027, month: 5 } }],
        additionalYearlyIncome: [extra] }))).toEqual(['event-1', 'duplicate-1']);
    expect(codes(review({ lifeEvents: [event, { ...event, enabled: false }],
        additionalYearlyIncome: [{ ...extra, startYear: 2028 }, { ...extra, enabled: false }] }))).toEqual([]);
    expect(codes(review({ includePensionInProjection: true, pensionIncomeSources: [{ startAge: 54, amount: 1500 }],
        additionalYearlyIncome: [extra] }))).toEqual(['duplicate-0']);
});

it('compares active base budget against the first withdrawal target including overrides or goal seek', () => {
    expect(toMonthly({ amount: 60000, frequency: 'annual' })).toBe(5000);
    expect(toMonthly({ type: 'loan', tracks: [{ amount: 30, endDate: '2000-01' }, { amount: 12 }] })).toBe(12);
    expect(isBudgetItemPaused({ status: 'paused' })).toBe(true);
    const yearlyIncomeOverrides = { 2027: 5500 };
    expect(codes(review({ yearlyIncomeOverrides }, { monthlyBudget: 5000 }))).toEqual([]);
    expect(codes(review({ yearlyIncomeOverrides, inflationRate: 5 }, { monthlyBudget: 5000, goalSeekWithdrawal: 3000 })))
        .toEqual(['inflation', 'budget']);
});
