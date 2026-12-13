import { WITHDRAWAL_STRATEGIES } from '../constants';
import { isPlanFunded, coversRetirementIncomeTarget } from './calculators/helpers';
import { MONTE_CARLO_ITERATIONS, MONTE_CARLO_SEED, runMonteCarloPaths, summarizeMonteCarloResults } from './monteCarlo';

// The dashboard passes the already resolved spending target. Never solve for
// a different target per strategy or per trial. Restart the same shocks for each.
export function compareWithdrawalStrategies(inputs, onProgress, iterations = MONTE_CARLO_ITERATIONS) {
    const keys = Object.values(WITHDRAWAL_STRATEGIES);
    const rows = keys.map((key, index) => {
        let net = 0;
        let covered = 0;
        let funded = 0;
        let shortfallMonths = 0;
        try {
            const { results } = runMonteCarloPaths({ ...inputs, withdrawalStrategy: key, targetEndBalance: '' }, {
                iterations, seed: MONTE_CARLO_SEED,
                onPath(path) {
                    net += path.averageNetWithdrawal;
                    if (isPlanFunded(path)) funded++;
                    if (coversRetirementIncomeTarget(path)) covered++;
                    shortfallMonths += path.retirementIncomeCoverage?.shortfallMonths ?? 0;
                },
                onProgress: pct => onProgress?.(Math.floor((index * 100 + pct) / keys.length))
            });
            const stats = summarizeMonteCarloResults(results);
            return {
                key, funding: funded * 100 / iterations,
                coverage: stats.incomeTargetCoverageRatePct == null ? null : covered * 100 / iterations,
                averageNet: net / iterations, shortfallMonths: shortfallMonths / iterations,
                median: stats.medianBalance, p10: stats.p10Balance
            };
        } catch {
            return { key, failed: true };
        }
    });
    if (rows.every(row => row.failed)) throw new Error('No strategies could be calculated');
    onProgress?.(100);
    return { rows, iterations };
}
