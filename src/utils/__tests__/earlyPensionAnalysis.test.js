import { describe, it, expect } from 'vitest';
import {
    actuarialAnnuityCoefficient,
    buildEarlyPensionMatrix,
    getEligibleEarlyPensionSources,
    runEarlyPensionAnalysis,
} from '../earlyPensionAnalysis';
import {
    adjustPensionSourceStartAge,
    calculateEarlyPensionNIDeduction,
    calculateIncomeAtAge,
    calculateRetirementIncomeSummary,
    MIN_LEGAL_ANNUITY_AGE,
} from '../pensionCalculator';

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
                yearlyIncomeOverrides: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [yearAt60 + i, 10_000])),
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

    it('adjustPensionSourceStartAge enforces legal min 60, scales coefficient actuarially, and round-trips cleanly', () => {
        const src = SAMPLE_INPUTS.pensionIncomeSources[0]; // balance 2M, coeff 200, startAge 67
        const at60 = adjustPensionSourceStartAge(src, 55, { currentAge: 53, defaultReturnRate: 5, officialAge: 67 });
        expect(at60.startAge).toBe(MIN_LEGAL_ANNUITY_AGE);
        expect(at60.pensionCoefficient).toBeGreaterThan(200);
        expect(at60.amount).toBeGreaterThan(0);

        // Round-trip 67 -> 60 -> 67 restores exact base coefficient (200) without rounding drift
        const backTo67 = adjustPensionSourceStartAge(at60, 67, { currentAge: 53, defaultReturnRate: 5, officialAge: 67 });
        expect(backTo67.startAge).toBe(67);
        expect(backTo67.pensionCoefficient).toBe(200);
        expect(backTo67.amount).toBeGreaterThan(at60.amount);
    });

    it('calculateRetirementIncomeSummary exposes earlyMilestones for annuity sources starting before retirementEndAge', () => {
        const earlyPension = adjustPensionSourceStartAge(
            SAMPLE_INPUTS.pensionIncomeSources[0],
            60,
            { currentAge: 53, defaultReturnRate: 5, officialAge: 67 }
        );
        const summary = calculateRetirementIncomeSummary({
            incomeSources: [earlyPension, SAMPLE_INPUTS.pensionIncomeSources[2]],
            retirementStartAge: 54,
            retirementEndAge: 65,
            capital: 5_000_000,
            monthlyExpenses: 15_000,
            capitalReturnRate: 4,
            parameters: { familyStatus: 'single', retirementAge: 67, officialRetirementAge: 67 },
        });
        expect(summary.earlyMilestones.length).toBe(1);
        expect(summary.earlyMilestones[0].age).toBe(60);
        expect(summary.earlyMilestones[0].income.totalNet).toBeGreaterThan(0);
        expect(summary.earlyMilestones[0].income.totalNet).toBeLessThan(summary.earlyMilestones[0].income.totalGross);
        expect(summary.earlyMilestones[0].activeSources[0].coefficient).toBe(earlyPension.pensionCoefficient);
    });

    it('supports partial early claiming (50% at 60 + 50% deferred at 67) across earlyMilestones and age-67 milestone', () => {
        const split50 = adjustPensionSourceStartAge(
            SAMPLE_INPUTS.pensionIncomeSources[0],
            60,
            { currentAge: 53, defaultReturnRate: 5, officialAge: 67, earlyClaimFraction: 0.5 }
        );
        expect(split50.startAge).toBe(60);
        expect(split50.earlyClaimFraction).toBe(0.5);
        expect(split50.deferredClaim).not.toBeNull();
        expect(split50.deferredClaim.startAge).toBe(67);
        expect(split50.deferredClaim.coefficient).toBe(200);
        expect(split50.deferredClaim.amount).toBeGreaterThan(split50.amount);

        const summary = calculateRetirementIncomeSummary({
            incomeSources: [split50, SAMPLE_INPUTS.pensionIncomeSources[2]],
            retirementStartAge: 54,
            retirementEndAge: 65,
            capital: 5_000_000,
            monthlyExpenses: 15_000,
            capitalReturnRate: 4,
            parameters: { familyStatus: 'single', retirementAge: 67, officialRetirementAge: 67 },
        });

        // Age 60 appears in earlyMilestones with only the 50% early slice
        const m60 = summary.earlyMilestones.find((m) => m.age === 60);
        expect(m60).toBeDefined();
        expect(m60.income.totalGross).toBe(split50.amount);
        expect(m60.activeSources[0].earlyFractionPct).toBe(50);

        // Age 67 appears in milestones with BOTH the 50% early slice + 50% deferred slice + NI
        const m67 = summary.milestones.find((m) => m.age === 67);
        expect(m67).toBeDefined();
        expect(m67.income.totalGross).toBeGreaterThan(split50.amount + split50.deferredClaim.amount);

        // Moving the remaining 50% to age 63 (still before retirementEndAge = 65) shows BOTH 60 and 63 in earlyMilestones
        const split60and63 = adjustPensionSourceStartAge(
            split50,
            60,
            { currentAge: 53, defaultReturnRate: 5, officialAge: 67, earlyClaimFraction: 0.5, deferredStartAge: 63 }
        );
        expect(split60and63.deferredClaim.startAge).toBe(63);
        expect(split60and63.deferredClaim.coefficient).toBeGreaterThan(200);
        expect(split60and63.deferredClaim.coefficient).toBeLessThan(split60and63.pensionCoefficient);

        const summary63 = calculateRetirementIncomeSummary({
            incomeSources: [split60and63, SAMPLE_INPUTS.pensionIncomeSources[2]],
            retirementStartAge: 54,
            retirementEndAge: 65,
            capital: 5_000_000,
            monthlyExpenses: 15_000,
            capitalReturnRate: 4,
            parameters: { familyStatus: 'single', retirementAge: 67, officialRetirementAge: 67 },
        });
        expect(summary63.earlyMilestones.map((m) => m.age)).toEqual([60, 63]);
        expect(summary63.earlyMilestones[1].income.totalGross).toBe(split60and63.amount + split60and63.deferredClaim.amount);
    });

    it('ignores stale yearlyIncomeOverrides past retirementEndAge and keeps the target of the last plan year, fixed in shekels', () => {
        const nowYear = new Date().getFullYear();
        const age60Year = Math.round(nowYear + (60 - SAMPLE_INPUTS.currentAge));
        const age65Year = Math.round(nowYear + (65 - SAMPLE_INPUTS.currentAge));
        const res = runEarlyPensionAnalysis({
            ...SAMPLE_INPUTS,
            retirementEndAge: 60,
            inflationRate: 2,
            yearlyIncomeOverrides: {
                [age60Year - 1]: 11_500,
                [age60Year]: 12_000,
                // Stale leftover keys from when retirementEndAge used to be 65:
                [age60Year + 1]: 25_000,
                [age65Year]: 30_000,
            },
        });
        const row60 = res.rows.find((r) => r.claimAge === 60);
        expect(row60).toBeTruthy();
        const p60 = row60.yearlyPath.find((p) => p.age === 60);
        const p65 = row60.yearlyPath.find((p) => p.age === 65);
        expect(p60.livingExpenseMonthly).toBe(12_000);
        // Not the stale 30,000 override, and not linked to the CPI
        expect(p65.livingExpenseMonthly).toBe(12_000);
    });

    it('optimizes per-source split and start age for targetAt67 while guaranteeing net pension at 67 >= target', () => {
        const baseline = runEarlyPensionAnalysis(SAMPLE_INPUTS, { claimMode: 'full' });
        const maxAt67 = baseline.baselineRow.netPensionAtOfficial;
        const fullEarly60At67 = baseline.rows.find((r) => r.claimAge === 60).netPensionAtOfficial;
        // Pick an intermediate target right between full-early-60 and baseline-67
        const target67 = Math.round((fullEarly60At67 + maxAt67) / 2);

        const opt = runEarlyPensionAnalysis(SAMPLE_INPUTS, {
            claimMode: 'targetAt67',
            targetPensionAt67: target67,
        });

        expect(opt.targetAt67Feasible).toBe(true);
        expect(opt.minNetAtOfficial).toBeGreaterThan(0);
        expect(opt.maxNetAtOfficial).toBeGreaterThan(opt.minNetAtOfficial);
        const row60 = opt.rows.find((r) => r.claimAge === 60);
        // Age 60 must achieve >= target67 at age 67 using a partial split (preferring lower-penalty source first)
        expect(row60.netPensionAtOfficial).toBeGreaterThanOrEqual(target67);
        const mgr60 = row60.perSource.find((p) => p.id === 'mi_1');
        const pen60 = row60.perSource.find((p) => p.id === 'pf_1');
        // Managers insurance (lower return rate 4.5% -> lower opportunity-cost penalty) should be claimed at >= pension fraction
        expect(mgr60.earlyFractionPct).toBeGreaterThanOrEqual(pen60.earlyFractionPct);
        expect(opt.bestByNetWorth.netPensionAtOfficial).toBeGreaterThanOrEqual(target67);

        // Infeasible target above maxAt67 should flag targetAt67Feasible = false
        const infeasible = runEarlyPensionAnalysis(SAMPLE_INPUTS, {
            claimMode: 'targetAt67',
            targetPensionAt67: maxAt67 + 20_000,
        });
        expect(infeasible.targetAt67Feasible).toBe(false);

        // Regression: even when sources in inputs are ALREADY pre-configured to start at age 60,
        // setting rawFrac = 0 in targetAt67 must reset them to baseStartAge (67) so high targets near maxAt67 are feasible!
        const preShiftedSources = SAMPLE_INPUTS.pensionIncomeSources.map((s) => (
            s.type === 'nationalInsurance'
                ? s
                : adjustPensionSourceStartAge(s, 60, { currentAge: 53, defaultReturnRate: 5, officialAge: 67, earlyClaimFraction: 1 })
        ));
        const nearMaxTarget = maxAt67 - 500;
        const optFromPreShifted = runEarlyPensionAnalysis(
            { ...SAMPLE_INPUTS, pensionIncomeSources: preShiftedSources },
            { claimMode: 'targetAt67', targetPensionAt67: nearMaxTarget }
        );
        expect(optFromPreShifted.targetAt67Feasible).toBe(true);
        const r60 = optFromPreShifted.rows.find((r) => r.claimAge === 60);
        expect(r60.netPensionAtOfficial).toBeGreaterThanOrEqual(nearMaxTarget);
        expect(r60.perSource.some((p) => p.earlyFractionPct > 0 && p.earlyFractionPct < 100)).toBe(true);
    });

    it('builds a 2D early-pension matrix with progressive tiers and ages 60..66 for heatmap & frontier', () => {
        const matrix = buildEarlyPensionMatrix(SAMPLE_INPUTS, { targetWealthAge: 90 });
        expect(matrix.hasEligibleSources).toBe(true);
        expect(matrix.ages).toEqual([60, 61, 62, 63, 64, 65, 66]);
        expect(matrix.tiers.length).toBe(6);
        expect(matrix.baseline).toBeTruthy();
        expect(matrix.bestCell).toBeTruthy();
        // Every tier has a cell for every age 60..66, and higher claim tiers yield lower pension at 67
        const firstTier60 = matrix.tiers[0].cells[0];
        const lastTier60 = matrix.tiers[matrix.tiers.length - 1].cells[0];
        expect(firstTier60.netPensionAtOfficial).toBeGreaterThan(lastTier60.netPensionAtOfficial);
    });

    it('deducts Bituach Leumi + Health Insurance (2026 brackets) on early pension before 67 and stops at 67', () => {
        // 4.25% up to 7,703 + 11.96% from 7,703 to 51,910
        const d18k = calculateEarlyPensionNIDeduction(18_182, 60, 67);
        expect(d18k.totalMonthly).toBe(Math.round(7703 * 0.0425 + (18182 - 7703) * 0.1196));
        expect(calculateEarlyPensionNIDeduction(18_182, 67, 67).totalMonthly).toBe(0);

        // Verify calculateIncomeAtAge subtracts it at age 60 and zeroes it at age 67
        const sources = [{ id: 'p', type: 'pension', amount: 18_182, startAge: 60, isTaxable: true, enabled: true }];
        const at60 = calculateIncomeAtAge(sources, 60, { officialRetirementAge: 67 });
        const at67 = calculateIncomeAtAge(sources, 67, { officialRetirementAge: 67 });
        expect(at60.earlyPensionNIDeduction).toBe(d18k.totalMonthly);
        expect(at60.totalNet).toBe(Math.round(18_182 - at60.tax - at60.earlyPensionNIDeduction));
        expect(at67.earlyPensionNIDeduction).toBe(0);
    });
});
