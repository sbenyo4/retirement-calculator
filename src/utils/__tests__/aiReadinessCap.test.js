import { describe, it, expect } from 'vitest';
import { computeMaxAllowedReadinessScore } from '../ai-insights';
import { readinessScoreCap, STRONG_SCORE } from '../readinessScore';

describe('AI score ceiling', () => {
    const funded = { balanceAtEnd: 1000000, ranOutAtAge: null };
    it('uses the same caps as the computed score', () => {
        const cases = [
            [{ fundingGap: 1, monteCarlo: { successRatePct: 99 } }, funded, 100],
            [{ fundingGap: 1, monteCarlo: { successRatePct: 84 } }, funded, STRONG_SCORE - 1],
            [{ fundingGap: -1, monteCarlo: { successRatePct: 99 } }, funded, 55],
            [{ fundingGap: -1 }, { balanceAtEnd: 0, ranOutAtAge: 60 }, 45],
            // Weak criteria lower the points, not the ceiling (as in the computed score)
            [{ fundingGap: 1, monteCarlo: { successRatePct: 90 }, endBalanceMonthsOfSpending: 3, fireMetrics: { swrGrossPct: 9, swrStatus: 'aggressive', returnMarginOfSafety: 0.2 } }, funded, 100],
        ];
        for (const [ctx, res, expected] of cases) {
            expect(computeMaxAllowedReadinessScore(ctx, res)).toBe(expected);
            expect(computeMaxAllowedReadinessScore(ctx, res)).toBe(readinessScoreCap(ctx, res));
        }
    });
});
