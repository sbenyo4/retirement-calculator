/**
 * Real historical equity market crash sequences (annual total returns %).
 * Shared across ScenarioModal and SafeBucketAmountModal stress testing.
 */
export const HISTORICAL_CRASH_PRESETS = [
    // 2022 Bear Market: actual S&P 500 total returns 2022–2024 (sharp V-recovery above 6%/yr trend)
    { id: 'bear2022', en: '2022 Bear',    he: 'משבר 2022',   depth: -18, recovery: 2, shape: 'v', mode: 'value', yearOffset: 0, historicalRates: [-18, 26, 25] },
    // 2008 Global Financial Crisis: actual S&P 500 total returns 2008–2014 (recovers & surpasses 6%/yr trend)
    { id: 'gfc',      en: '2008 Crisis',  he: 'משבר 2008',   depth: -37, recovery: 6, shape: 'u', mode: 'value', yearOffset: 0, historicalRates: [-37, 26, 15, 2, 16, 32, 14] },
    // Dot-com 2000: actual S&P 500 total returns 2000–2007 (3 down years + slow recovery below 6%/yr)
    { id: 'dotcom',   en: 'Dot-com 2000', he: 'דוטקום 2000', depth: -22, recovery: 7, shape: 'u', mode: 'value', yearOffset: 0, historicalRates: [-9, -12, -22, 29, 11, 5, 16, 5] },
    // Japan 1990: actual Nikkei 225 annual returns 1990–1999 (Lost Decade)
    { id: 'japan',    en: 'Japan 1990',   he: 'יפן 1990',    depth: -39, recovery: 9, shape: 'u', mode: 'rate',  yearOffset: 0, historicalRates: [-39, -4, -26, 3, 13, 1, -3, -21, -9, 37] },
];

/**
 * Generates per-year return rate overrides for a market scenario.
 *
 * The crash year gets an absolute annual return of `crashDepth` (e.g. -40).
 * Recovery years interpolate back to `baseRate` using the chosen curve shape:
 *   linear — equal steps each year
 *   v      — square-root curve  (fast early recovery, flattens later)
 *   u      — quadratic curve    (slow early recovery, accelerates later)
 *
 * @param {Object} scenario
 * @param {number} baseRate - nominal annual return % used as the recovery target
 * @returns {Object} { [year]: rate }
 */
export function generateScenarioRates(scenario, baseRate) {
    if (!scenario || scenario.type !== 'crash') return {};

    const { startYear, crashDepth, recoveryYears, recoveryShape = 'linear', recoveryMode = 'rate', targetAvgRate, historicalRates } = scenario;
    const parsedStartYear = parseInt(startYear, 10);
    if (!Number.isFinite(parsedStartYear)) return {};

    // Real historical year-by-year return sequence (e.g. 2008 GFC, 2000 Dot-com, 1990 Japan)
    if (Array.isArray(historicalRates) && historicalRates.length > 0) {
        const rates = {};
        historicalRates.forEach((r, idx) => {
            const parsed = parseFloat(r);
            if (!isNaN(parsed)) rates[parsedStartYear + idx] = parsed;
        });
        return rates;
    }

    const parsedCrashDepth = (crashDepth !== '' && crashDepth !== null && crashDepth !== undefined)
        ? parseFloat(crashDepth)
        : NaN;
    const parsedRecoveryYears = parseInt(recoveryYears, 10);
    if (!Number.isFinite(parsedCrashDepth) || !Number.isFinite(parsedRecoveryYears) || parsedRecoveryYears < 1) return {};

    const rates = {};
    rates[parsedStartYear] = parsedCrashDepth;

    if (recoveryMode === 'value') {
        // Value recovery: calculate the flat annual rate such that the geometric mean
        // of the entire crash+recovery window equals targetAvgRate.
        // Math: (1+crash%) × (1+r)^N = (1+target%)^(N+1)  →  r = [(1+target%)^(N+1) / (1+crash%)]^(1/N) - 1
        const parsedTarget = (targetAvgRate !== '' && targetAvgRate !== null && targetAvgRate !== undefined)
            ? parseFloat(targetAvgRate)
            : NaN;
        const target = Number.isFinite(parsedTarget) ? parsedTarget : baseRate;
        const crashFactor = 1 + parsedCrashDepth / 100;
        if (crashFactor > 0) {
            const targetCompound = Math.pow(1 + target / 100, parsedRecoveryYears + 1);
            const recoveryProduct = targetCompound / crashFactor;
            const annualRecoveryRate = recoveryProduct > 0
                ? (Math.pow(recoveryProduct, 1 / parsedRecoveryYears) - 1) * 100
                : 0;
            for (let i = 1; i <= parsedRecoveryYears; i++) {
                rates[parsedStartYear + i] = annualRecoveryRate;
            }
        }
    } else {
        // Rate recovery: the crash already happened in parsedStartYear.
        // Recovery years ramp from 0% (market stabilises) back to baseRate.
        // V-shape = fast bounce (square-root), U-shape = slow grind (quadratic), linear = even steps.
        for (let i = 1; i <= parsedRecoveryYears; i++) {
            const t = i / parsedRecoveryYears;
            let progress;
            if (recoveryShape === 'v')      progress = Math.sqrt(t);
            else if (recoveryShape === 'u') progress = t * t;
            else                            progress = t; // linear
            rates[parsedStartYear + i] = baseRate * progress;
        }
    }

    return rates;
}

/**
 * Merges scenario-generated rates on top of the user's variable rates.
 * Scenario years always override whatever the user set for those years.
 * Years outside the scenario window keep their existing variable-rate values.
 *
 * @param {Object|undefined} variableRates - existing per-year rates from inputs
 * @param {Object|undefined} scenario
 * @param {boolean} scenarioEnabled
 * @param {number} baseRate - used as the recovery target
 * @returns {Object} merged rates map
 */
export function mergeScenarioIntoRates(variableRates, scenario, scenarioEnabled, baseRate) {
    if (!scenarioEnabled || !scenario) return variableRates || {};
    const scenarioRates = generateScenarioRates(scenario, baseRate);
    if (Object.keys(scenarioRates).length === 0) return variableRates || {};
    return { ...(variableRates || {}), ...scenarioRates };
}
