import { earliestRetirement, retirementOdds } from '../utils/retirementOdds';

let evaluate, search, grid;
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
                const { iterator, id } = search;
                const { done, value } = iterator.next();
                self.postMessage({ type: 'search', id, done, value });
                if (done) search = null;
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
    if (data.grid) {
        const { inputs } = data;
        const { visible, amounts, income, start } = data.grid;
        if (inputs) evaluate = (age, amount) => {
            const key = age + '/' + amount;
            if (!cache.has(key)) cache.set(key, retirementOdds(inputs, age, amount));
            return cache.get(key);
        };
        grid = visible.flatMap(age => amounts.map(amount => [age, amount]));
        grid.sort(([a, x], [b, y]) => Math.abs(x - income) - Math.abs(y - income) || Math.abs(a - start) - Math.abs(b - start));
    } else {
        const { id, ages, amount, threshold } = data;
        search = ages ? { id, iterator: earliestRetirement(ages, amount, threshold, evaluate) } : null;
    }
    schedule();
};
