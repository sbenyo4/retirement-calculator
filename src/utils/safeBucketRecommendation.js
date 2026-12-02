import { calculateRetirementProjection } from './calculator';
import { HISTORICAL_CRASH_PRESETS } from './scenarioUtils';
import { getProjectedYear } from './dateUtils';

export const RISK_PROFILES = {
    conservative: { id: 'conservative', normalWeight: 0.25, stressWeight: 0.75, safetyTieBias: 0.004 },
    balanced:     { id: 'balanced',     normalWeight: 0.50, stressWeight: 0.50, safetyTieBias: 0.001 },
    aggressive:   { id: 'aggressive',   normalWeight: 0.75, stressWeight: 0.25, safetyTieBias: 0 },
};

/**
 * Determines the calendar year when retirement begins.
 */
export function getRetirementStartYear(inputs) {
    if (!inputs) return new Date().getFullYear();
    const projected = getProjectedYear(
        inputs.retirementStartAge,
        inputs.currentAge,
        inputs.birthdate,
        inputs.manualAge
    );
    if (projected) return projected;
    const age = parseFloat(inputs.currentAge) || 30;
    const retAge = parseFloat(inputs.retirementStartAge) || 50;
    return new Date().getFullYear() + Math.round(retAge - age);
}

/**
 * Builds a scenario object for a historical crash preset starting at `startYear`.
 * Safe bucket is shielded by default (affectsSafeBucket: false).
 */
export function buildCrashScenario(preset, startYear) {
    if (preset?.customScenario) {
        return { ...preset.customScenario, startYear };
    }
    return {
        type: 'crash',
        startYear,
        crashDepth: preset.depth,
        recoveryYears: preset.recovery,
        recoveryShape: preset.shape,
        recoveryMode: preset.mode,
        affectsSafeBucket: false,
        historicalRates: preset.historicalRates || null,
    };
}

/**
 * Computes both Normal (no-crash) and Stress (crash at retirement) End Balance curves
 * across Safe Bucket year stops.
 */
export function computeDualCurve({
    inputs,
    totalRetYears,
    autoCapped,
    amountForYears,
    drawMode,
    weakOrder,
    refill = false,
    refillTaxable = true,
    stressPreset,
    retirementStartYear,
}) {
    if (!inputs || totalRetYears <= 0 || autoCapped <= 0) return [];

    const step = totalRetYears > 25 ? 2 : 1;
    const yearStops = [];
    for (let y = 0; y < totalRetYears; y += step) {
        yearStops.push(y);
    }
    const roundedMax = Math.round(totalRetYears * 10) / 10;
    if (yearStops.length === 0 || Math.abs(yearStops[yearStops.length - 1] - roundedMax) > 0.05) {
        yearStops.push(roundedMax);
    }

    const stressScenario = stressPreset ? buildCrashScenario(stressPreset, retirementStartYear) : null;
    const points = [];
    let fastOpts = null;

    for (const yrs of yearStops) {
        const isMax = Math.abs(yrs - roundedMax) <= 0.05;
        const amt = isMax ? null : amountForYears(yrs);
        try {
            const normalProj = calculateRetirementProjection({
                ...inputs,
                scenarioEnabled: false,
                bucketSafeAmount: amt,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refill,
                bucketSafeRefillTaxable: refillTaxable,
            }, null, fastOpts);

            if (!fastOpts && normalProj?._accumResult) {
                fastOpts = { precomputedAccum: normalProj._accumResult, skipValidation: true, skipNI: true };
            }

            let stressEnd = normalProj?.balanceAtEnd || 0;
            let stressRanOut = normalProj?.ranOutAtAge ?? null;

            if (stressScenario) {
                const stressProj = calculateRetirementProjection({
                    ...inputs,
                    scenarioEnabled: true,
                    scenario: stressScenario,
                    bucketSafeAmount: amt,
                    bucketSafeDrawMode: drawMode,
                    bucketSafeWeakOrder: weakOrder,
                    bucketSafeRefill: refill,
                    bucketSafeRefillTaxable: refillTaxable,
                }, null, fastOpts);
                stressEnd = stressProj?.balanceAtEnd || 0;
                stressRanOut = stressProj?.ranOutAtAge ?? null;
            }

            points.push({
                years: yrs,
                amount: isMax ? Math.round(autoCapped) : amt,
                isMax,
                normalEnd: normalProj?.balanceAtEnd || 0,
                normalRanOut: normalProj?.ranOutAtAge ?? null,
                stressEnd,
                stressRanOut,
            });
        } catch {
            // Skip failed point
        }
    }

    return points;
}

/**
 * Recommends the optimal Safe Bucket size given the dual-curve points and risk profile.
 * Balances normal-market opportunity cost against crash protection & survival.
 */
export function recommendSafeBucket({ points, riskProfile = 'balanced', retirementEndAge = 90 }) {
    if (!Array.isArray(points) || points.length === 0) return null;

    const weights = RISK_PROFILES[riskProfile] || RISK_PROFILES.balanced;
    const maxYears = Math.max(1, points[points.length - 1].years || 1);
    const scale = Math.max(
        1,
        ...points.map((p) => Math.max(p.normalEnd || 0, p.stressEnd || 0))
    );

    let bestIdx = 0;
    let bestScore = -Infinity;

    points.forEach((p, idx) => {
        const stressPenalty = p.stressRanOut !== null
            ? scale * (0.3 + 0.05 * Math.max(0, retirementEndAge - p.stressRanOut)) * (weights.stressWeight * 2)
            : 0;
        const normalPenalty = p.normalRanOut !== null
            ? scale * (0.3 + 0.05 * Math.max(0, retirementEndAge - p.normalRanOut)) * (weights.normalWeight * 2)
            : 0;
        const tieBreaker = weights.safetyTieBias * scale * ((p.years || 0) / maxYears);

        const score =
            weights.normalWeight * (p.normalEnd || 0) +
            weights.stressWeight * (p.stressEnd || 0) -
            stressPenalty -
            normalPenalty +
            tieBreaker;

        if (score > bestScore) {
            bestScore = score;
            bestIdx = idx;
        }
    });

    const rec = points[bestIdx];
    const zero = points[0];

    const costVsZero = (zero.normalEnd || 0) - (rec.normalEnd || 0);
    const costPctVsZero = zero.normalEnd > 0 ? (costVsZero / zero.normalEnd) * 100 : 0;
    const gainVsZeroStress = (rec.stressEnd || 0) - (zero.stressEnd || 0);
    const protectionRatio = costVsZero > 1 && gainVsZeroStress > 0
        ? gainVsZeroStress / costVsZero
        : null;
    const savedFromDepletion = zero.stressRanOut !== null && rec.stressRanOut === null;

    let reasonCode = 'balanced_sweet_spot';
    if (rec.years === 0) {
        reasonCode = 'high_opportunity_cost';
    } else if (savedFromDepletion) {
        reasonCode = 'prevents_depletion';
    } else if (costVsZero <= 0 || costPctVsZero < 1.5) {
        reasonCode = 'free_safety';
    } else if (protectionRatio !== null && protectionRatio >= 2) {
        reasonCode = 'high_value_insurance';
    }

    return {
        recommendedIndex: bestIdx,
        recommendedPoint: rec,
        zeroPoint: zero,
        costVsZero,
        costPctVsZero,
        gainVsZeroStress,
        protectionRatio,
        savedFromDepletion,
        reasonCode,
        riskProfile: weights.id,
    };
}

/**
 * Evaluates the user's current Safe Bucket amount across all 4 historical crashes
 * and compares each against having ₪0 in the Safe Bucket.
 */
export function evaluateResilienceMatrix({
    inputs,
    bucketSafeAmount,
    drawMode,
    weakOrder,
    refill = false,
    refillTaxable = true,
    retirementStartYear,
}) {
    if (!inputs) return [];

    return HISTORICAL_CRASH_PRESETS.map((preset) => {
        const scenario = buildCrashScenario(preset, retirementStartYear);
        try {
            const curProj = calculateRetirementProjection({
                ...inputs,
                scenarioEnabled: true,
                scenario,
                bucketSafeAmount,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refill,
                bucketSafeRefillTaxable: refillTaxable,
            });
            const presetFastOpts = curProj?._accumResult
                ? { precomputedAccum: curProj._accumResult, skipValidation: true, skipNI: true }
                : null;
            const zeroProj = calculateRetirementProjection({
                ...inputs,
                scenarioEnabled: true,
                scenario,
                bucketSafeAmount: 0,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refill,
                bucketSafeRefillTaxable: refillTaxable,
            }, null, presetFastOpts);

            const endBalance = curProj?.balanceAtEnd || 0;
            const zeroEndBalance = zeroProj?.balanceAtEnd || 0;
            const ranOutAtAge = curProj?.ranOutAtAge ?? null;
            const zeroRanOutAtAge = zeroProj?.ranOutAtAge ?? null;

            const durationYears = Array.isArray(preset.historicalRates) && preset.historicalRates.length > 0
                ? preset.historicalRates.length
                : (preset.recovery || 0) + 1;

            return {
                id: preset.id,
                he: preset.he,
                en: preset.en,
                durationYears,
                endBalance,
                zeroEndBalance,
                savedVsZero: endBalance - zeroEndBalance,
                ranOutAtAge,
                zeroRanOutAtAge,
                survived: ranOutAtAge === null,
                savedFromDepletion: zeroRanOutAtAge !== null && ranOutAtAge === null,
            };
        } catch {
            return {
                id: preset.id,
                he: preset.he,
                en: preset.en,
                endBalance: 0,
                zeroEndBalance: 0,
                savedVsZero: 0,
                ranOutAtAge: null,
                zeroRanOutAtAge: null,
                survived: false,
                savedFromDepletion: false,
            };
        }
    });
}

/**
 * For each historical crash preset, sweeps Safe Bucket sizes (from 0 = no bucket up to max)
 * and returns the optimal Safe Bucket size for that specific crash (prioritizing survival,
 * then highest end balance — returning 0 / "no bucket" when 0 wins).
 */
export function computeOptimalSafeBucketPerCrash({
    inputs,
    totalRetYears,
    autoCapped,
    amountForYears,
    drawMode,
    weakOrder,
    refill = false,
    refillTaxable = true,
    retirementStartYear,
}) {
    if (!inputs || !(totalRetYears > 0) || !(autoCapped > 0)) return {};

    const roundedMax = Math.round(totalRetYears * 10) / 10;
    const stopSet = new Set([0]);
    for (let y = 1; y <= Math.min(6, Math.floor(totalRetYears)); y++) stopSet.add(y);
    for (let y = 8; y < totalRetYears; y += 2) stopSet.add(y);
    stopSet.add(roundedMax);
    const yearStops = [...stopSet].sort((a, b) => a - b);

    const out = {};
    for (const preset of HISTORICAL_CRASH_PRESETS) {
        const scenario = buildCrashScenario(preset, retirementStartYear);
        let presetFastOpts = null;
        let best = null;
        let zeroEndBalance = 0;

        for (const yrs of yearStops) {
            const isMax = Math.abs(yrs - roundedMax) <= 0.05;
            const amt = yrs === 0 ? 0 : (isMax ? null : amountForYears(yrs));
            try {
                const proj = calculateRetirementProjection({
                    ...inputs,
                    scenarioEnabled: true,
                    scenario,
                    bucketSafeAmount: amt,
                    bucketSafeDrawMode: drawMode,
                    bucketSafeWeakOrder: weakOrder,
                    bucketSafeRefill: refill,
                    bucketSafeRefillTaxable: refillTaxable,
                }, null, presetFastOpts);

                if (!presetFastOpts && proj?._accumResult) {
                    presetFastOpts = { precomputedAccum: proj._accumResult, skipValidation: true, skipNI: true };
                }

                const endBalance = proj?.balanceAtEnd || 0;
                const ranOutAtAge = proj?.ranOutAtAge ?? null;
                const survived = ranOutAtAge === null;
                if (yrs === 0) zeroEndBalance = endBalance;

                const candidate = {
                    years: yrs,
                    amount: yrs === 0 ? 0 : (isMax ? Math.round(autoCapped) : amt),
                    isMax,
                    isZero: yrs === 0,
                    endBalance,
                    ranOutAtAge,
                    survived,
                };

                if (!best) {
                    best = candidate;
                } else if (candidate.survived && !best.survived) {
                    best = candidate;
                } else if (candidate.survived === best.survived) {
                    if (candidate.survived) {
                        if (candidate.endBalance > best.endBalance + 100) best = candidate;
                    } else if ((candidate.ranOutAtAge || 0) > (best.ranOutAtAge || 0)) {
                        best = candidate;
                    }
                }
            } catch {
                // Skip invalid probe
            }
        }

        if (best) {
            out[preset.id] = {
                ...best,
                deltaVsZero: best.endBalance - zeroEndBalance,
            };
        }
    }

    return out;
}

/**
 * Sweeps crash start year across the retirement horizon to reveal the "Danger Zone"
 * (which crash start years hurt End Balance most, and where the Safe Bucket helps most).
 */
export function computeCrashTimingSweep({
    inputs,
    stressPreset,
    retirementStartYear,
    totalRetYears,
    bucketSafeAmount,
    drawMode,
    weakOrder,
    refill = false,
    refillTaxable = true,
}) {
    if (!inputs || !stressPreset || totalRetYears <= 0) return null;

    const span = Math.max(1, Math.floor(totalRetYears));
    const step = span > 25 ? 2 : 1;
    const years = [];
    for (let offset = 0; offset < span; offset += step) {
        years.push(retirementStartYear + offset);
    }
    if (years.length === 0) return null;

    let normalEnd = 0;
    let fastOpts = null;
    try {
        const normProj = calculateRetirementProjection({
            ...inputs,
            scenarioEnabled: false,
            bucketSafeAmount,
            bucketSafeDrawMode: drawMode,
            bucketSafeWeakOrder: weakOrder,
            bucketSafeRefill: refill,
            bucketSafeRefillTaxable: refillTaxable,
        });
        normalEnd = normProj?.balanceAtEnd || 0;
        if (normProj?._accumResult) {
            fastOpts = { precomputedAccum: normProj._accumResult, skipValidation: true, skipNI: true };
        }
    } catch {
        normalEnd = 0;
    }

    const points = [];
    for (const yr of years) {
        const scenario = buildCrashScenario(stressPreset, yr);
        try {
            const curProj = calculateRetirementProjection({
                ...inputs,
                scenarioEnabled: true,
                scenario,
                bucketSafeAmount,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refill,
                bucketSafeRefillTaxable: refillTaxable,
            }, null, fastOpts);
            const zeroProj = calculateRetirementProjection({
                ...inputs,
                scenarioEnabled: true,
                scenario,
                bucketSafeAmount: 0,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refill,
                bucketSafeRefillTaxable: refillTaxable,
            }, null, fastOpts);
            const curEnd = curProj?.balanceAtEnd || 0;
            const zeroEnd = zeroProj?.balanceAtEnd || 0;
            points.push({
                year: yr,
                curEnd,
                zeroEnd,
                savedVsZero: curEnd - zeroEnd,
                curRanOut: curProj?.ranOutAtAge ?? null,
                zeroRanOut: zeroProj?.ranOutAtAge ?? null,
            });
        } catch {
            // skip failed year
        }
    }

    if (points.length === 0) return null;

    let worstPoint = points[0];
    let maxBenefitPoint = points[0];
    for (const pt of points) {
        if (pt.curEnd < worstPoint.curEnd) worstPoint = pt;
        if (pt.savedVsZero > maxBenefitPoint.savedVsZero) maxBenefitPoint = pt;
    }

    return {
        points,
        normalEnd,
        worstPoint,
        maxBenefitPoint,
    };
}

/**
 * Seeded PRNG (Mulberry32) + Box-Muller for reproducible Common-Random-Numbers Monte Carlo.
 */
function createSeededRandom(seed) {
    let t = seed >>> 0;
    return () => {
        t += 0x6D2B79F5;
        let x = Math.imul(t ^ (t >>> 15), 1 | t);
        x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}

function sampleNormal(rand) {
    const u1 = Math.max(1e-9, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((p / 100) * (sorted.length - 1))));
    return sorted[idx];
}

/**
 * Runs a fast Common-Random-Numbers Monte Carlo comparison across candidate Safe Bucket options.
 * Every option faces the exact same random Surplus Bucket annual return sequences so
 * P10, P50, and Success Rate differences reflect pure strategy impact without random noise.
 */
export function runSafeBucketMonteCarlo({
    inputs,
    options, // [{ id, label, amount, isAuto }]
    retirementStartYear,
    totalRetYears,
    drawMode,
    weakOrder,
    refill = false,
    refillTaxable = true,
    numRuns = 200,
    surplusStdDev = 15,
    seed = 202605,
}) {
    if (!inputs || !Array.isArray(options) || options.length === 0 || totalRetYears <= 0) return [];

    const parsedSurplusRate = parseFloat(inputs.bucketSurplusRate);
    const meanSurplus = Number.isFinite(parsedSurplusRate) ? parsedSurplusRate : 6;
    const span = Math.max(1, Math.ceil(totalRetYears) + 2);
    const rand = createSeededRandom(seed);
    const baseSurplusRates = inputs.variableRatesEnabled ? (inputs.surplusVariableRates || {}) : {};

    // Pre-generate `numRuns` identical annual return maps for retirement years
    const scenarios = [];
    for (let r = 0; r < numRuns; r++) {
        const rateMap = { ...baseSurplusRates };
        for (let offset = 0; offset < span; offset++) {
            const yr = retirementStartYear + offset;
            // Clamp extreme single-year returns to realistic equity bounds [-55%, +60%]
            const raw = meanSurplus + sampleNormal(rand) * surplusStdDev;
            rateMap[yr] = Math.max(-55, Math.min(60, raw));
        }
        scenarios.push(rateMap);
    }

    // Compute accumulation once (identical across all 800 retirement-only Monte Carlo paths)
    let mcProbeOptions = { skipNI: true };
    try {
        const baseAccumProbe = calculateRetirementProjection({
            ...inputs,
            scenarioEnabled: false,
            variableRatesEnabled: Boolean(inputs.variableRatesEnabled),
            variableRates: inputs.variableRatesEnabled ? inputs.variableRates : {},
            safeVariableRates: inputs.variableRatesEnabled ? inputs.safeVariableRates : {},
            surplusVariableRates: baseSurplusRates,
        }, null, { skipNI: true });
        if (baseAccumProbe?._accumResult) {
            mcProbeOptions = { precomputedAccum: baseAccumProbe._accumResult, skipValidation: true, skipNI: true };
        }
    } catch { /* fall back to full calc */ }

    return options.map((opt) => {
        const ends = [];
        let survivedCount = 0;
        let totalForcedLoss = 0;

        for (let r = 0; r < numRuns; r++) {
            try {
                const proj = calculateRetirementProjection({
                    ...inputs,
                    scenarioEnabled: false,
                    variableRatesEnabled: true,
                    variableRates: inputs.variableRatesEnabled ? inputs.variableRates : {},
                    safeVariableRates: inputs.variableRatesEnabled ? inputs.safeVariableRates : {},
                    surplusVariableRates: scenarios[r],
                    bucketSafeAmount: opt.isAuto ? null : opt.amount,
                    bucketSafeDrawMode: drawMode,
                    bucketSafeWeakOrder: weakOrder,
                    bucketSafeRefill: refill,
                    bucketSafeRefillTaxable: refillTaxable,
                }, null, mcProbeOptions);
                ends.push(proj?.balanceAtEnd || 0);
                if (proj?.ranOutAtAge === null) survivedCount++;
                totalForcedLoss += proj?.forcedLossSales || 0;
            } catch {
                ends.push(0);
            }
        }

        ends.sort((a, b) => a - b);
        return {
            id: opt.id,
            label: opt.label,
            amount: opt.amount,
            isAuto: opt.isAuto,
            isCurrent: opt.isCurrent,
            isRec: opt.isRec,
            successRate: (survivedCount / numRuns) * 100,
            p10: percentile(ends, 10),
            p50: percentile(ends, 50),
            p90: percentile(ends, 90),
            avgForcedLossSales: totalForcedLoss / numRuns,
        };
    });
}

/**
 * PV-consistent mapping between Safe Bucket years and Safe Bucket amount,
 * normalized to `autoCapped` at `totalRetYears`.
 */
export function createSafeBucketYearsMapper({
    bucketSafeRate,
    inflationRate,
    totalRetYears,
    autoCapped,
}) {
    const nominalSafePct = parseFloat(bucketSafeRate) || 0;
    const infPct = parseFloat(inflationRate) || 0;
    const safeAnnualPct = infPct !== 0
        ? (((1 + nominalSafePct / 100) / (1 + infPct / 100)) - 1) * 100
        : nominalSafePct;
    const safeM = Math.pow(1 + Math.max(-99.99, safeAnnualPct) / 100, 1 / 12) - 1;
    const pvAnnuity = (yrs) => {
        const m = Math.max(0, yrs * 12);
        if (m === 0) return 0;
        return Math.abs(safeM) < 1e-9 ? m : (1 - Math.pow(1 + safeM, -m)) / safeM;
    };
    const totalPV = pvAnnuity(totalRetYears);

    const amountForYears = (yrs) => {
        if (yrs <= 0 || totalPV <= 0 || autoCapped <= 0) return 0;
        if (yrs >= totalRetYears - 0.05) return Math.round(autoCapped);
        return Math.round(autoCapped * (pvAnnuity(yrs) / totalPV));
    };

    const yearsForAmount = (amt) => {
        if (amt <= 0 || autoCapped <= 0 || totalRetYears <= 0) return 0;
        if (amt >= autoCapped) return totalRetYears;
        const targetPV = (amt / autoCapped) * totalPV;
        if (Math.abs(safeM) < 1e-9) return targetPV / 12;
        const inner = 1 - targetPV * safeM;
        return inner > 0 ? (-Math.log(inner) / Math.log(1 + safeM)) / 12 : totalRetYears;
    };

    return { amountForYears, yearsForAmount };
}

/**
 * Sweeps Safe Bucket size from 0 years to Auto Max under the user's current active settings
 * (including any active crash/scenario) and returns the true min/max end-balance range.
 */
export function computeSafeBucketEndBalanceRange({ inputs, activeResults }) {
    if (!inputs?.enableBuckets) return null;
    const totalRetYears = Math.max(
        0,
        (parseFloat(inputs.retirementEndAge) || 0) - (parseFloat(inputs.retirementStartAge) || 0)
    );
    if (totalRetYears <= 0) return null;

    let fastOpts = activeResults?._accumResult
        ? { precomputedAccum: activeResults._accumResult, skipValidation: true, skipNI: true }
        : null;

    let autoProj = null;
    try {
        autoProj = calculateRetirementProjection({ ...inputs, bucketSafeAmount: null }, null, fastOpts);
        if (!fastOpts && autoProj?._accumResult) {
            fastOpts = { precomputedAccum: autoProj._accumResult, skipValidation: true, skipNI: true };
        }
    } catch {
        return null;
    }

    const balanceAtRetirement = autoProj?.balanceAtRetirement || activeResults?.balanceAtRetirement || 0;
    const autoRequired = autoProj?.safeBucketAutoRequired || activeResults?.safeBucketAutoRequired || 0;
    const autoCapped = Math.min(balanceAtRetirement, autoRequired);
    if (autoCapped <= 0) return null;

    const { amountForYears } = createSafeBucketYearsMapper({
        bucketSafeRate: inputs.bucketSafeRate,
        inflationRate: inputs.inflationRate,
        totalRetYears,
        autoCapped,
    });

    const step = totalRetYears > 25 ? 2 : 1;
    const yearStops = [];
    for (let y = 0; y < totalRetYears; y += step) {
        yearStops.push(y);
    }
    const roundedMax = Math.round(totalRetYears * 10) / 10;
    if (yearStops.length === 0 || Math.abs(yearStops[yearStops.length - 1] - roundedMax) > 0.05) {
        yearStops.push(roundedMax);
    }

    let minBal = Infinity;
    let minYears = 0;
    let maxBal = -Infinity;
    let maxYears = 0;
    let zeroBal = 0;
    const autoBal = autoProj?.balanceAtEnd || 0;

    for (const yrs of yearStops) {
        const isMax = Math.abs(yrs - roundedMax) <= 0.05;
        let bal = autoBal;
        if (!isMax) {
            try {
                const proj = calculateRetirementProjection(
                    { ...inputs, bucketSafeAmount: amountForYears(yrs) },
                    null,
                    fastOpts
                );
                bal = proj?.balanceAtEnd || 0;
            } catch {
                continue;
            }
        }
        if (yrs === 0) zeroBal = bal;
        if (bal < minBal) {
            minBal = bal;
            minYears = yrs;
        }
        if (bal > maxBal) {
            maxBal = bal;
            maxYears = yrs;
        }
    }

    if (!Number.isFinite(minBal) || !Number.isFinite(maxBal)) return null;

    return {
        minBal,
        minYears,
        maxBal,
        maxYears,
        zeroBal,
        autoBal,
        autoYears: roundedMax,
        isScenarioActive: Boolean(inputs.scenarioEnabled),
    };
}
