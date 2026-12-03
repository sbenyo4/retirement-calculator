import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import { calculateSimulation, SIMULATION_TYPES } from '../simulation-calculator';
import { EVENT_TYPES, WITHDRAWAL_STRATEGIES } from '../../constants';
import {
    computeDualCurve,
    recommendSafeBucket,
    evaluateResilienceMatrix,
    getRetirementStartYear,
    buildCrashScenario,
    computeCrashTimingSweep,
    runSafeBucketMonteCarlo,
} from '../safeBucketRecommendation';
import { HISTORICAL_CRASH_PRESETS } from '../scenarioUtils';

const baseInputs = {
    currentAge: 55,
    retirementStartAge: 65,
    retirementEndAge: 85,
    currentSavings: 4500000,
    monthlyContribution: 15000,
    annualReturnRate: 6,
    taxRate: 25,
    monthlyNetIncomeDesired: 18000,
    inflationRate: 0,
    enableBuckets: true,
    bucketSafeRate: 4,
    bucketSurplusRate: 6,
    withdrawalStrategy: 'fixed',
};

describe('safeBucketRecommendation', () => {
    it('recommends larger safe bucket for conservative than aggressive on identical curves', () => {
        const points = [
            { years: 0, amount: 0, isMax: false, normalEnd: 4000000, normalRanOut: null, stressEnd: 2800000, stressRanOut: null },
            { years: 2, amount: 400000, isMax: false, normalEnd: 3850000, normalRanOut: null, stressEnd: 3250000, stressRanOut: null },
            { years: 4, amount: 800000, isMax: false, normalEnd: 3650000, normalRanOut: null, stressEnd: 3450000, stressRanOut: null },
            { years: 6, amount: 1200000, isMax: false, normalEnd: 3400000, normalRanOut: null, stressEnd: 3500000, stressRanOut: null },
            { years: 10, amount: 2000000, isMax: true, normalEnd: 2900000, normalRanOut: null, stressEnd: 3480000, stressRanOut: null },
        ];

        const cons = recommendSafeBucket({ points, riskProfile: 'conservative', retirementEndAge: 85 });
        const bal  = recommendSafeBucket({ points, riskProfile: 'balanced',     retirementEndAge: 85 });
        const agg  = recommendSafeBucket({ points, riskProfile: 'aggressive',   retirementEndAge: 85 });

        expect(cons.recommendedPoint.years).toBeGreaterThanOrEqual(bal.recommendedPoint.years);
        expect(bal.recommendedPoint.years).toBeGreaterThanOrEqual(agg.recommendedPoint.years);
        expect(cons.recommendedPoint.years).toBe(4); // or 6 depending on weights: 0.25*3650+0.75*3450=3500 vs 0.25*3400+0.75*3500=3475
        expect(agg.recommendedPoint.years).toBeLessThanOrEqual(2);
    });

    it('favors safe bucket when normal-market gap is small and favors surplus when gap is huge', () => {
        // Small gap (cheap insurance): giving up 30K saves 300K in crash
        const cheapInsurance = [
            { years: 0, amount: 0, isMax: false, normalEnd: 3600000, normalRanOut: null, stressEnd: 2900000, stressRanOut: null },
            { years: 3, amount: 600000, isMax: false, normalEnd: 3570000, normalRanOut: null, stressEnd: 3200000, stressRanOut: null },
            { years: 5, amount: 1000000, isMax: false, normalEnd: 3550000, normalRanOut: null, stressEnd: 3230000, stressRanOut: null },
        ];
        const recCheap = recommendSafeBucket({ points: cheapInsurance, riskProfile: 'balanced', retirementEndAge: 85 });
        expect(recCheap.recommendedPoint.years).toBeGreaterThanOrEqual(3);
        expect(recCheap.protectionRatio).toBeGreaterThan(5);

        // Huge opportunity cost: giving up 900K only saves 100K in crash
        const expensiveInsurance = [
            { years: 0, amount: 0, isMax: false, normalEnd: 6000000, normalRanOut: null, stressEnd: 4000000, stressRanOut: null },
            { years: 3, amount: 600000, isMax: false, normalEnd: 5100000, normalRanOut: null, stressEnd: 4100000, stressRanOut: null },
            { years: 5, amount: 1000000, isMax: false, normalEnd: 4500000, normalRanOut: null, stressEnd: 4120000, stressRanOut: null },
        ];
        const recExpensive = recommendSafeBucket({ points: expensiveInsurance, riskProfile: 'aggressive', retirementEndAge: 85 });
        expect(recExpensive.recommendedPoint.years).toBe(0);
        expect(recExpensive.reasonCode).toBe('high_opportunity_cost');
    });

    it('strongly prefers avoiding depletion in stress crash', () => {
        const points = [
            { years: 0, amount: 0, isMax: false, normalEnd: 1200000, normalRanOut: null, stressEnd: 0, stressRanOut: 78 },
            { years: 4, amount: 800000, isMax: false, normalEnd: 950000, normalRanOut: null, stressEnd: 250000, stressRanOut: null },
        ];
        const rec = recommendSafeBucket({ points, riskProfile: 'balanced', retirementEndAge: 85 });
        expect(rec.recommendedPoint.years).toBe(4);
        expect(rec.savedFromDepletion).toBe(true);
        expect(rec.reasonCode).toBe('prevents_depletion');
    });

    it('computes dual curve and resilience matrix on a real retirement profile', () => {
        const retYear = getRetirementStartYear(baseInputs);
        const gfc = HISTORICAL_CRASH_PRESETS.find((p) => p.id === 'gfc');
        const autoCapped = 3200000;
        const points = computeDualCurve({
            inputs: baseInputs,
            totalRetYears: 20,
            autoCapped,
            amountForYears: (yrs) => Math.round((yrs / 20) * autoCapped),
            drawMode: 'weak',
            weakOrder: 'chronological',
            stressPreset: gfc,
            retirementStartYear: retYear,
        });

        expect(points.length).toBeGreaterThan(5);
        expect(points[0].years).toBe(0);
        // Real 2008–2014 S&P 500 boom (+32%, +14% in 2013–2014) actually surpasses a flat 6%/yr baseline
        expect(points[0].stressEnd).toBeGreaterThan(points[0].normalEnd);
        // In Japan 1990 (multi-year severe crash), stress stays below normal and a 4-year safe bucket beats 0 safe bucket
        const japan = HISTORICAL_CRASH_PRESETS.find((p) => p.id === 'japan');
        const japanPoints = computeDualCurve({
            inputs: baseInputs,
            totalRetYears: 20,
            autoCapped,
            amountForYears: (yrs) => Math.round((yrs / 20) * autoCapped),
            drawMode: 'weak',
            weakOrder: 'chronological',
            stressPreset: japan,
            retirementStartYear: retYear,
        });
        expect(japanPoints[0].normalEnd).toBeGreaterThan(japanPoints[0].stressEnd);
        const japanMid = japanPoints.find((p) => p.years === 4);
        expect(japanMid.stressEnd).toBeGreaterThan(japanPoints[0].stressEnd);

        const matrix = evaluateResilienceMatrix({
            inputs: baseInputs,
            bucketSafeAmount: 800000,
            drawMode: 'weak',
            weakOrder: 'chronological',
            retirementStartYear: retYear,
        });
        expect(matrix).toHaveLength(4);
        expect(matrix.map((m) => m.id)).toEqual(['bear2022', 'gfc', 'dotcom', 'japan']);
        const japanRow = matrix.find((m) => m.id === 'japan');
        expect(japanRow.survived).toBe(true);
        expect(japanRow.savedVsZero).toBeGreaterThan(0);
    });

    it('drawdown mode draws from Safe Bucket during partial recovery years below peak', () => {
        // Start GFC on the first full calendar year of retirement so all 12 months experience -37%
        const retYear = getRetirementStartYear(baseInputs) + 1;
        const gfc = HISTORICAL_CRASH_PRESETS.find((p) => p.id === 'gfc'); // [-37, 26, 15, 2, 16]
        const scenario = buildCrashScenario(gfc, retYear);

        const negProj = calculateRetirementProjection({
            ...baseInputs,
            scenarioEnabled: true,
            scenario,
            bucketSafeAmount: 1200000,
            bucketSafeDrawMode: 'negative',
            bucketSafeWeakOrder: 'chronological',
        });
        const ddProj = calculateRetirementProjection({
            ...baseInputs,
            scenarioEnabled: true,
            scenario,
            bucketSafeAmount: 1200000,
            bucketSafeDrawMode: 'drawdown',
            bucketSafeWeakOrder: 'chronological',
        });

        const negRecoveryYear = negProj.history.find((h) => h.phase === 'decumulation' && h.calendarYear === retYear + 1);
        const ddRecoveryYear = ddProj.history.find((h) => h.phase === 'decumulation' && h.calendarYear === retYear + 1);

        // In retYear + 1 (+26% after -37%): still ~20% below peak!
        // 'negative' draws from Surplus; 'drawdown' keeps drawing from Safe Bucket.
        expect(ddRecoveryYear.safeWithdrawal).toBeGreaterThan(negRecoveryYear.safeWithdrawal);
    });

    it('annual refill replenishes Safe Bucket in good years, skips crash years, and applies tax when taxable', () => {
        const retYear = getRetirementStartYear(baseInputs) + 1;
        const gfc = HISTORICAL_CRASH_PRESETS.find((p) => p.id === 'gfc'); // [-37, 26, 15, 2, 16, 32, 14]
        const scenario = buildCrashScenario(gfc, retYear);

        const noRefill = calculateRetirementProjection({
            ...baseInputs,
            scenarioEnabled: true,
            scenario,
            bucketSafeAmount: 600000,
            bucketSafeDrawMode: 'first',
            bucketSafeRefill: false,
        });
        const taxableRefill = calculateRetirementProjection({
            ...baseInputs,
            scenarioEnabled: true,
            scenario,
            bucketSafeAmount: 600000,
            bucketSafeDrawMode: 'first',
            bucketSafeRefill: true,
            bucketSafeRefillTaxable: true,
        });
        const taxFreeRefill = calculateRetirementProjection({
            ...baseInputs,
            scenarioEnabled: true,
            scenario,
            bucketSafeAmount: 600000,
            bucketSafeDrawMode: 'first',
            bucketSafeRefill: true,
            bucketSafeRefillTaxable: false,
        });

        const taxDecum = taxableRefill.history.filter((h) => h.phase === 'decumulation');
        const freeDecum = taxFreeRefill.history.filter((h) => h.phase === 'decumulation');
        const noDecum = noRefill.history.filter((h) => h.phase === 'decumulation');

        // During the crash year (-37%), NO refill occurs
        const crashRow = taxDecum.find((h) => h.calendarYear === retYear);
        expect(crashRow.safeRefill).toBe(0);

        // Across retirement, refill actually occurs in good years (once back at peak)
        const totalRefilledTaxable = taxDecum.reduce((s, h) => s + (h.safeRefill || 0), 0);
        const totalRefillTax = taxDecum.reduce((s, h) => s + (h.safeRefillTax || 0), 0);
        const totalRefilledFree = freeDecum.reduce((s, h) => s + (h.safeRefill || 0), 0);
        const totalRefillTaxFree = freeDecum.reduce((s, h) => s + (h.safeRefillTax || 0), 0);

        expect(totalRefilledTaxable).toBeGreaterThan(0);
        expect(totalRefillTax).toBeGreaterThan(0);
        expect(totalRefilledFree).toBeGreaterThan(0);
        expect(totalRefillTaxFree).toBe(0);

        // No-refill mode never refills
        expect(noDecum.reduce((s, h) => s + (h.safeRefill || 0), 0)).toBe(0);

        // Tax-free refill leaves slightly higher end balance than taxable refill (no capital gains drag)
        expect(taxFreeRefill.balanceAtEnd).toBeGreaterThan(taxableRefill.balanceAtEnd);
        expect(taxableRefill.totalRefillTaxPaid).toBeGreaterThan(0);
        expect(taxFreeRefill.totalRefillTaxPaid).toBe(0);
    });

    it('tracks maxMarketDrawdownPct and forcedLossSales accurately in a crash', () => {
        const retYear = getRetirementStartYear(baseInputs) + 1;
        const gfc = HISTORICAL_CRASH_PRESETS.find((p) => p.id === 'gfc');
        const scenario = buildCrashScenario(gfc, retYear);

        const zeroSafe = calculateRetirementProjection({
            ...baseInputs,
            scenarioEnabled: true,
            scenario,
            bucketSafeAmount: 0,
            bucketSafeDrawMode: 'drawdown',
        });
        const bigSafe = calculateRetirementProjection({
            ...baseInputs,
            scenarioEnabled: true,
            scenario,
            bucketSafeAmount: 1500000,
            bucketSafeDrawMode: 'drawdown',
        });

        // Safe bucket lowers blended portfolio max drawdown and eliminates forced sales at a loss
        expect(zeroSafe.maxMarketDrawdownPct).toBeGreaterThan(30);
        expect(bigSafe.maxMarketDrawdownPct).toBeLessThan(zeroSafe.maxMarketDrawdownPct);
        expect(zeroSafe.forcedLossSales).toBeGreaterThan(100000);
        expect(bigSafe.forcedLossSales).toBe(0);
        expect(zeroSafe.totalTaxPaid).toBeGreaterThan(0);
    });

    it('computes crash timing sweep across retirement years and finds worst year', () => {
        const retYear = getRetirementStartYear(baseInputs);
        const dotcom = HISTORICAL_CRASH_PRESETS.find((p) => p.id === 'dotcom');
        const sweep = computeCrashTimingSweep({
            inputs: baseInputs,
            stressPreset: dotcom,
            retirementStartYear: retYear,
            totalRetYears: 20,
            bucketSafeAmount: 1000000,
            drawMode: 'drawdown',
            weakOrder: 'chronological',
        });

        expect(sweep).not.toBeNull();
        expect(sweep.points.length).toBe(20);
        expect(sweep.worstPoint).toBeDefined();
        expect(sweep.maxBenefitPoint).toBeDefined();
        expect(sweep.worstPoint.curEnd).toBeLessThanOrEqual(sweep.points[0].curEnd);
        expect(sweep.maxBenefitPoint.savedVsZero).toBeGreaterThan(0);
    });

    it('runs reproducible Monte Carlo comparison across options', () => {
        const retYear = getRetirementStartYear(baseInputs);
        const options = [
            { id: 'zero', label: '0', amount: 0, isAuto: false },
            { id: 'mid',  label: '3y', amount: 700000, isAuto: false },
            { id: 'max',  label: 'Max', amount: 3000000, isAuto: true },
        ];
        const mc = runSafeBucketMonteCarlo({
            inputs: baseInputs,
            options,
            retirementStartYear: retYear,
            totalRetYears: 20,
            drawMode: 'drawdown',
            weakOrder: 'chronological',
            numRuns: 40,
            seed: 42,
        });

        expect(mc).toHaveLength(3);
        const zeroRow = mc.find((r) => r.id === 'zero');
        const maxRow = mc.find((r) => r.id === 'max');
        expect(zeroRow.p90).toBeGreaterThanOrEqual(zeroRow.p50);
        expect(zeroRow.p50).toBeGreaterThanOrEqual(zeroRow.p10);
        // Full safe bucket eliminates forced loss sales on average
        expect(maxRow.avgForcedLossSales).toBeLessThan(zeroRow.avgForcedLossSales);
    });

    it('regression: depleted portfolio does not flood history and clamps averageNetWithdrawal', () => {
        const res = calculateRetirementProjection({
            ...baseInputs,
            currentSavings: 300000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 25000,
            retirementStartAge: 65,
            retirementEndAge: 85,
            currentAge: 65,
            enableBuckets: true,
            bucketSafeAmount: 100000,
        });

        expect(res.ranOutAtAge).not.toBeNull();
        const decumHistory = res.history.filter((h) => h.phase === 'decumulation');
        // 20 retirement years -> at most ~21 entries (yearly + one depletion marker), never 240 monthly entries
        expect(decumHistory.length).toBeLessThanOrEqual(22);
        expect(res.averageNetWithdrawal).toBeLessThanOrEqual(res.averageGrossWithdrawal + 1);
    });

    it('regression: INTEREST_ONLY does not create free money during negative-return years', () => {
        const res = calculateRetirementProjection({
            ...baseInputs,
            currentAge: 65,
            retirementStartAge: 65,
            retirementEndAge: 70,
            currentSavings: 1000000,
            monthlyContribution: 0,
            annualReturnRate: -10,
            bucketSafeRate: -10,
            bucketSurplusRate: -10,
            enableBuckets: true,
            withdrawalStrategy: WITHDRAWAL_STRATEGIES.INTEREST_ONLY,
        });
        expect(res.balanceAtEnd).toBeLessThan(1000000);
        expect(res.averageNetWithdrawal).toBe(0);
    });

    it('regression: post-retirement ONE_TIME_EXPENSE is included in safeBucketAutoRequired', () => {
        const retYear = getRetirementStartYear(baseInputs) + 2;
        const withoutEvent = calculateRetirementProjection({ ...baseInputs, lifeEvents: [] });
        const withEvent = calculateRetirementProjection({
            ...baseInputs,
            lifeEvents: [{
                id: 'e1',
                enabled: true,
                type: EVENT_TYPES.ONE_TIME_EXPENSE,
                amount: 300000,
                startDate: { year: retYear, month: 6 },
            }],
        });
        expect(withEvent.safeBucketAutoRequired).toBeGreaterThan(withoutEvent.safeBucketAutoRequired + 200000);
    });

    it('regression: CONSERVATIVE and OPTIMISTIC simulations shift variableRates when enabled', () => {
        const retYear = getRetirementStartYear(baseInputs);
        const vr = {};
        for (let y = new Date().getFullYear(); y <= retYear + 25; y++) vr[y] = 6;
        const inp = {
            ...baseInputs,
            enableBuckets: false,
            variableRatesEnabled: true,
            variableRates: vr,
        };
        const cons = calculateSimulation(inp, SIMULATION_TYPES.CONSERVATIVE);
        const opt = calculateSimulation(inp, SIMULATION_TYPES.OPTIMISTIC);
        expect(opt.balanceAtEnd).toBeGreaterThan(cons.balanceAtEnd);
    });

    it('regression (C5): getRetirementStartYear in December returns first decumulation calendar year (no crash skip)', () => {
        const dec2026 = new Date(2026, 11, 3); // Dec 3, 2026
        const retYear = getRetirementStartYear({ currentAge: 50, retirementStartAge: 60 }, dec2026);
        // 120 months of accumulation end Dec 2036; decumulation month 1 is Jan 2037
        expect(retYear).toBe(2037);
    });
});
