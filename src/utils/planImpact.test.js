import { it, expect } from 'vitest';
import { DEFAULT_INPUTS } from '../constants';
import { explainGap, previewChange } from './planImpact';
import { compareProjections } from './compareProjections';
import { calculateSimulation, SIMULATION_TYPES } from './simulation-calculator';
import { differingIncomeYears } from './compareIncomeYears';

const from = Object.freeze({ ...DEFAULT_INPUTS, currentAge: 50, retirementStartAge: 60,
    retirementEndAge: 80, currentSavings: 2000000, monthlyNetIncomeDesired: 15000,
    pensionIncomeSources: [{ id: 'fund', type: 'pension', amount: 8000, startAge: 67, enabled: true }] });

it('attributes the extra withdrawal year to age in both directions without altering the gap', () => {
    const now = new Date();
    const year = new Date(now.getFullYear(), now.getMonth() + 1, 1).getFullYear();
    const early = { ...from, currentAge: 53.7, retirementStartAge: 53.7, retirementEndAge: 62,
        yearlyIncomeOverrides: { [year]: 22000, [year + 1]: 17000 } };
    const late = { ...early, retirementStartAge: 54.7, yearlyIncomeOverrides: { [year + 1]: 17000 } };
    const [a, b] = compareProjections([early, late]);
    const expected = Math.round(b.balanceAtEnd) - Math.round(a.balanceAtEnd);
    expect(expected).toBeGreaterThan(0);
    for (const [left, right, delta] of [[early, late, expected], [late, early, -expected]]) {
        expect(explainGap(left, right).steps).toEqual([expect.objectContaining({ key: 'ages', delta })]);
    }
    const changed = { ...early, yearlyIncomeOverrides: { ...early.yearlyIncomeOverrides, [year + 1]: 19000 } };
    const gap = explainGap(late, changed);
    expect(gap.steps[0].delta).toBe(-expected);
    expect(gap.steps[1].key).toBe('monthlyNetIncomeDesired');
});

it('includes a partial shared year even with a third plan that starts later', () => {
    const now = new Date(2026, 0, 1);
    const a = { ...from, retirementStartAge: 53.7, yearlyIncomeOverrides: { 2029: 13000, 2030: 11000 } };
    const b = { ...from, retirementStartAge: 54.7 };
    const c = { ...from, retirementStartAge: 55.7 };
    expect(differingIncomeYears([a, b, c], now)).toEqual([{ 2030: 11000 }, { 2030: 15000 }, {}]);
});

it('reconciles each direction with actual profile projections including pensions and goal seek', () => {
    const to = { ...from, retirementStartAge: 62, annualReturnRate: 4, pensionIncomeSources: [{ ...from.pensionIncomeSources[0], startAge: 65 }],
        monthlyNetIncomeDesired: 17000, targetEndBalance: 1500000 };
    const [a, b] = compareProjections([from, to]);
    const forward = explainGap(from, to);
    const reverse = explainGap(to, from);
    expect(forward.start).toBe(Math.round(a.balanceAtEnd));
    expect(forward.end).toBe(Math.round(b.balanceAtEnd));
    expect(forward.total).toBe(-reverse.total);
    for (const gap of [forward, reverse]) {
        expect(gap.steps.reduce((sum, step) => sum + step.delta, 0)).toBe(gap.total);
        expect(gap.steps.map(s => s.key)).toEqual(['ages', 'monthlyNetIncomeDesired', 'withdrawalStrategy', 'pension', 'annualReturnRate']);
    }
    expect(explainGap(from, from).steps).toEqual([]);
    expect(explainGap(from, { ...from, pensionIncomeSources: [{ ...from.pensionIncomeSources[0], startAge: 65 }] }).total).toBeGreaterThan(0);
});

it('moves linked ages together, rejects invalid plans and preserves monthly target isolation', () => {
    const to = { ...from, currentAge: 81, retirementStartAge: 82, retirementEndAge: 90 };
    expect(explainGap(from, to).steps).toHaveLength(1);
    expect(() => explainGap(from, { ...from, retirementStartAge: 49 })).toThrow();
    const target = { ...from, monthlyNetIncomeDesired: 16000 };
    expect(explainGap(from, target).total).toBeLessThan(0);
});

it('matches mathematical balances and seeded Monte Carlo simulations without mutating inputs', () => {
    const a = { ...from, retirementStartAge: 50, retirementEndAge: 55, currentSavings: 950000 };
    const b = { ...a, monthlyNetIncomeDesired: 18000 };
    const snapshot = structuredClone([a, b]);
    const progress = [];
    const result = previewChange(a, b, p => progress.push(p));
    const projections = compareProjections([a, b]);
    [a, b].forEach((plan, i) => {
        const simulation = calculateSimulation(plan, SIMULATION_TYPES.MONTE_CARLO);
        expect(result[i].success).toBe(simulation.simulationFundingRatePct);
        expect(result[i].coverage).toBe(simulation.simulationIncomeTargetCoverageRatePct);
        expect(result[i].end).toBe(Math.round(projections[i].balanceAtEnd));
    });
    expect(progress.at(-1)).toBeGreaterThan(90);
    expect([a, b]).toEqual(snapshot);
}, 15000);
