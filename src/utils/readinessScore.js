import { calculateRetirementProjection } from './calculator';
import { applyResolvedWithdrawalTarget } from './calculators/goalSeek.js';
import { getBudgetTargetRatio, getDisplayPref } from './displayPrefs';
import {
    budgetInflationRate,
    computeCrashResilienceSummary,
    computeFireAndSafetyMetrics,
    computeMonteCarloSuccessSummary,
    summarizeBudgetData,
} from './retirementSummary';

/**
 * Deterministic readiness score (0–100), computed from the same criteria the AI receives,
 * so the two can be compared: the same plan always gets the same score, and a plan that is
 * better on every criterion never scores lower.
 */

export const STRONG_SCORE = 85;

/**
 * Thresholds (strict): full points at / zero points at
 *  - Monte Carlo success: 98% / 50%           - Gross withdrawal rate: ≤ 3% / ≥ 7%
 *  - End buffer: 60 months of spending / 0    - Return margin over break-even: 3% / 0
 *  - Budget deficit years: none / 30% of years - Years within the spending goal (default 75%): all / none
 * A plan whose Monte Carlo success is below MC_STRONG_MIN cannot reach the strong band.
 */
export const READINESS_THRESHOLDS = {
    mcFull: 98, mcZero: 50,
    swrFull: 3, swrZero: 7,
    bufferMonths: 60,
    returnMargin: 3,
    deficitYearsZero: 0.3,
    mcStrongMin: 85,
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Hard ceilings (same rules the AI score is capped by) */
export function readinessScoreCap(context, results) {
    let cap = 100;
    const endBalance = Number(results?.balanceAtEnd) || 0;
    if (results?.ranOutAtAge || endBalance <= 0) cap = Math.min(cap, 45);
    if ((context?.fundingGap ?? 0) < 0) cap = Math.min(cap, 55);
    const mc = context?.monteCarlo?.successRatePct;
    if (Number.isFinite(mc) && mc < READINESS_THRESHOLDS.mcStrongMin) cap = Math.min(cap, STRONG_SCORE - 1);
    return cap;
}

/**
 * @returns {{ score: number, cap: number, components: Array<{ key, he, en, points, max, detailHe, detailEn }> }}
 */
export function computeReadinessScore(context, results, extraCap = 100) {
    const T = READINESS_THRESHOLDS;
    const components = [];
    const add = (key, he, en, max, ratio, detailHe, detailEn) => {
        components.push({ key, he, en, max, points: Math.round(max * clamp01(ratio) * 10) / 10, detailHe, detailEn });
    };

    const crash = context?.crashSummary;
    if (crash && crash.totalCount > 0) {
        add('crashes', 'עמידה במשברים', 'Crash resilience', 25, crash.survivedCount / crash.totalCount,
            `${crash.survivedCount}/${crash.totalCount}`, `${crash.survivedCount}/${crash.totalCount}`);
    }
    const mc = context?.monteCarlo;
    if (mc && Number.isFinite(mc.successRatePct)) {
        add('monteCarlo', 'מונטה קרלו', 'Monte Carlo', 25, (mc.successRatePct - T.mcZero) / (T.mcFull - T.mcZero),
            `${mc.successRatePct}%`, `${mc.successRatePct}%`);
    }
    const fm = context?.fireMetrics;
    if (fm && Number.isFinite(fm.swrGrossPct)) {
        add('withdrawalRate', 'שיעור משיכה', 'Withdrawal rate', 15, (T.swrZero - fm.swrGrossPct) / (T.swrZero - T.swrFull),
            `${fm.swrGrossPct.toFixed(2)}%`, `${fm.swrGrossPct.toFixed(2)}%`);
    }
    const months = context?.endBalanceMonthsOfSpending;
    if (months !== null && months !== undefined && Number.isFinite(months)) {
        add('buffer', 'יתרה בסוף (חודשי הוצאה)', 'End buffer (months)', 15, months / T.bufferMonths,
            `${Math.round(months)}`, `${Math.round(months)}`);
    }
    if (fm && fm.returnMarginOfSafety !== null && fm.returnMarginOfSafety !== undefined && Number.isFinite(fm.returnMarginOfSafety)) {
        add('returnMargin', 'מרווח תשואה', 'Return margin', 10, fm.returnMarginOfSafety / T.returnMargin,
            `${fm.returnMarginOfSafety >= 0 ? '+' : ''}${fm.returnMarginOfSafety}%`, `${fm.returnMarginOfSafety >= 0 ? '+' : ''}${fm.returnMarginOfSafety}%`);
    }
    const bs = context?.budgetSummary;
    if (bs?.hasData && bs.yearsCount > 0) {
        add('budget', 'שנים בחריגת תקציב', 'Budget deficit years', 10, 1 - (bs.deficitYearsCount / bs.yearsCount) / T.deficitYearsZero,
            `${bs.deficitYearsCount}/${bs.yearsCount}`, `${bs.deficitYearsCount}/${bs.yearsCount}`);
        if (Number.isFinite(bs.ratioOverYearsCount)) {
            const pct = Math.round((bs.targetRatio ?? 0.75) * 100);
            const within = bs.yearsCount - bs.ratioOverYearsCount;
            add('budgetRatio', `שנים עם הוצאות עד ${pct}%`, `Years spending ≤ ${pct}%`, 5, within / bs.yearsCount,
                `${within}/${bs.yearsCount}`, `${within}/${bs.yearsCount}`);
        }
    }

    const max = components.reduce((s, c) => s + c.max, 0);
    const points = components.reduce((s, c) => s + c.points, 0);
    const raw = max > 0 ? (points / max) * 100 : 0;
    const cap = Math.min(readinessScoreCap(context, results), extraCap);
    return { score: Math.round(Math.min(raw, cap)), cap, components };
}

/** The criteria for one plan (the parts of the AI context the score uses) */
export function computeReadinessCriteria(inputs, results, budgetData = null) {
    let crashSummary = null;
    let monteCarlo = null;
    let budgetSummary = null;
    let fireMetrics = null;
    try { crashSummary = computeCrashResilienceSummary(inputs); } catch { crashSummary = null; }
    try { monteCarlo = computeMonteCarloSuccessSummary(inputs); } catch { monteCarlo = null; }
    // Same budget view as the summary / AI context (grown by inflation when the budget inflation switch is on)
    try {
        budgetSummary = budgetData
            ? summarizeBudgetData(budgetData, inputs, undefined, undefined, {
                targetRatio: getBudgetTargetRatio(),
                ...(getDisplayPref('budgetInflation') ? { inflationRate: budgetInflationRate(inputs) } : {}),
            })
            : null;
    } catch { budgetSummary = null; }
    try { fireMetrics = computeFireAndSafetyMetrics(inputs, results, budgetSummary, null); } catch { fireMetrics = null; }
    const monthlyDesired = Math.max(0, parseFloat(inputs?.monthlyNetIncomeDesired) || 0);
    const endBalance = Number(results?.balanceAtEnd) || 0;
    return {
        crashSummary,
        monteCarlo,
        budgetSummary,
        fireMetrics,
        endBalanceMonthsOfSpending: monthlyDesired > 0 ? Math.round((endBalance / monthlyDesired) * 10) / 10 : null,
        fundingGap: (Number(results?.balanceAtRetirement) || 0) - (Number(results?.requiredCapitalAtRetirement) || 0),
    };
}

const yieldToUi = () => new Promise((r) => setTimeout(r, 0));

/**
 * Age table: the plan scored at every retirement age in one-year steps around the current one,
 * from the current age (not earlier) up to the first age with a full score (100), and never past the year
 * before the plan's end age, with the same
 * monthly withdrawal (the end-balance target is dropped so the age actually changes the outcome).
 * Recommended age = the earliest age from which every later age in the table is strong (≥ threshold),
 * so one lucky year in the middle does not count. The current plan's own score comes from the same table.
 * @returns {Promise<{ age, score, strong, currentScore, currentComponents,
 *   checked: Array<{ age, score, endBalance, ranOutAtAge, current }> } | null>}
 */
export async function findRecommendedRetirementAge(inputs, results, budgetData = null, { threshold = STRONG_SCORE, maxSteps = 40, signal } = {}) {
    const startAge = parseFloat(inputs?.retirementStartAge);
    const endAge = parseFloat(inputs?.retirementEndAge);
    const currentAge = parseFloat(inputs?.currentAge);
    if (!Number.isFinite(startAge) || !Number.isFinite(endAge)) return null;
    // Same monthly spending as the plan, whatever age
    const base = { ...applyResolvedWithdrawalTarget(inputs, results?.goalSeekBaseWithdrawal), targetEndBalance: '' };
    const evaluate = async (age) => {
        await yieldToUi();
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const candidate = { ...base, retirementStartAge: Math.round(age * 100) / 100 };
        let candidateResults;
        try { candidateResults = calculateRetirementProjection(candidate); } catch { return null; }
        const { score, components } = computeReadinessScore(computeReadinessCriteria(candidate, candidateResults, budgetData), candidateResults);
        return {
            age: candidate.retirementStartAge,
            score,
            components,
            endBalance: Math.round(Number(candidateResults?.balanceAtEnd) || 0),
            ranOutAtAge: candidateResults?.ranOutAtAge ?? null,
        };
    };
    const minAge = Number.isFinite(currentAge) ? currentAge : startAge;
    const ages = [startAge];
    for (let k = 1; k <= maxSteps && startAge - k >= minAge; k++) ages.push(startAge - k);
    const laterAges = [];
    for (let k = 1; k <= maxSteps && startAge + k < endAge; k++) laterAges.push(startAge + k);
    const rows = [];
    for (const age of ages) {
        const row = await evaluate(age);
        if (row) rows.push({ ...row, current: age === startAge });
    }
    // Later ages only until one reaches a full score: retiring even later adds nothing to show
    if (!rows.some((r) => r.score >= 100)) {
        for (const age of laterAges) {
            const row = await evaluate(age);
            if (!row) continue;
            rows.push({ ...row, current: false });
            if (row.score >= 100) break;
        }
    }
    const current = rows.find((r) => r.current);
    if (!current) return null;
    rows.sort((a, b) => a.age - b.age);
    // The table ends at the first age with a full score
    const firstFull = rows.findIndex((r) => r.score >= 100);
    if (firstFull >= 0) rows.splice(firstFull + 1);
    // Earliest age from which every later age is strong
    let best = null;
    for (let i = rows.length - 1; i >= 0 && rows[i].score >= threshold; i--) best = rows[i];
    return {
        age: best ? best.age : null,
        score: best ? best.score : null,
        strong: Boolean(best),
        currentScore: current.score,
        currentComponents: current.components,
        checked: rows.map(({ age, score, endBalance, ranOutAtAge, current: isCurrent }) => ({ age, score, endBalance, ranOutAtAge, current: isCurrent })),
    };
}
