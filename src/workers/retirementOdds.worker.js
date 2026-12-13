import { earliestRetirement, maximumSpending, oddsAtTarget, retirementOdds } from '../utils/retirementOdds';

let evaluate, search, target = 0;
let grid = [];
const cache = new Map();
let scheduled = false;

// Yield between scenarios so an age search can interrupt the grid and reuse cells.
function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
        scheduled = false;
        try {
            if (search) {
                const { iterator, id, type, ageThreshold } = search;
                const { done, value } = iterator.next();
                if (type === 'search' || done) self.postMessage({ type, id, done, value });
                if (done) {
                    // Reveal the age immediately, then refine spending without moving the map.
                    search = value && ageThreshold != null ? {
                        type: 'limit', id,
                        iterator: maximumSpending(value.age, value.amount, ageThreshold, evaluate, value)
                    } : null;
                }
            } else if (grid.length) {
                const [age, amount] = grid.shift();
                self.postMessage({ type: 'cell', value: evaluate(age, amount) });
            }
            if (search || grid.length) schedule();
        } catch {
            self.postMessage({ type: 'error' });
        }
    }, 0);
}

self.onmessage = ({ data }) => {
    if (data.inputs) {
        const { inputs } = data;
        evaluate = (age, amount) => {
            const key = age + '/' + amount;
            if (!cache.has(key)) {
                if (cache.size >= 512) cache.delete(cache.keys().next().value);
                cache.set(key, retirementOdds(inputs, age, amount));
            }
            return oddsAtTarget(cache.get(key), target);
        };
        return;
    }
    if (data.grid) {
        const { visible, amounts, income, start } = data.grid;
        target = data.target;
        grid = visible.flatMap(age => amounts.map(amount => [age, amount]));
        grid.sort(([a, x], [b, y]) => Math.abs(x - income) - Math.abs(y - income) || Math.abs(a - start) - Math.abs(b - start));
    } else {
        const { id, ages, amount, threshold, age, maximize } = data;
        search = ages ? { id, type: 'search', ageThreshold: maximize ? null : threshold, iterator: maximize
            ? maximumSpending(age, amount, threshold, evaluate)
            : earliestRetirement(ages, amount, threshold, evaluate) } : null;
    }
    schedule();
};
