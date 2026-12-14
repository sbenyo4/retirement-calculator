import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import { readinessBreakdownLines, scoreFromBreakdown, computeOneYearDelayCriteria, scoreAtRetirementAge, computeReadinessScore, describeReadinessRubric, findRecommendedRetirementAge, buildFutureYearPlanInputs, computeYearsAheadReadinessScores, READINESS_THRESHOLDS, STRONG_SCORE } from '../readinessScore';
import { DEFAULT_INPUTS } from '../../constants';

const strongCtx = {
    crashSummary: { survivedCount: 5, totalCount: 5 },
    monteCarlo: { successRatePct: 98 },
    fireMetrics: { swrGrossPct: 3.0, returnMarginOfSafety: 3 },
    endBalanceMonthsOfSpending: 60,
    fundingGap: 100000,
};
const funded = { balanceAtEnd: 1000000, ranOutAtAge: null };

describe('deterministic readiness score', () => {
    it('gives a full score when every criterion is strong, and lists its parts', () => {
        const { score, components } = computeReadinessScore(strongCtx, funded);
        expect(score).toBe(100);
        expect(components.map(c => c.key)).toEqual(['crashes', 'monteCarlo', 'withdrawalRate', 'buffer', 'returnMargin']);
    });

    it('never scores a plan lower when it is better on every criterion', () => {
        const weaker = { ...strongCtx, crashSummary: { survivedCount: 3, totalCount: 5 }, monteCarlo: { successRatePct: 70 }, fireMetrics: { swrGrossPct: 5, returnMarginOfSafety: 0.5 }, endBalanceMonthsOfSpending: 12 };
        const better = { ...weaker, monteCarlo: { successRatePct: 80 }, fireMetrics: { swrGrossPct: 4.5, returnMarginOfSafety: 0.8 } };
        const a = computeReadinessScore(weaker, funded).score;
        const b = computeReadinessScore(better, funded).score;
        expect(b).toBeGreaterThan(a);
        // Same input → same score
        expect(computeReadinessScore(weaker, funded).score).toBe(a);
    });

    it('caps a plan that runs out of money', () => {
        expect(computeReadinessScore(strongCtx, { balanceAtEnd: 0, ranOutAtAge: 70 }).score).toBe(45);
    });

    it('finds the earliest age that reaches a strong score, with the same monthly spending', async () => {
        const inputs = { ...DEFAULT_INPUTS, currentAge: 45, retirementStartAge: 50, retirementEndAge: 65, currentSavings: 1500000, monthlyContribution: 8000, monthlyNetIncomeDesired: 16000, annualReturnRate: 5, taxRate: 25, inflationRate: 2, targetEndBalance: '' };
        const res = await findRecommendedRetirementAge(inputs, calculateRetirementProjection(inputs));
        expect(res.currentScore).toBeLessThan(STRONG_SCORE);
        expect(res.strong).toBe(true);
        expect(res.age).toBeGreaterThan(50);
        expect(res.score).toBeGreaterThanOrEqual(STRONG_SCORE);
        // Every whole year from the current age, up to the first full score (100) and never past the year before the end age
        const ages = res.checked.map(r => r.age);
        expect(ages).toEqual(Array.from({ length: ages.length }, (_, i) => 45 + i));
        expect(ages.at(-1)).toBeLessThanOrEqual(64);
        res.checked.slice(0, -1).forEach(r => expect(r.score).toBeLessThan(100));
        if (ages.at(-1) < 64) expect(res.checked.at(-1).score).toBe(100);
        expect(res.checked.filter(r => r.current).map(r => r.age)).toEqual([50]);
        res.checked.forEach(r => expect(Number.isFinite(r.endBalance)).toBe(true));
        // From the recommended age on, every age is strong; the age just before it is not
        res.checked.filter(r => r.age >= res.age).forEach(r => expect(r.score).toBeGreaterThanOrEqual(STRONG_SCORE));
        const before = res.checked.find(r => r.age === res.age - 1);
        if (before) expect(before.score).toBeLessThan(STRONG_SCORE);
    }, 60000);

    it('uses the strict thresholds: 95% Monte Carlo or 36 months of buffer are no longer full marks', () => {
        const parts = (ctx) => Object.fromEntries(computeReadinessScore(ctx, funded).components.map(c => [c.key, c.points]));
        const old = parts({ ...strongCtx, monteCarlo: { successRatePct: 95 }, endBalanceMonthsOfSpending: 36, fireMetrics: { swrGrossPct: 3.5, returnMarginOfSafety: 2 } });
        expect(old.monteCarlo).toBeLessThan(25);
        expect(old.buffer).toBeLessThan(15);
        expect(old.withdrawalRate).toBeLessThan(15);
        expect(old.returnMargin).toBeLessThan(10);
    });

    it('keeps a plan out of the strong band when Monte Carlo success is below 85%', () => {
        const { score, cap } = computeReadinessScore({ ...strongCtx, monteCarlo: { successRatePct: 84 } }, funded);
        expect(cap).toBe(STRONG_SCORE - 1);
        expect(score).toBeLessThan(STRONG_SCORE);
    });

    it('scores the years within the 70% spending goal', () => {
        const bs = { hasData: true, yearsCount: 10, deficitYearsCount: 0, ratioOverYearsCount: 4, targetRatio: 0.7 };
        const c = computeReadinessScore({ ...strongCtx, budgetSummary: bs }, funded).components.find(x => x.key === 'budgetRatio');
        expect(c.points).toBe(3);
        expect(c.detailHe).toBe('6/10');
    });

    it('describes for the AI the same thresholds the computed score uses (rules, not results)', () => {
        const text = describeReadinessRubric(72).join(' ');
        expect(text).toContain(`full at ${READINESS_THRESHOLDS.mcFull}%`);
        expect(text).toContain(`full at ${READINESS_THRESHOLDS.bufferMonths} months`);
        expect(text).toContain(`full at ≤ ${READINESS_THRESHOLDS.swrFull}%`);
        expect(text).toContain('within 72% of the withdrawal');
        // No cap numbers: the AI anchored on them; the caps are applied in code after it answers
        expect(text).not.toMatch(/at most/);
    });

    it('shows how one year of delay moves each criterion, with the same monthly withdrawal', () => {
        const inputs = { ...DEFAULT_INPUTS, currentAge: 45, retirementStartAge: 50, retirementEndAge: 65, currentSavings: 1500000, monthlyContribution: 8000, monthlyNetIncomeDesired: 16000, annualReturnRate: 5, taxRate: 25, inflationRate: 2, targetEndBalance: '' };
        const dc = computeOneYearDelayCriteria(inputs, calculateRetirementProjection(inputs));
        expect(dc.delayedAge).toBe(51);
        expect(dc.delayed.bufferMonths).toBeGreaterThan(dc.now.bufferMonths);
        expect(dc.delayed.swrGrossPct).toBeLessThan(dc.now.swrGrossPct);
        expect(dc.delayed.monteCarloPct).toBeGreaterThanOrEqual(dc.now.monteCarloPct);
    }, 30000);
    it('scores any retirement age with the same monthly withdrawal (to check the AI age)', () => {
        const inputs = { ...DEFAULT_INPUTS, currentAge: 45, retirementStartAge: 50, retirementEndAge: 65, currentSavings: 1500000, monthlyContribution: 8000, monthlyNetIncomeDesired: 16000, annualReturnRate: 5, taxRate: 25, inflationRate: 2, targetEndBalance: '' };
        const results = calculateRetirementProjection(inputs);
        const early = scoreAtRetirementAge(inputs, results, 50);
        const late = scoreAtRetirementAge(inputs, results, 56.5);
        expect(late.age).toBe(56.5);
        expect(late.endBalance).toBeGreaterThan(early.endBalance);
        expect(scoreAtRetirementAge(inputs, results, 'x')).toBeNull();
    }, 30000);
    it('lines up the AI points with the computed ones, criterion by criterion', () => {
        const { components } = computeReadinessScore(strongCtx, funded);
        const lines = readinessBreakdownLines(components, [{ key: 'monteCarlo', points: 22, max: 25, note: 'MC 95%' }], { points: -3, reason: 'ריכוזיות' }, true);
        const mc = lines.find(l => l.startsWith('מונטה קרלו'));
        expect(mc).toContain('מחושב 25/25');
        expect(mc).toContain('AI 22/25 (MC 95%)');
        expect(lines.find(l => l.startsWith('עמידה במשברים'))).toContain('AI –');
        expect(lines.at(-1)).toContain('-3 — ריכוזיות');
    });
});

describe('scoreFromBreakdown', () => {
    it('follows the points: sum / max × 100 + adjustment, criteria without data left out, within the cap', () => {
        // The AI left out a 10-point criterion and wrote 95: its own points lead to 100
        const pts = [{ key: 'a', points: 25, max: 25 }, { key: 'b', points: 15, max: 15 }, { key: 'c', points: 55, max: 55 }];
        expect(scoreFromBreakdown(pts, 0)).toBe(100);
        expect(scoreFromBreakdown([...pts, { key: 'd', points: 0, max: 10 }], 0)).toBe(90);
        expect(scoreFromBreakdown(pts, -3)).toBe(97);
        expect(scoreFromBreakdown(pts, -20)).toBe(95); // adjustment limited to ±5
        expect(scoreFromBreakdown(pts, 0, 84)).toBe(84);
        expect(scoreFromBreakdown([{ key: 'a', points: 40, max: 25 }], 0)).toBe(100); // points above max count as max
        expect(scoreFromBreakdown([], 0)).toBeNull();
        expect(scoreFromBreakdown(undefined, 0)).toBeNull();
    });

    it('computeReadinessCriteria uses effective yearlyIncomeOverrides average for endBalanceMonthsOfSpending', async () => {
        const { computeReadinessCriteria } = await import('../readinessScore');
        const nowYear = new Date().getFullYear();
        const overrides = {};
        for (let y = nowYear; y <= nowYear + 15; y++) overrides[y] = 10000;
        const inputs = {
            ...DEFAULT_INPUTS,
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 65,
            currentSavings: 1_500_000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 25000, // base is 25k, but overrides are 10k/mo
            yearlyIncomeOverrides: overrides,
            annualReturnRate: 5,
            inflationRate: 0,
            taxRate: 0,
        };
        const res = calculateRetirementProjection(inputs);
        const criteria = computeReadinessCriteria(inputs, res, null);
        // Should divide balanceAtEnd by 10,000 (not 25,000)
        expect(criteria.endBalanceMonthsOfSpending).toBeCloseTo(res.balanceAtEnd / 10000, 0);
    });

    it('computeYearsAheadReadinessScores projects each year to end age with inflation and shifts year overrides', async () => {
        const nowYear = new Date().getFullYear();
        const inputs = {
            ...DEFAULT_INPUTS,
            currentAge: 60,
            retirementStartAge: 61,
            retirementEndAge: 65,
            currentSavings: 3_000_000,
            monthlyContribution: 10_000,
            monthlyNetIncomeDesired: 12_000,
            annualReturnRate: 6,
            inflationRate: 2,
            inflationModel: 'nominal',
            taxRate: 25,
            yearlyIncomeOverrides: { [nowYear + 2]: 13_000, [nowYear + 4]: 14_000 },
        };
        const baseProj = calculateRetirementProjection(inputs);
        const snap2 = buildFutureYearPlanInputs(inputs, baseProj, 2, nowYear);
        expect(snap2.currentAge).toBe(62);
        expect(snap2.retirementStartAge).toBe(62);
        expect(snap2.monthlyNetIncomeDesired).toBe(Math.round(12_000 * Math.pow(1.02, 2)));
        expect(snap2.yearlyIncomeOverrides[nowYear]).toBe(13_000);
        expect(snap2.yearlyIncomeOverrides[nowYear + 2]).toBe(14_000);

        const rows = await computeYearsAheadReadinessScores(inputs);
        expect(rows.length).toBe(6); // 0..5 years ahead (ages 60..65)
        expect(rows[0].isCurrent).toBe(true);
        expect(rows[0].year).toBe(nowYear);
        expect(rows[rows.length - 1].year).toBe(nowYear + 5);
        expect(rows[rows.length - 1].score).toBe(100);
        for (const r of rows) {
            expect(r.score).toBeGreaterThanOrEqual(0);
            expect(r.score).toBeLessThanOrEqual(100);
        }
    });
});
