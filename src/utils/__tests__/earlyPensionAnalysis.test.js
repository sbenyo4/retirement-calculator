import { describe, it, expect } from 'vitest';
import {
    actuarialAnnuityCoefficient,
    getEligibleEarlyPensionSources,
    runEarlyPensionAnalysis,
} from '../earlyPensionAnalysis';

const SAMPLE_INPUTS = {
    currentAge: 53,
    retirementStartAge: 54,
    retirementEndAge: 65,
    currentSavings: 4_500_000,
    monthlyContribution: 15_000,
    monthlyNetIncomeDesired: 15_000,
    annualReturnRate: 6,
    inflationRate: 1.5,
    taxRate: 25,
    enableBuckets: true,
    bucketSafeRate: 3,
    bucketSurplusRate: 6,
    safeBucketPct: 25,
    withdrawalStrategy: 'fixed',
    inflationModel: 'nominal',
    pensionOfficialRetirementAge: 67,
    pensionInterestRate: 5,
    familyStatus: 'single',
    pensionIncomeSources: [
        {
            id: 'pf_1',
            name: 'קרן פנסיה',
            type: 'pension',
            startAge: 67,
            enabled: true,
            currentAsset: { kind: 'pension', balance: 2_000_000, coefficient: 200, returnRate: 5 },
        },
        {
            id: 'mi_1',
            name: 'ביטוח מנהלים',
            type: 'managersInsurance',
            startAge: 67,
            enabled: true,
            currentAsset: { kind: 'pension', balance: 1_000_000, coefficient: 195, returnRate: 4.5 },
        },
        {
            id: 'ni_1',
            name: 'ביטוח לאומי',
            type: 'nationalInsurance',
            startAge: 67,
            enabled: true,
        },
    ],
};

describe('earlyPensionAnalysis', () => {
    it('produces strictly decreasing realistic Israeli actuarial coefficients from age 60 to 70', () => {
        const c60 = actuarialAnnuityCoefficient(60);
        const c67 = actuarialAnnuityCoefficient(67);
        const c70 = actuarialAnnuityCoefficient(70);
        expect(c60).toBeGreaterThan(c67);
        expect(c67).toBeGreaterThan(c70);
        expect(c67).toBeGreaterThanOrEqual(190);
        expect(c67).toBeLessThanOrEqual(215);
    });

    it('identifies eligible annuity sources excluding National Insurance', () => {
        const eligible = getEligibleEarlyPensionSources(SAMPLE_INPUTS);
        expect(eligible.map((s) => s.id)).toEqual(['pf_1', 'mi_1']);
        expect(eligible[0].hasManualCoefficient).toBe(true);
    });

    it('simulates claiming ages 60..70 with realistic tax, coefficient, and portfolio interactions', () => {
        const res = runEarlyPensionAnalysis(SAMPLE_INPUTS, { targetWealthAge: 90 });
        expect(res).not.toBeNull();
        expect(res.hasEligibleSources).toBe(true);
        expect(res.rows.length).toBe(11); // ages 60..70

        const row60 = res.rows.find((r) => r.claimAge === 60);
        const row67 = res.rows.find((r) => r.claimAge === 67);
        const row70 = res.rows.find((r) => r.claimAge === 70);

        // Earlier claiming has higher coefficient and lower permanent steady-state pension
        expect(row60.appliedCoefficient).toBeGreaterThan(row67.appliedCoefficient);
        expect(row67.appliedCoefficient).toBeGreaterThan(row70.appliedCoefficient);
        expect(row60.netPensionAtSteady).toBeLessThan(row67.netPensionAtSteady);
        expect(row67.netPensionAtSteady).toBeLessThan(row70.netPensionAtSteady);

        // Claiming early reduces portfolio withdrawals up to 67 -> higher portfolio balance at 67
        expect(row60.portfolioAtOfficial).toBeGreaterThan(row67.portfolioAtOfficial);
        expect(row60.portfolioDrawsToOfficial).toBeLessThan(row67.portfolioDrawsToOfficial);

        // Pre-67 pension gets NO 161d exemption -> netPensionAtOfficial (with 161d + NI) > netPensionAtClaim (at 60)
        expect(row60.netPensionAtOfficial).toBeGreaterThan(row60.netPensionAtClaim);

        // Baseline row is 67 with zero deltas
        expect(res.baselineRow.claimAge).toBe(67);
        expect(row67.portfolioDeltaAtOfficial).toBe(0);
        expect(row67.netWorthDeltaAtTarget).toBe(0);
    });

    it('supports selecting only a single source (e.g. managers insurance only)', () => {
        const both = runEarlyPensionAnalysis(SAMPLE_INPUTS, { selectedSourceIds: ['pf_1', 'mi_1'] });
        const miOnly = runEarlyPensionAnalysis(SAMPLE_INPUTS, { selectedSourceIds: ['mi_1'] });
        const both60 = both.rows.find((r) => r.claimAge === 60);
        const miOnly60 = miOnly.rows.find((r) => r.claimAge === 60);
        // Claiming only managers insurance at 60 yields lower early pension at 60 than claiming both
        expect(miOnly60.netPensionAtClaim).toBeLessThan(both60.netPensionAtClaim);
        // And higher permanent pension at 67 (since pension fund stayed untouched until 67)
        expect(miOnly60.netPensionAtSteady).toBeGreaterThan(both60.netPensionAtSteady);
    });

    it('supports partial early claiming (match spending / 50%) leaving remainder compounding to 67', () => {
        const full = runEarlyPensionAnalysis(SAMPLE_INPUTS, { claimMode: 'full', purchasingPower: true });
        const half = runEarlyPensionAnalysis(SAMPLE_INPUTS, { claimMode: 'custom', claimFraction: 0.5, purchasingPower: true });
        const full60 = full.rows.find((r) => r.claimAge === 60);
        const half60 = half.rows.find((r) => r.claimAge === 60);

        expect(half60.appliedFractionPct).toBe(50);
        // 50% early claim pays less tax and keeps a higher permanent pension at 67 than 100% early claim
        expect(half60.netPensionAtClaim).toBeLessThan(full60.netPensionAtClaim);
        expect(half60.taxPctAtClaim).toBeLessThanOrEqual(full60.taxPctAtClaim);
        expect(half60.netPensionAtSteady).toBeGreaterThan(full60.netPensionAtSteady);

        // 'target' mode caps early net pension around desired monthly net income (15,000)
        const target = runEarlyPensionAnalysis(
            { ...SAMPLE_INPUTS, monthlyNetIncomeDesired: 10_000 },
            { claimMode: 'target', purchasingPower: true }
        );
        const target60 = target.rows.find((r) => r.claimAge === 60);
        expect(target60.appliedFractionPct).toBeLessThan(100);
        expect(target60.netPensionAtClaim).toBeLessThanOrEqual(10_500);
    });

    it('supports independent per-source early fractions (e.g. 50% pension fund, 0% managers insurance)', () => {
        const res = runEarlyPensionAnalysis(SAMPLE_INPUTS, {
            sourceFractions: { pf_1: 0.5, mi_1: 0 },
            claimMode: 'custom',
            purchasingPower: true,
        });
        const row60 = res.rows.find((r) => r.claimAge === 60);
        const pf = row60.perSource.find((s) => s.id === 'pf_1');
        const mi = row60.perSource.find((s) => s.id === 'mi_1');

        expect(pf.isShifted).toBe(true);
        expect(pf.isPartial).toBe(true);
        expect(pf.earlyFractionPct).toBe(50);
        expect(pf.earlyGrossMonthly).toBeGreaterThan(0);

        expect(mi.isShifted).toBe(false);
        expect(mi.earlyFractionPct).toBe(0);
        expect(mi.earlyGrossMonthly).toBe(0);
    });

    it('respects yearlyIncomeOverrides in auto-target mode and picks optimal source-by-source fractions', () => {
        const yearAt60 = Math.round(new Date().getFullYear() + (60 - SAMPLE_INPUTS.currentAge));
        const res = runEarlyPensionAnalysis(
            {
                ...SAMPLE_INPUTS,
                monthlyNetIncomeDesired: 15_000,
                yearlyIncomeOverrides: { [yearAt60]: 10_000 },
            },
            { claimMode: 'target', purchasingPower: false }
        );
        const row60 = res.rows.find((r) => r.claimAge === 60);
        // Should match the 10,000 override at age 60 (NOT the 15,000 base desired income)
        expect(row60.netPensionAtClaim).toBeLessThanOrEqual(10_500);
        expect(row60.netPensionAtClaim).toBeGreaterThanOrEqual(9_500);
        // Optimal solver prioritizes the cheaper source (mi_1: lower returnRate) before touching pf_1
        const mi = row60.perSource.find((s) => s.id === 'mi_1');
        const pf = row60.perSource.find((s) => s.id === 'pf_1');
        expect(mi.earlyFractionPct).toBeGreaterThan(pf.earlyFractionPct);
    });
});
