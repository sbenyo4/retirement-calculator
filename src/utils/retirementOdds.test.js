import { describe, expect, it } from 'vitest';
import { DEFAULT_INPUTS, WITHDRAWAL_STRATEGIES } from '../constants';
import { retirementGrid, retirementOdds, earliestRetirement, maximumSpending, oddsAtTarget, moveOddsGrid, revealOddsCell } from './retirementOdds';
import { runMonteCarloPaths, summarizeMonteCarloResults } from './monteCarlo';

const plan = { ...DEFAULT_INPUTS, currentAge: 52.25, retirementStartAge: 53.7, retirementEndAge: 59.7,
    currentSavings: 600000, monthlyNetIncomeDesired: 10000, monthlyContribution: 1000 };

describe('retirement probability map', () => {
    it('uses calendar-year targets and enabled extra income in both the map and the age search', () => {
        const year = new Date().getFullYear() + 1;
        const fixed = { ...plan, currentAge: 55, retirementStartAge: 55, retirementEndAge: 58,
            currentSavings: 410000, annualReturnRate: 0, taxRate: 0, monthlyContribution: 0 };
        const variable = { ...fixed, yearlyIncomeOverrides: { [year]: 24000 } };
        const extra = { startYear: year, endYear: year, monthlyAmount: 14000 };
        const check = (inputs, age = 55) => retirementOdds(inputs, age, 10000, 20);
        expect(check(fixed).pct).toBe(100);
        expect(check(variable).pct).toBe(0);
        expect(check({ ...variable, additionalYearlyIncome: [extra] }).pct).toBe(100);
        expect(check({ ...variable, additionalYearlyIncome: [{ ...extra, enabled: false }] }).pct).toBe(0);
        const search = earliestRetirement([55, 56, 57], 10000, 90, age => check(variable, age));
        expect(search.next()).toEqual({ done: false, value: 55 });
        expect(search.next()).toEqual({ done: true, value: check(variable, 56) });
    });

    it('keeps the matching age, prior year and custom spending in the seven by seven map', () => {
        const inputs = { ...plan, currentAge: 50, retirementStartAge: 55, retirementEndAge: 67, monthlyNetIncomeDesired: 18000 };
        expect(retirementGrid(inputs).visible).toEqual([52, 53, 54, 55, 56, 57, 58]);
        const match = revealOddsCell(retirementGrid(inputs), { age: 59, amount: 18000 });
        expect(match.visible).toEqual([53, 54, 55, 56, 57, 58, 59]);
        expect(match.amounts).toEqual([12600, 14400, 16200, 18000, 19800, 21600, 23400]);
        for (const age of [50, 52, 58, 66]) {
            for (const amount of [12000, 17500, 24000]) {
                const grid = revealOddsCell(retirementGrid(inputs), { age, amount });
                expect(grid.visible).toHaveLength(7);
                expect(grid.visible).toContain(age);
                if (age > 50) expect(grid.visible).toContain(age - 1);
                expect(grid.amounts).toHaveLength(7);
                expect(grid.amounts).toContain(amount);
                expect(grid.amounts.map(x => x - grid.amounts[0])).toEqual([0, 1800, 3600, 5400, 7200, 9000, 10800]);
            }
        }
    });
    it('pans one row or column, respects boundaries and retains the window for a visible match', () => {
        const base = retirementGrid(plan);
        expect(moveOddsGrid(base, -1, 0)).toEqual(base);
        const moved = moveOddsGrid(moveOddsGrid(base, 1, 0), 0, 1);
        expect(moved.visible).toEqual(base.ages.slice(1, 8));
        expect(moved.amounts).toEqual([8000, 9000, 10000, 11000, 12000, 13000, 14000]);
        expect(revealOddsCell(moved, { age: 54.7, amount: 11000 })).toEqual(moved);
        expect(moveOddsGrid(moved, -1, -1)).toEqual(base);
        const end = revealOddsCell(moved, { age: 58.7, amount: 0 });
        expect(moveOddsGrid(end, 1, -1)).toEqual(end);
        expect(revealOddsCell(end, { age: 52.25, amount: 10000 }).visible).toEqual(base.visible);
    });
    it('includes immediate retirement and the original fractional age without passing the end', () => {
        const grid = retirementGrid(plan);
        expect(grid.ages).toEqual([52.25, 52.7, 53.7, 54.7, 55.7, 56.7, 57.7, 58.7]);
        expect(grid.visible).toEqual(grid.ages.slice(0, 7));
        expect(grid.amounts).toEqual([7000, 8000, 9000, 10000, 11000, 12000, 13000]);
        expect(retirementGrid({ ...plan, currentAge: 53.7, retirementEndAge: 54 }).visible).toEqual([53.7]);
        expect(retirementGrid({ ...plan, monthlyNetIncomeDesired: 0 }).amounts).toEqual([0, 1000, 2000, 3000, 4000, 5000, 6000]);
    });

    it('scans each distinct month up to but excluding the final month', () => {
        const grid = retirementGrid(plan, true);
        const months = grid.ages.map(age => Math.round(age * 12));
        expect(months[0]).toBe(627);
        expect(months.at(-1)).toBe(715);
        expect(months.every((month, i) => month === 627 + i)).toBe(true);
        expect(grid.visible).toContain(53.7);
    });

    it('requires both funding and the chosen ending reserve, including equality', () => {
        const sample = { funded: 3, fundedBalances: new Float64Array([0, 100, 500]), total: 4 };
        expect(oddsAtTarget(sample, 0).pct).toBe(75);
        expect(oddsAtTarget(sample, 100)).toMatchObject({ successful: 2, pct: 50 });
        expect(oddsAtTarget(sample, 501).pct).toBe(0);
        const search = earliestRetirement([55], 12000, 75, () => oddsAtTarget(sample, 100));
        expect(search.next().done).toBe(false);
        expect(search.next().value).toBeNull();
    });

    it('brackets maximum spending to the last passing whole unit and handles impossible targets', () => {
        const evaluate = (age, amount) => ({ age, amount, funded: 500, successful: amount <= 23456 ? 450 : 449, total: 500 });
        for (const initial of [0, 10000, 35000]) {
            const search = maximumSpending(54, initial, 90, evaluate);
            let item = search.next();
            while (!item.done) item = search.next();
            expect(item.value.amount).toBe(23456);
        }
        expect(maximumSpending(54, 10000, 99, evaluate).next()).toEqual({ done: true, value: null });
    });

    it('refines spending at the first qualifying month with the same reserve and threshold', () => {
        const evaluate = (age, amount) => oddsAtTarget({
            age, amount, total: 10, fundedBalances: Array.from({ length: 10 }, (_, i) =>
                500000 + (age < 55.25 ? 9000 : 13240) + i - amount)
        }, 500000);
        const finish = iterator => {
            let item = iterator.next();
            while (!item.done) item = iterator.next();
            return item.value;
        };
        const match = finish(earliestRetirement([55, 55.25, 56], 10000.5, 90, evaluate));
        const limit = finish(maximumSpending(match.age, match.amount, 90, evaluate, match));
        expect(match).toMatchObject({ age: 55.25, amount: 10000.5, pct: 100 });
        expect(limit).toMatchObject({ age: 55.25, amount: 13241, pct: 90 });
        expect(evaluate(match.age, limit.amount + 1).pct).toBeLessThan(90);
    });

    it('matches a fixed spending plan with adjusted annual targets and leaves inputs intact', () => {
        const year = new Date().getFullYear() + 3;
        const inputs = { ...plan, withdrawalStrategy: WITHDRAWAL_STRATEGIES.DYNAMIC,
            targetEndBalance: 10000, yearlyIncomeOverrides: { [year]: 15000 } };
        const original = JSON.stringify(inputs);
        const result = retirementOdds(inputs, 54.7, 11000, 20);
        const { results } = runMonteCarloPaths({ ...plan, retirementStartAge: 54.7, monthlyNetIncomeDesired: 11000,
            yearlyIncomeOverrides: { [year]: 16000 }, withdrawalStrategy: WITHDRAWAL_STRATEGIES.FIXED, targetEndBalance: '' }, { iterations: 20 });
        const stats = summarizeMonteCarloResults(results);
        expect(result).toMatchObject({ funded: stats.successCount, total: 20, median: stats.medianBalance, low: stats.p10Balance });
        expect(JSON.stringify(inputs)).toBe(original);
    });

    it('finds the first qualifying age even when later success falls and 89.8 rounds to 90', () => {
        const evaluate = age => ({ age, funded: [449, 450, 410][age - 60], total: 500 });
        const iterator = earliestRetirement([60, 61, 62], 10000, 90, evaluate);
        expect(iterator.next()).toEqual({ done: false, value: 60 });
        expect(iterator.next()).toEqual({ done: true, value: evaluate(61) });
        expect(earliestRetirement([60], 10000, 80, evaluate).next().value.age).toBe(60);
        const none = earliestRetirement([60], 10000, 100, evaluate);
        none.next();
        expect(none.next()).toEqual({ done: true, value: null });
    });
});
