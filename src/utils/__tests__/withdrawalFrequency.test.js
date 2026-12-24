import { describe, it, expect } from 'vitest';
import { runWithdrawalFrequencyAnalysis } from '../withdrawalFrequency';

const SAMPLE_INPUTS = {
    currentAge: 53,
    retirementStartAge: 54,
    retirementEndAge: 60,
    currentSavings: 4_630_000,
    monthlyNetIncomeDesired: 14_000,
    annualReturnRate: 6,
    inflationRate: 2,
    inflationModel: 'nominal',
    taxRate: 25,
    enableBuckets: true,
    bucketSafeRate: 3,
    bucketSurplusRate: 6,
    bucketSafeAmount: 490_000,
};

const SAMPLE_RESULTS = {
    balanceAtRetirement: 5_130_000,
    totalPrincipal: 3_500_000,
};

describe('runWithdrawalFrequencyAnalysis', () => {
    it('shows monthly beats annual when fees are 0 and waiting cash earns 0%', () => {
        const res = runWithdrawalFrequencyAnalysis(SAMPLE_INPUTS, SAMPLE_RESULTS, {
            waitingCashRatePct: 0,
            feePerTrade: 0,
            feePct: 0,
            numPaths: 120,
        });
        expect(res.rows.length).toBe(6);
        const monthly = res.rows.find((r) => r.id === 'monthly');
        const quarterly = res.rows.find((r) => r.id === 'quarterly');
        const annual = res.rows.find((r) => r.id === 'annual');
        expect(monthly.detEndBalance).toBeGreaterThan(quarterly.detEndBalance);
        expect(quarterly.detEndBalance).toBeGreaterThan(annual.detEndBalance);
        expect(res.bestDeterministic.id).toBe('monthly');
    });

    it('lets quarterly/bimonthly beat monthly when fixed per-trade fees are high', () => {
        const res = runWithdrawalFrequencyAnalysis(SAMPLE_INPUTS, SAMPLE_RESULTS, {
            waitingCashRatePct: 3, // money market fund reduces cash drag
            feePerTrade: 150,      // high fixed fee per trade
            feePct: 0,
            numPaths: 100,
        });
        const monthly = res.rows.find((r) => r.id === 'monthly');
        const quarterly = res.rows.find((r) => r.id === 'quarterly');
        expect(quarterly.totalFees).toBeLessThan(monthly.totalFees);
        expect(quarterly.detEndBalance).toBeGreaterThan(monthly.detEndBalance);
    });

    it('produces reproducible Monte Carlo P10/P50/P90 percentiles across identical calls', () => {
        const a = runWithdrawalFrequencyAnalysis(SAMPLE_INPUTS, SAMPLE_RESULTS, { numPaths: 100 });
        const b = runWithdrawalFrequencyAnalysis(SAMPLE_INPUTS, SAMPLE_RESULTS, { numPaths: 100 });
        expect(a.rows.map((r) => r.mcP10)).toEqual(b.rows.map((r) => r.mcP10));
        for (const r of a.rows) {
            expect(r.mcP10).toBeLessThanOrEqual(r.mcP50);
            expect(r.mcP50).toBeLessThanOrEqual(r.mcP90);
        }
    });
});
