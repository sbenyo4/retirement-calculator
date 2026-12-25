import { describe, expect, it } from 'vitest';
import { DEFAULT_INPUTS } from '../constants';
import { calculateRetirementProjection } from './calculator';
import { getPostPlanGrowth, pensionRateStartAge } from './postPlanGrowth';
import { simulatePostPlanSavings } from './postPlanSavings';
import { calculateRetirementIncomeSummary } from './pensionCalculator';
import { buildRetirementJourney } from './retirementJourney';
import { calculateTotalBalances } from './totalBalances';
import { runEarlyPensionAnalysis } from './earlyPensionAnalysis';
import { stripGlobalPensionFields } from './pensionFields';

const plan = {
    ...DEFAULT_INPUTS,
    currentAge: 48, manualAge: true, retirementStartAge: 53, retirementEndAge: 65,
    currentSavings: 2_500_000, monthlyContribution: 8_000, monthlyNetIncomeDesired: 18_000,
    annualReturnRate: 6, inflationRate: 2.5, taxRate: 25,
    pensionInterestRate: 4, pensionOfficialRetirementAge: 67, pensionIncomeSources: [],
};
const fixed = (id, amount, startAge) => ({ id, type: 'pension', amount, startAge, enabled: true, isTaxable: false });

describe('growth of the savings after the plan ends', () => {
    it('the pension rate starts at the end age by default, and never before it', () => {
        expect(pensionRateStartAge(plan)).toBe(65);
        expect(pensionRateStartAge({ ...plan, pensionRateStartAge: null })).toBe(65);
        expect(pensionRateStartAge({ ...plan, pensionRateStartAge: 60 })).toBe(65);
        expect(pensionRateStartAge({ ...plan, pensionRateStartAge: 70 })).toBe(70);
        expect(pensionRateStartAge({ ...plan, retirementEndAge: 75, pensionRateStartAge: 70 })).toBe(75);
    });

    it('plan return until the start age, pension rate from then on, also in the middle of a year', () => {
        const growth = getPostPlanGrowth({ ...plan, pensionRateStartAge: 70 });
        expect(growth.factor(65, 72)).toBeCloseTo(1.06 ** 5 * 1.04 ** 2, 10);
        expect(growth.nominalRateAt(69)).toBe(6);
        expect(growth.nominalRateAt(70)).toBe(4);
        expect(getPostPlanGrowth({ ...plan, retirementEndAge: 65.5 }).factor(65, 66)).toBeCloseTo(1.06 ** 0.5 * 1.04 ** 0.5, 10);
        expect(getPostPlanGrowth(plan, null, { real: true }).factor(65, 66)).toBeCloseTo(1.04 / 1.025, 10);
        expect(getPostPlanGrowth({ ...plan, pensionInterestRate: 0 }).factor(65, 66)).toBe(1);
    });

    it('buckets: each grows at its own rate until the start age, then all the savings are one sum at the pension rate', () => {
        const inputs = { ...plan, enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 7, pensionRateStartAge: 70 };
        const end = { history: [{ safeBucket: 1_000, surplusBucket: 3_000 }] };
        const growth = getPostPlanGrowth(inputs, end);
        const at70 = 1_000 * 1.03 ** 5 + 3_000 * 1.07 ** 5;
        expect(4_000 * growth.factor(65, 70)).toBeCloseTo(at70, 6);
        expect(4_000 * growth.factor(65, 67) * growth.factor(67, 72)).toBeCloseTo(at70 * 1.04 ** 2, 6);
        expect(growth.safeShareAt(70)).toBeCloseTo((1_000 * 1.03 ** 5) / at70, 10);
        expect(growth.safeShareAt(71)).toBeNull();
        expect(growth.nominalRateAt(65)).toBe(6);
        const byDefault = getPostPlanGrowth({ ...inputs, pensionRateStartAge: null }, end);
        expect(byDefault.factor(65, 67)).toBeCloseTo(1.04 ** 2, 10);
        expect(byDefault.safeShareAt(65)).toBeCloseTo(0.25, 10);
        expect(byDefault.safeShareAt(66)).toBeNull();
    });

    it('buckets: the journey shows them only until the pension rate starts', () => {
        const inputs = { ...plan, enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 7, bucketSafeAmount: 1_500_000 };
        const rowsFor = (startAge) => {
            const all = { ...inputs, pensionRateStartAge: startAge };
            return buildRetirementJourney({ inputs: all, results: calculateRetirementProjection(all) }).rows.filter((r) => r.ageInt >= 60);
        };
        expect(rowsFor(null).filter((r) => r.hasBuckets).map((r) => r.ageInt)).toEqual([60, 61, 62, 63, 64]);
        const later = rowsFor(68);
        expect(later.filter((r) => r.hasBuckets).map((r) => r.ageInt)).toEqual([60, 61, 62, 63, 64, 65, 66, 67]);
        later.filter((r) => r.hasBuckets).forEach((r) => expect(r.safeBucket + r.surplusBucket).toBeCloseTo(r.endBalance, 4));
    });

    it.each([[null], [66], [70], [null, true], [70, true]])('start age %s, buckets %s: every calculation has the same balance at 67, and the plan itself does not change', (startAge, enableBuckets = false) => {
        const base = { ...plan, enableBuckets, bucketSafeRate: 3, bucketSurplusRate: 7, bucketSafeAmount: 1_500_000 };
        // A pension that pays exactly for the target from the end age: the savings only grow
        const covered = { inflationRate: 0, pensionIncomeSources: [fixed('a', 18_000, 65)] };
        const inputs = { ...base, ...covered, pensionRateStartAge: startAge };
        const results = calculateRetirementProjection(inputs);
        expect(results.balanceAtEnd).toBe(calculateRetirementProjection({ ...base, ...covered }).balanceAtEnd);
        const growth = getPostPlanGrowth(inputs, results);
        const expected = results.balanceAtEnd * growth.factor(65, 67);
        const row = buildRetirementJourney({ inputs, results }).rows.find((r) => r.ageInt === 67);
        expect(row.startBalance).toBeCloseTo(expected, 0);
        expect(calculateTotalBalances({ inputs, accountResults: results }).liquid.official).toBeCloseTo(expected, -1);
        const at67 = calculateRetirementIncomeSummary({
            incomeSources: [fixed('a', 18_000, 65), fixed('b', 1, 67)], retirementStartAge: 53, retirementEndAge: 65,
            capital: results.balanceAtEnd, monthlyExpenses: 18_000, postPlan: simulatePostPlanSavings({ inputs, results }), currentAge: 48,
        }).milestones.find((m) => m.age === 67);
        expect(at67.accumulatedCapital).toBeCloseTo(expected, -1);
    });

    it('a later start age raises the later wealth in the early pension comparison', () => {
        const source = {
            ...fixed('p', 0, 67), isTaxable: true,
            currentAsset: { kind: 'pension', balance: 1_000_000, coefficient: 200, returnRate: 4, ageAtDate: 48, baseStartAge: 67 },
        };
        const run = (pensionRateStart) => runEarlyPensionAnalysis({ ...plan, pensionIncomeSources: [source], pensionRateStartAge: pensionRateStart });
        const [usual, later] = [run(null), run(75)];
        expect(later.baselineRow.netWorthAtTarget).toBeGreaterThan(usual.baselineRow.netWorthAtTarget);
        expect([usual.postOfficialRatePct, later.postOfficialRatePct]).toEqual([4, 6]);
    });

    it('is saved with the shared pension settings, not in the profile', () => {
        expect(stripGlobalPensionFields({ ...plan, pensionRateStartAge: 70 })).not.toHaveProperty('pensionRateStartAge');
    });
});
