import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator';

// ₪1M, 6% nominal, 2% CPI, 10 years — the worked example: the account shows 1.06^10 = ₪1,790,848,
// worth ₪1,469,120 in today's money; under real tax the basis is indexed to 1.02^10 = ₪1,218,994.
const base = {
    currentAge: 50, retirementStartAge: 60, retirementEndAge: 70,
    currentSavings: 1_000_000, monthlyContribution: 0,
    annualReturnRate: 6, inflationRate: 2, taxRate: 25,
    monthlyNetIncomeDesired: 5000, withdrawalStrategy: 'fixed',
};
const run = (extra = {}) => calculateRetirementProjection({ ...base, ...extra }, null, { skipNI: true });

describe('nominal inflation model (account shekels)', () => {
    it('is the default: the balance is what the account shows', () => {
        const r = run();
        expect(r.balanceAtRetirement).toBeCloseTo(1_000_000 * 1.06 ** 10, 0);
    });

    it('indexes the tax basis to the CPI (real capital-gains tax)', () => {
        const r = run();
        expect(r._accumResult.totalPrincipal).toBeCloseTo(1_000_000 * 1.02 ** 10, 0);
    });

    it('legacy real model shows the same money in today\'s purchasing power', () => {
        const nominal = run();
        const real = run({ inflationModel: 'real' });
        expect(real.balanceAtRetirement).toBeCloseTo(nominal.balanceAtRetirement / 1.02 ** 10, 0);
        // Same taxable share either way: real tax is the same tax
        const share = (r, basis) => 1 - basis / r.balanceAtRetirement;
        expect(share(nominal, nominal._accumResult.totalPrincipal))
            .toBeCloseTo(share(real, real._accumResult.totalPrincipal), 6);
    });

    it('with no inflation both models are identical', () => {
        const a = run({ inflationRate: 0 });
        const b = run({ inflationRate: 0, inflationModel: 'real' });
        expect(a.balanceAtEnd).toBeCloseTo(b.balanceAtEnd, 6);
        expect(a.balanceAtRetirement).toBeCloseTo(b.balanceAtRetirement, 6);
    });

    it('withdrawals stay fixed in shekels: every full year draws 12 × the monthly amount, net', () => {
        const r = run();
        const fullYears = r.history.filter(h => h.phase === 'decumulation' && h.month > 120 && (h.month - 120) % 12 === 0);
        expect(fullYears.length).toBeGreaterThan(3);
        for (const h of fullYears) expect(h.yearlyNetWithdrawal).toBeCloseTo(12 * 5000, 0);
    });

    it('fixed shekel withdrawals leave more in the account than CPI-indexed ones (legacy model)', () => {
        const nominal = run();
        const real = run({ inflationModel: 'real' });
        // Compare in the same unit: the legacy result is in today's money
        expect(nominal.balanceAtEnd).toBeGreaterThan(real.balanceAtEnd * 1.02 ** 20);
    });

    it('deposits stay fixed in shekels', () => {
        const r = run({ currentSavings: 0, monthlyContribution: 1000, annualReturnRate: 0 });
        expect(r.balanceAtRetirement).toBeCloseTo(120 * 1000, 0);
    });

    it('a nominally taxed Safe Bucket pays more tax than a CPI-indexed one', () => {
        const common = { enableBuckets: true, bucketSafeRate: 4, bucketSurplusRate: 6, bucketSafeAmount: 300_000, bucketSafeTaxRate: 15 };
        const realTax = run({ ...common, bucketSafeTaxMode: 'real' });
        const nominalTax = run({ ...common, bucketSafeTaxMode: 'nominal' });
        expect(nominalTax.totalTaxPaid).toBeGreaterThan(realTax.totalTaxPaid);
    });
});

describe('nominal model statistics tax only the real gain', () => {
    it('interest-only capital and the analytic sustainable withdrawal improve with an indexed basis', () => {
        const noCpi = run({ inflationRate: 0 });
        const cpi = run();
        // Same nominal return, less tax when part of the gain is just the CPI
        expect(cpi.requiredCapitalForPerpetuity).toBeLessThan(noCpi.requiredCapitalForPerpetuity);
        expect(cpi.maxSustainableNetWithdrawal).toBeGreaterThan(noCpi.maxSustainableNetWithdrawal);
        // 6% gross, 2% CPI: the net perpetuity yield is 6% − 25% × (6% − 2%) on a monthly basis
        const m = (a) => Math.pow(1 + a / 100, 1 / 12) - 1;
        const netYield = m(6) - 0.25 * (m(6) - m(2));
        expect(cpi.requiredCapitalForPerpetuity).toBeCloseTo(5000 / netYield, 0);
        // Without tax the CPI changes nothing
        expect(run({ taxRate: 0 }).maxSustainableNetWithdrawal).toBeCloseTo(run({ taxRate: 0, inflationRate: 0 }).maxSustainableNetWithdrawal, 6);
    });

    it('the safe bucket needs less capital under real tax with an indexed basis, and less so under nominal tax', () => {
        const buckets = { enableBuckets: true, bucketSafeRate: 4, bucketSurplusRate: 7 };
        const safe = (extra) => run({ ...buckets, ...extra }).safeBucketAutoRequired;
        expect(safe({})).toBeLessThan(safe({ inflationRate: 0 }));
        const realGain = safe({ inflationRate: 0 }) - safe({});
        const nominalGain = safe({ bucketSafeTaxMode: 'nominal', inflationRate: 0 }) - safe({ bucketSafeTaxMode: 'nominal' });
        expect(nominalGain).toBeLessThan(realGain);
    });
});
