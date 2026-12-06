import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator.js';
import { findRequiredCapital } from '../calculators/requiredCapital.js';
import { EVENT_TYPES } from '../../constants.js';

const monthFromNow = (offset) => {
    const d = new Date();
    const t = new Date(d.getFullYear(), d.getMonth() + offset, 1);
    return { year: t.getFullYear(), month: t.getMonth() + 1 };
};

// Retire immediately so balance at retirement === currentSavings (lets us test the definition directly)
const base = {
    currentAge: 60,
    retirementStartAge: 60,
    retirementEndAge: 72,
    currentSavings: 3000000,
    monthlyContribution: 0,
    annualReturnRate: 6,
    taxRate: 25,
    monthlyNetIncomeDesired: 14000,
    inflationRate: 0,
    withdrawalStrategy: 'fixed',
    language: 'he',
    lifeEvents: [
        { id: 'in1', type: EVENT_TYPES.ONE_TIME_INCOME, amount: 60000, startDate: monthFromNow(18), enabled: true },
        { id: 'in2', type: EVENT_TYPES.ONE_TIME_INCOME, amount: 200000, startDate: monthFromNow(30), enabled: true },
    ],
};
const bucketBase = { ...base, enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 6, bucketSafeTaxRate: 15, bucketSafeTaxMode: 'nominal' };

const modes = [
    ['no buckets', base],
    ['buckets, auto safe amount', bucketBase],
    ['buckets, fixed safe amount drawn in weak years', { ...bucketBase, bucketSafeAmount: 400000, bucketSafeDrawMode: 'weak' }],
    ['buckets, fixed safe amount drawn first', { ...bucketBase, bucketSafeAmount: 600000, bucketSafeDrawMode: 'first' }],
    ['variable rates with a crash year', {
        ...bucketBase,
        bucketSafeAmount: 400000,
        variableRatesEnabled: true,
        surplusVariableRates: { [new Date().getFullYear() + 2]: -20, [new Date().getFullYear() + 3]: 12 },
    }],
];

describe('required capital at retirement = smallest balance that ends at 0', () => {
    it.each(modes)('%s', (_name, inputs) => {
        const required = calculateRetirementProjection(inputs).requiredCapitalAtRetirement;
        expect(required).toBeGreaterThan(0);

        const withMore = calculateRetirementProjection({ ...inputs, currentSavings: required * 1.001 });
        expect(withMore.hasRetirementFundingShortfall).toBe(false);
        expect(withMore.balanceAtEnd).toBeLessThan(required * 0.01); // ends close to 0

        const withLess = calculateRetirementProjection({ ...inputs, currentSavings: required * 0.999 });
        expect(withLess.hasRetirementFundingShortfall).toBe(true);
    });

    it('surplus is balance at retirement minus required capital', () => {
        const r = calculateRetirementProjection({ ...bucketBase, bucketSafeAmount: 400000 });
        expect(r.surplus).toBeCloseTo(r.balanceAtRetirement - r.requiredCapitalAtRetirement, 6);
    });

    it('is 0 when other income covers all spending', () => {
        const r = calculateRetirementProjection({
            ...base,
            lifeEvents: [],
            additionalYearlyIncome: [{ startYear: 2000, endYear: 2200, monthlyAmount: 20000 }],
        });
        expect(r.requiredCapitalAtRetirement).toBe(0);
    });

    it('fast probes (skipNI) keep the analytic estimate', () => {
        const inputs = { ...bucketBase, bucketSafeAmount: 400000 };
        const full = calculateRetirementProjection(inputs);
        const probe = calculateRetirementProjection(inputs, null, { skipNI: true });
        expect(probe.balanceAtEnd).toBeCloseTo(full.balanceAtEnd, 6);
        const forced = calculateRetirementProjection(inputs, null, { skipNI: true, skipRequiredCapitalSearch: false });
        expect(forced.requiredCapitalAtRetirement).toBeCloseTo(full.requiredCapitalAtRetirement, 6);
    });
});

describe('findRequiredCapital', () => {
    it('finds the funding threshold of a monotone simulation', () => {
        const result = findRequiredCapital((b) => ({ hasFundingShortfall: b < 1234567 }), 100);
        expect(result).toBeGreaterThanOrEqual(1234567);
        expect(result - 1234567).toBeLessThan(1);
    });

    it('returns null when no balance funds the plan', () => {
        expect(findRequiredCapital(() => ({ hasFundingShortfall: true }), 1000)).toBeNull();
    });
});

describe('interest-only capital at the weighted bucket return', () => {
    const netYield = (annualPct, tax) => (Math.pow(1 + annualPct / 100, 1 / 12) - 1) * (1 - tax);

    it('weights each bucket by its share at retirement, own rate and own tax', () => {
        const inputs = { ...bucketBase, lifeEvents: [], bucketSafeAmount: 500000 };
        const r = calculateRetirementProjection(inputs);
        const safeShare = 500000 / r.balanceAtRetirement;
        const expected = 14000 / (safeShare * netYield(3, 0.15) + (1 - safeShare) * netYield(6, 0.25));
        expect(r.requiredCapitalForPerpetuity).toBeCloseTo(expected, 4);
        // "Needed today" is derived from the same weighted figure (retiring today, so equal)
        expect(r.pvOfCapitalPreservation).toBeCloseTo(r.requiredCapitalForPerpetuity, 4);
    });

    it('uses the average of per-year surplus rates over the retirement months', () => {
        const year = new Date().getFullYear();
        const surplusVariableRates = {};
        for (let y = year; y <= year + 15; y++) surplusVariableRates[y] = (y - year) % 2 === 0 ? 10 : 2;
        const inputs = { ...bucketBase, lifeEvents: [], bucketSafeAmount: 0, variableRatesEnabled: true, surplusVariableRates };
        const r = calculateRetirementProjection(inputs);
        // All money in surplus: capital = need / net yield of the geometric-average surplus rate
        const now = new Date();
        let factor = 1;
        for (let m = 1; m <= 144; m++) {
            const y = new Date(now.getFullYear(), now.getMonth() + m, 1).getFullYear();
            factor *= Math.pow(1 + surplusVariableRates[y] / 100, 1 / 12);
        }
        const avgAnnual = (Math.pow(factor, 12 / 144) - 1) * 100;
        expect(r.requiredCapitalForPerpetuity).toBeCloseTo(14000 / netYield(avgAnnual, 0.25), 2);
    });

    it('without buckets uses the portfolio rate', () => {
        expect(calculateRetirementProjection(base).requiredCapitalForPerpetuity).toBeCloseTo(14000 / netYield(6, 0.25), 2);
    });
});
