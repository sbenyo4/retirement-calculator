// @vitest-environment node
import { expect, it } from 'vitest';
import { DEFAULT_INPUTS } from '../constants';
import { prepareMonteCarloInputs, runMonteCarloPaths } from '../utils/monteCarlo';

it('keeps a 500-path, 50-year simulation compact and within the runtime budget', () => {
    const plan = prepareMonteCarloInputs({
        ...DEFAULT_INPUTS, currentAge: 40, retirementStartAge: 60, retirementEndAge: 90,
        currentSavings: 1200000, monthlyContribution: 3000, monthlyNetIncomeDesired: 12000,
    });
    const start = performance.now();
    const { results, replay, balanceFan } = runMonteCarloPaths(plan, { iterations: 500, collectFan: true });
    const elapsedMs = performance.now() - start;
    expect(results).toHaveLength(500);
    // Serialized size is reproducible across GC cycles. A full history per path
    // would exceed this by orders of magnitude. Allow for slower CI machines.
    expect(JSON.stringify({ results, balanceFan }).length).toBeLessThan(250000);
    expect(elapsedMs).toBeLessThan(10000);
    expect(replay(results[250]).history.length).toBeGreaterThan(1);
}, 15000);
