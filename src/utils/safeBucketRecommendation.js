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
            });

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
                });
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
            const zeroProj = calculateRetirementProjection({
                ...inputs,
                scenarioEnabled: true,
                scenario,
                bucketSafeAmount: 0,
                bucketSafeDrawMode: drawMode,
                bucketSafeWeakOrder: weakOrder,
                bucketSafeRefill: refill,
                bucketSafeRefillTaxable: refillTaxable,
            });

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
