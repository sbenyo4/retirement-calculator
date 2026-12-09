import { describe, it, expect } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import { computeReadinessScore, findRecommendedRetirementAge, STRONG_SCORE } from '../readinessScore';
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
        // Every age checked before the recommended one scored below the threshold
        res.checked.filter(r => r.age < res.age).forEach(r => expect(r.score).toBeLessThan(STRONG_SCORE));
    }, 60000);
});
