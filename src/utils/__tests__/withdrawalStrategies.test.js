import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator.js';

// Simple, analytically checkable setup: retire today with 1M, 10 years, 6%/yr, no tax, no buckets
const base = {
    currentAge: 60,
    retirementStartAge: 60,
    retirementEndAge: 70,
    currentSavings: 1000000,
    monthlyContribution: 0,
    annualReturnRate: 6,
    taxRate: 0,
    monthlyNetIncomeDesired: 5000,
    inflationRate: 0,
    lifeEvents: [],
    language: 'he',
    withdrawalPercentage: 4,
    capeRatio: 25,
};
const r = Math.pow(1.06, 1 / 12) - 1;
const run = (overrides) => calculateRetirementProjection({ ...base, ...overrides });
const yearlyGross = (res) => res.history.filter(h => h.phase === 'decumulation').map(h => h.yearlyGrossWithdrawal);
const y0 = new Date().getFullYear();
// Retirement month 1 is next month, so with the year-boundary the crash year below covers year 1 (mostly) of retirement
const crashRates = () => {
    const rates = {};
    const first = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).getFullYear();
    for (let y = y0; y <= y0 + 12; y++) rates[y] = 6;
    rates[first] = -20;
    return rates;
};

describe('withdrawal strategies — exact behaviour', () => {
    it('target-based (fixed): end balance matches the annuity formula', () => {
        const g = Math.pow(1 + r, 120);
        expect(run({ withdrawalStrategy: 'fixed' }).balanceAtEnd).toBeCloseTo(1e6 * g - 5000 * (g - 1) / r, 2);
    });

    it('4% rule: 4% of the retirement balance per year, constant', () => {
        yearlyGross(run({ withdrawalStrategy: 'fourPercent' })).forEach(y => expect(y).toBeCloseTo(40000, 4));
    });

    it('% of portfolio: X%/12 of the current balance each month', () => {
        let b = 1e6;
        let year1 = 0;
        for (let m = 0; m < 12; m++) { b *= 1 + r; const w = b * 0.04 / 12; year1 += w; b -= w; }
        expect(yearlyGross(run({ withdrawalStrategy: 'percentage' }))[0]).toBeCloseTo(year1, 4);
    });

    it('interest only: withdraws exactly the growth, balance stays flat', () => {
        const res = run({ withdrawalStrategy: 'interestOnly' });
        expect(res.balanceAtEnd).toBeCloseTo(1e6, 4);
        expect(yearlyGross(res)[0]).toBeCloseTo(1e6 * r * 12, 4);
    });

    it('CAPE: 1.5% + 0.5/CAPE of the current balance (floor 2.5%)', () => {
        let b = 1e6;
        let year1 = 0;
        for (let m = 0; m < 12; m++) { b *= 1 + r; const w = b * 0.035 / 12; year1 += w; b -= w; }
        expect(yearlyGross(run({ withdrawalStrategy: 'cape' }))[0]).toBeCloseTo(year1, 4);
    });

    it('VPW: level payment at the expected return, ending at exactly 0', () => {
        const res = run({ withdrawalStrategy: 'vpw' });
        const v = 1 / (1 + r);
        const monthly = 1e6 * (1 + r) * (1 - v) / (1 - Math.pow(v, 120)); // first draw after month-1 interest
        const years = yearlyGross(res);
        years.forEach(y => expect(y).toBeCloseTo(monthly * 12, 2));
        expect(res.balanceAtEnd).toBeCloseTo(0, 4);
    });

    it('VPW with buckets and tax still ends at 0 without a shortfall', () => {
        const res = run({
            withdrawalStrategy: 'vpw', taxRate: 25, enableBuckets: true,
            bucketSafeRate: 3, bucketSurplusRate: 6, bucketSafeAmount: 200000, bucketSafeDrawMode: 'first',
        });
        expect(res.balanceAtEnd).toBeLessThan(1);
        expect(res.hasRetirementFundingShortfall).toBe(false);
    });

    it('dynamic: equals fixed with steady returns', () => {
        expect(run({ withdrawalStrategy: 'dynamic' }).balanceAtEnd).toBeCloseTo(run({ withdrawalStrategy: 'fixed' }).balanceAtEnd, 6);
    });

    it('dynamic and guardrails: a bad year cuts withdrawals from the START of the next retirement year', () => {
        const variable = { variableRatesEnabled: true, variableRates: crashRates() };
        const dyn = yearlyGross(run({ withdrawalStrategy: 'dynamic', ...variable }));
        expect(dyn[0]).toBeCloseTo(60000, 4);          // year 1 untouched
        expect(dyn[1]).toBeCloseTo(54000, 4);          // -10% from year 2
        const gr = yearlyGross(run({ withdrawalStrategy: 'guardrails', ...variable }));
        expect(gr[0]).toBeCloseTo(60000, 4);
        expect(gr[1]).toBeLessThan(60000);
    });

    it('guardrails: no change while the withdrawal rate stays within ±20% of the initial rate', () => {
        yearlyGross(run({ withdrawalStrategy: 'guardrails' })).forEach(y => expect(y).toBeCloseTo(60000, 4));
    });

    it.each(['fourPercent', 'percentage', 'interestOnly', 'vpw', 'cape'])(
        '%s: outside income comes on top — the portfolio draw does not change',
        (strategy) => {
            const income = { additionalYearlyIncome: [{ startYear: 2000, endYear: 2200, monthlyAmount: 2000 }] };
            const without = run({ withdrawalStrategy: strategy });
            const withIncome = run({ withdrawalStrategy: strategy, ...income });
            expect(yearlyGross(withIncome)).toEqual(yearlyGross(without));
            expect(withIncome.balanceAtEnd).toBeCloseTo(without.balanceAtEnd, 4);
        }
    );

    it('4% rule: the portfolio draw plus outside income counts toward the spending target', () => {
        // 4% of 1M = 3,333/month; target 5,000 → 1,667 short without income, covered with +2,000
        const without = run({ withdrawalStrategy: 'fourPercent' });
        expect(without.retirementIncomeCoverage.shortfallMonths).toBe(120);
        const withIncome = run({ withdrawalStrategy: 'fourPercent', additionalYearlyIncome: [{ startYear: 2000, endYear: 2200, monthlyAmount: 2000 }] });
        expect(withIncome.retirementIncomeCoverage.shortfallMonths).toBe(0);
    });

    it.each(['fixed', 'dynamic', 'guardrails'])('%s: outside income reduces the portfolio draw (it funds the target)', (strategy) => {
        const withIncome = run({ withdrawalStrategy: strategy, additionalYearlyIncome: [{ startYear: 2000, endYear: 2200, monthlyAmount: 2000 }] });
        expect(yearlyGross(withIncome)[0]).toBeCloseTo(3000 * 12, 4);
    });
});
