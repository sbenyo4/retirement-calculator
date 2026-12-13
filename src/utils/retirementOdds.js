import { WITHDRAWAL_STRATEGIES } from '../constants';
import { applyIncomeScenario } from './chartScenarioInputs';
import { ageToWholeMonths } from './dateUtils';
import { runMonteCarloPaths, summarizeMonteCarloResults } from './monteCarlo';
import { isPlanFunded } from './calculators/helpers';

const SIZE = 7;

// Keep the planned fractional age on the grid. Also test retiring immediately,
// even when the current age is between two anniversaries.
export function retirementGrid(inputs, monthly = false) {
    const start = Number(inputs.retirementStartAge);
    const current = Number(inputs.currentAge);
    const end = Number(inputs.retirementEndAge);
    const ages = [current];
    if (![start, current, end].every(Number.isFinite) || current < 0 || end > 120 || current > start || start >= end) {
        return { ages: [], visible: [], amounts: [], income: 0, start };
    }
    if (monthly) {
        for (let month = ageToWholeMonths(current) + 1; month < ageToWholeMonths(end); month++) {
            ages.push(month === ageToWholeMonths(start) ? start : month / 12);
        }
    } else {
        for (let offset = Math.ceil(current - start); start + offset < end; offset++) {
            const age = Number((start + offset).toFixed(8));
            if (age > current && ageToWholeMonths(age) < ageToWholeMonths(end)) ages.push(age);
        }
    }
    const eligible = ages.filter(age => ageToWholeMonths(age) < ageToWholeMonths(end));
    const base = Math.max(0, Math.min(eligible.indexOf(start) - 3, eligible.length - SIZE));
    const income = Math.max(0, Number(inputs.monthlyNetIncomeDesired) || 0);
    const step = Math.max(1, Math.round(income * 0.1) || 1000);
    const left = income - Math.min(3, Math.floor(income / step)) * step;
    return windowAt({ ages: eligible, income, start, step }, base, left);
}

function windowAt(grid, first, left) {
    const { ages, step } = grid;
    const index = Math.max(0, Math.min(first, ages.length - SIZE));
    const amounts = Array.from({ length: SIZE }, (_, i) => Number((left + i * step).toFixed(8)));
    return { ...grid, first: index, visible: ages.slice(index, index + SIZE), amounts };
}

export function moveOddsGrid(grid, rows, columns) {
    const left = grid.amounts[0] + columns * grid.step;
    return windowAt(grid, grid.first + rows, left < 0 ? grid.amounts[0] : left);
}

export function revealOddsCell(grid, { age, amount }) {
    const index = grid.ages.indexOf(age);
    const first = index <= grid.first ? Math.max(0, index - 1) : Math.max(grid.first, index - SIZE + 1);
    let left = grid.amounts[0];
    if (!grid.amounts.includes(amount)) {
        // Move the entire axis, preserving uniform intervals even for a typed amount.
        const slot = Math.max(0, Math.min(SIZE - 1, Math.round((amount - left) / grid.step), Math.floor(amount / grid.step)));
        left = amount - slot * grid.step;
    }
    return windowAt(grid, first, left);
}

export function retirementOdds(inputs, age, amount, iterations) {
    // Hold spending constant across ages, even for percentage or goal-seek plans.
    const scenario = amount === 0 ? {
        ...inputs,
        yearlyIncomeOverrides: Object.fromEntries(Object.entries(inputs.yearlyIncomeOverrides || {})
            .map(([year, value]) => [year, Math.max(0, Number(value) - Number(inputs.monthlyNetIncomeDesired))]))
    } : applyIncomeScenario(inputs, amount);
    const { results, baseResult } = runMonteCarloPaths({
        ...scenario, retirementStartAge: age, monthlyNetIncomeDesired: amount,
        withdrawalStrategy: WITHDRAWAL_STRATEGIES.FIXED, targetEndBalance: ''
    }, { iterations });
    const stats = summarizeMonteCarloResults(results, baseResult);
    return {
        age, amount, funded: stats.successCount, total: stats.iterations,
        pct: 100 * stats.successCount / stats.iterations,
        median: stats.medianBalance, low: stats.p10Balance,
        fundedBalances: Float64Array.from(results.filter(isPlanFunded), path => path.balanceAtEnd)
    };
}

// Only compact counts cross the worker boundary. Changing the balance target
// reuses the same market paths and never solves a different withdrawal target.
export function oddsAtTarget({ fundedBalances, ...cell }, target) {
    let successful = 0;
    for (const balance of fundedBalances) if (balance >= target) successful++;
    return { ...cell, target, successful, pct: 100 * successful / cell.total };
}

const meetsThreshold = (cell, threshold) => 100 * (cell.successful ?? cell.funded) >= threshold * cell.total;

// Fixed spending and shared market draws let us bracket the boundary and
// refine it to one whole currency unit. Return the last tested passing cell.
export function* maximumSpending(age, initial, threshold, evaluate, qualifyingCell) {
    let best = qualifyingCell ?? evaluate(age, 0);
    if (!meetsThreshold(best, threshold)) return null;
    let high = Math.max(Math.floor(best.amount) + 1, Math.ceil(initial) || 1000);
    while (true) {
        yield high;
        const cell = evaluate(age, high);
        if (!meetsThreshold(cell, threshold)) break;
        best = cell;
        if (!Number.isSafeInteger(high * 2)) throw new RangeError('Spending limit not bounded');
        high *= 2;
    }
    while (high - Math.floor(best.amount) > 1) {
        const mid = Math.floor((high + Math.floor(best.amount)) / 2);
        yield mid;
        const cell = evaluate(age, mid);
        if (meetsThreshold(cell, threshold)) best = cell;
        else high = mid;
    }
    return best;
}

// Life events and changing pension income can break monotonicity. Scan in order
// and compare raw counts instead of the rounded percentage shown in summaries.
export function* earliestRetirement(ages, amount, threshold, evaluate) {
    for (const age of ages) {
        const cell = evaluate(age, amount);
        if (meetsThreshold(cell, threshold)) return cell;
        yield age;
    }
    return null;
}
