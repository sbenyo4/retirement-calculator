/**
 * Finds the smallest balance at retirement for which the retirement simulation funds every month
 * (no funding shortfall) through the end age — i.e. the capital that ends at exactly 0.
 *
 * Unlike the analytic PV estimate, this runs the real simulation, so it reflects everything the
 * simulation does: the Safe Bucket earning its own (lower) rate while it sits unused, the draw order,
 * one-time incomes and expenses during retirement, per-bucket taxation and variable rates.
 *
 * @param {(balance: number) => { hasFundingShortfall: boolean }} simulate - runs retirement from a given balance
 * @param {number} initialGuess - a starting upper-bound guess (e.g. the analytic PV estimate)
 * @returns {number|null} the required capital, or null when no finite balance funds the plan
 */
export function findRequiredCapital(simulate, initialGuess) {
    const funded = (balance) => !simulate(balance).hasFundingShortfall;
    if (funded(0)) return 0;

    let low = 0;
    let high = Math.max(1000, Number.isFinite(initialGuess) ? initialGuess : 0);
    let expansions = 0;
    while (!funded(high)) {
        low = high;
        high *= 2;
        if (++expansions > 40) return null;
    }

    // Shekel precision (relative precision for very large amounts)
    while (high - low > Math.max(1, high * 1e-9)) {
        const mid = (low + high) / 2;
        if (funded(mid)) high = mid;
        else low = mid;
    }
    return high;
}
