import { expect, it } from 'vitest';
import { DEFAULT_INPUTS, WITHDRAWAL_STRATEGIES } from '../constants';
import { compareWithdrawalStrategies } from './strategyComparison';
import { strategyChart } from './strategyChart';
import { runMonteCarloPaths } from './monteCarlo';

const plan = { ...DEFAULT_INPUTS, currentAge: 60, retirementStartAge: 60, retirementEndAge: 64,
    annualReturnRate: 4, monthlyNetIncomeDesired: 12000, currentSavings: 250000, monthlyContribution: 0 };

it('separates fully funded withdrawals from meeting the income target', () => {
    const progress = [];
    const result = compareWithdrawalStrategies(plan, n => progress.push(n), 20);
    expect(result.rows).toHaveLength(8);
    expect(result.rows.every(row => !row.failed && Number.isFinite(row.averageNet))).toBe(true);
    expect(result.rows.find(r => r.key === 'percentage')).toMatchObject({ funding: 100, coverage: 0 });
    expect(result.rows.find(r => r.key === 'fixed').funding).toBeLessThan(100);
    expect(progress.at(-1)).toBe(100);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
});

it('matches seeded bucket projections including annual spending changes, without changing the plan', () => {
    const inputs = { ...plan, currentAge: 58, enableBuckets: true, bucketSafeRate: 2, bucketSurplusRate: 6,
        yearlyIncomeOverrides: { [new Date().getFullYear() + 3]: 18000 } };
    const before = structuredClone(inputs);
    const { rows } = compareWithdrawalStrategies(inputs, undefined, 10);
    for (const key of [WITHDRAWAL_STRATEGIES.FIXED, WITHDRAWAL_STRATEGIES.GUARDRAILS]) {
        const { results, replay } = runMonteCarloPaths({ ...inputs, withdrawalStrategy: key }, { iterations: 10 });
        const paths = results.map(replay);
        const balances = paths.map(p => p.balanceAtEnd).sort((a, b) => a - b);
        expect(rows.find(r => r.key === key)).toMatchObject({
            median: balances[5], p10: balances[1],
            averageNet: paths.reduce((s, p) => s + p.averageNetWithdrawal, 0) / 10,
            shortfallMonths: paths.reduce((s, p) => s + p.retirementIncomeCoverage.shortfallMonths, 0) / 10
        });
    }
    expect(inputs).toEqual(before);
});

it('aligns later balances after an extra depletion month on one path', () => {
    const first = { month: 0, age: 60, balance: 100 };
    const chart = strategyChart([
        { history: [first, { month: 6, age: 60.5, balance: 0 }, { month: 12, age: 61, balance: 5 }] },
        { history: [first, { month: 12, age: 61, balance: 40 }] }
    ], 'en');
    expect(chart.labels).toEqual(['Age 60', 'Age 60.5', 'Age 61']);
    expect(chart.datasets.map(d => d.data)).toEqual([[100, 0, 5], [100, null, 40]]);
});
