import { describe, it, expect } from 'vitest';
import { generateRandomRates, generateBalancedVariableRates, rebalanceRatesToTarget } from '../variableRatesUtils';
import { planAverageRates, planMonthsByYear } from '../planRates';

const years = Array.from({ length: 13 }, (_, i) => 2027 + i);
const weights = years.map((_, i) => (i === 0 ? 5 : i === 12 ? 4 : 12));
const average = (rates, ys = years, ws = weights) =>
    ys.reduce((s, y, i) => s + rates[y] * ws[i], 0) / ws.reduce((s, w) => s + w, 0);

describe('random yearly returns', () => {
    it.each([-4, 0, 3, 5.5, 6, 8, 9.5])('stay between -10%% and +10%% and average the target (%s%%)', (target) => {
        for (let run = 0; run < 200; run++) {
            for (const generate of [generateRandomRates, generateBalancedVariableRates]) {
                const rates = generate(years, target, weights);
                const values = years.map(y => rates[y]);
                expect(Math.min(...values)).toBeGreaterThanOrEqual(-10);
                expect(Math.max(...values)).toBeLessThanOrEqual(10);
                expect(average(rates)).toBeCloseTo(target, 1);
            }
        }
    });

    it('really vary, without gathering at the limit', () => {
        let atLimit = 0;
        let lossYears = 0;
        for (let run = 0; run < 300; run++) {
            const values = Object.values(generateRandomRates(years, 6, weights));
            expect(new Set(values).size).toBeGreaterThan(4);
            atLimit += values.filter(v => v === 10).length;
            lossYears += values.filter(v => v < 0).length;
        }
        expect(atLimit / (300 * 13)).toBeLessThan(0.05);
        expect(lossYears).toBeGreaterThan(0);
    });

    it('a target past the limit still gets its average', () => {
        expect(average(generateRandomRates(years, 12, weights))).toBeCloseTo(12, 1);
    });

    it('reordering rates the user typed does not cut them to the random range', () => {
        const typed = Object.fromEntries(years.map((y, i) => [y, i % 2 ? 14 : -2]));
        const result = rebalanceRatesToTarget(years, typed, average(typed), weights);
        expect(Math.max(...Object.values(result))).toBeCloseTo(14, 1);
    });
});

describe('planAverageRates', () => {
    const now = new Date(2026, 11, 25);
    const plan = {
        currentAge: 52, retirementStartAge: 54, retirementEndAge: 60, annualReturnRate: 6, bucketSafeRate: 3, bucketSurplusRate: 6,
        variableRatesEnabled: true, variableRates: { 2027: 10, 2028: 2, 2033: 0, 2034: 4 }, enableBuckets: false,
    };

    it('averages only the years of the plan itself, so a longer plan with the same rates has another average', () => {
        expect(planMonthsByYear(plan, now).whole.get(2026)).toBeUndefined();
        expect(planAverageRates(plan, now).whole).toEqual({ rate: (10 + 2 + 6 * 4 + 0 + 4) / 8, variable: true });
        expect(planAverageRates({ ...plan, retirementEndAge: 58 }, now).whole.rate).toBeCloseTo((10 + 2 + 6 * 4) / 6, 9);
    });

    it('with buckets every part has its own average', () => {
        const rates = planAverageRates({ ...plan, enableBuckets: true, surplusVariableRates: { 2029: 9 } }, now);
        expect(rates.accumulation).toEqual({ rate: 6, variable: true });
        expect(rates.safe).toEqual({ rate: 3, variable: false });
        expect(rates.surplus.rate).toBeCloseTo(6.5, 9);
    });

    it('is the plain rate when yearly rates are off, and includes a crash scenario', () => {
        expect(planAverageRates({ ...plan, variableRatesEnabled: false }, now).whole).toEqual({ rate: 6, variable: false });
        const crash = planAverageRates({
            ...plan, variableRatesEnabled: false, scenarioEnabled: true,
            scenario: { type: 'crash', startYear: 2029, crashDepth: -30, recoveryYears: 2, recoveryShape: 'linear' },
        }, now).whole;
        expect(crash.variable).toBe(true);
        expect(crash.rate).toBeLessThan(6);
    });
});
