import { describe, it, expect } from 'vitest';
import {
    createSeededRandom,
    runMonteCarloPaths,
    prepareMonteCarloInputs,
    summarizeMonteCarloResults,
    estimateVolatility,
    sampleAnnualReturn,
    sampleStandardNormal,
    RETURN_FLOOR_PCT,
    RETURN_CAP_PCT,
} from '../monteCarlo';
import { calculateSimulation, SIMULATION_TYPES } from '../simulation-calculator';
import { computeMonteCarloSuccessSummary } from '../retirementSummary';

const plan = {
    currentAge: 45, retirementStartAge: 60, retirementEndAge: 88,
    currentSavings: 900000, monthlyContribution: 4000,
    monthlyNetIncomeDesired: 11000, annualReturnRate: 7, taxRate: 25, inflationRate: 2.5,
};

describe('shared Monte Carlo engine', () => {
    it('aligns annual balances despite extra depletion records and a partial final year', () => {
        const inputs = prepareMonteCarloInputs({
            ...plan, currentAge: 60.5, retirementStartAge: 60.5, retirementEndAge: 63,
            currentSavings: 255000
        });
        const { balanceFan, results, replay } = runMonteCarloPaths(inputs, { iterations: 20, collectFan: true });
        const paths = results.map(replay);
        expect(balanceFan.map(row => row.age)).toEqual([60.5, 61.5, 62.5, 63]);
        expect(balanceFan[0].depletedPct).toBe(0);
        expect(balanceFan.at(-1).depletedPct).toBeGreaterThan(0);
        for (const row of balanceFan) {
            const values = paths.map(path => row.age === 60.5 ? path.balanceAtRetirement :
                path.history.find(h => h.age === row.age).balance).sort((a, b) => a - b);
            for (const p of [10, 25, 50, 75, 90]) expect(row['p' + p]).toBe(values[p / 5]);
            expect(row.depletedPct).toBe(paths.filter(path =>
                path.history.some(h => h.age <= row.age && h.balance === 0)).length * 5);
        }
    });

    it.each([true, false])('replays full paths from compact checkpoints with buckets %s', enableBuckets => {
        const inputs = prepareMonteCarloInputs({ ...plan, enableBuckets, bucketSafeRate: 2, bucketSurplusRate: 7 });
        const progress = [];
        const { baseResult, results, replay } = runMonteCarloPaths(inputs, {
            iterations: 20, seed: 21, onProgress: n => progress.push(n),
        });
        expect(progress).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90]);
        const full = results.map(replay);
        for (const [i, path] of results.entries()) {
            expect(path).not.toHaveProperty('history');
            expect(full[i].history.length).toBeGreaterThan(0);
            expect(path.balanceAtEnd).toBe(full[i].balanceAtEnd);
            expect(path.ranOutAtAge).toBe(full[i].ranOutAtAge);
        }
        expect(summarizeMonteCarloResults(results, baseResult)).toEqual(summarizeMonteCarloResults(full, baseResult));
    });

    it('estimateVolatility is continuous and increasing, with calibration points', () => {
        expect(estimateVolatility(2)).toBeCloseTo(3);
        expect(estimateVolatility(4)).toBeCloseTo(8);
        expect(estimateVolatility(6)).toBeCloseTo(12);
        expect(estimateVolatility(8)).toBeCloseTo(16);
        expect(estimateVolatility(15)).toBe(20);
        let prev = estimateVolatility(0);
        for (let r = 0.1; r <= 12; r += 0.1) {
            const v = estimateVolatility(r);
            expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
            expect(v - prev).toBeLessThan(0.3); // no jumps
            prev = v;
        }
    });

    it('log-normal sampling: median equals the assumed mean, values within bounds', () => {
        expect(sampleAnnualReturn(7, 14, 0)).toBeCloseTo(7, 10);
        const rand = createSeededRandom(1);
        for (let i = 0; i < 5000; i++) {
            const r = sampleAnnualReturn(8, 20, sampleStandardNormal(rand));
            expect(r).toBeGreaterThanOrEqual(RETURN_FLOOR_PCT);
            expect(r).toBeLessThanOrEqual(RETURN_CAP_PCT);
        }
    });

    it('dashboard simulation and summary screen report the same success rate', () => {
        const sim = calculateSimulation(plan, SIMULATION_TYPES.MONTE_CARLO);
        const summary = computeMonteCarloSuccessSummary(plan);
        expect(summary.successRatePct).toBe(sim.simulationFundingRatePct);
        expect(summary.incomeTargetCoverageRatePct).toBe(sim.simulationIncomeTargetCoverageRatePct);
    });

    it('same success rate with buckets and a goal-seek target end balance', () => {
        const inputs = {
            ...plan,
            enableBuckets: true, bucketSafeAmount: 600000, bucketSafeRate: 3, bucketSurplusRate: 8,
            targetEndBalance: 200000,
        };
        const sim = calculateSimulation(inputs, SIMULATION_TYPES.MONTE_CARLO);
        const summary = computeMonteCarloSuccessSummary(inputs);
        expect(summary.successRatePct).toBe(sim.simulationFundingRatePct);
    });
});
