import { calculateRetirementProjection } from './calculator';
import { applyResolvedWithdrawalTarget } from './calculators/goalSeek.js';
import { getDisplayPref } from './displayPrefs';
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

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Hard ceilings (same rules the AI score is capped by) */
export function readinessScoreCap(context, results) {
    let cap = 100;
    const endBalance = Number(results?.balanceAtEnd) || 0;
    if (results?.ranOutAtAge || endBalance <= 0) cap = Math.min(cap, 45);
    if ((context?.fundingGap ?? 0) < 0) cap = Math.min(cap, 55);
    return cap;
}

/**
 * @returns {{ score: number, cap: number, components: Array<{ key, he, en, points, max, detailHe, detailEn }> }}
 */
export function computeReadinessScore(context, results, extraCap = 100) {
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
        // 40% → 0 points, 95%+ → full
        add('monteCarlo', 'מונטה קרלו', 'Monte Carlo', 25, (mc.successRatePct - 40) / 55,
            `${mc.successRatePct}%`, `${mc.successRatePct}%`);
    }
    const fm = context?.fireMetrics;
    if (fm && Number.isFinite(fm.swrGrossPct)) {
        // ≤ 3.5% gross → full, 8%+ → 0
        add('withdrawalRate', 'שיעור משיכה', 'Withdrawal rate', 15, (8 - fm.swrGrossPct) / 4.5,
            `${fm.swrGrossPct.toFixed(2)}%`, `${fm.swrGrossPct.toFixed(2)}%`);
    }
    const months = context?.endBalanceMonthsOfSpending;
    if (months !== null && months !== undefined && Number.isFinite(months)) {
        // 36+ months of spending left at the end → full
        add('buffer', 'יתרה בסוף (חודשי הוצאה)', 'End buffer (months)', 15, months / 36,
            `${Math.round(months)}`, `${Math.round(months)}`);
    }
    if (fm && fm.returnMarginOfSafety !== null && fm.returnMarginOfSafety !== undefined && Number.isFinite(fm.returnMarginOfSafety)) {
        // 2%+ above the break-even return → full
        add('returnMargin', 'מרווח תשואה', 'Return margin', 10, fm.returnMarginOfSafety / 2,
            `${fm.returnMarginOfSafety >= 0 ? '+' : ''}${fm.returnMarginOfSafety}%`, `${fm.returnMarginOfSafety >= 0 ? '+' : ''}${fm.returnMarginOfSafety}%`);
    }
    const bs = context?.budgetSummary;
    if (bs?.hasData && bs.yearsCount > 0) {
        // No deficit years → full, deficit in half the years → 0
        add('budget', 'שנים בחריגת תקציב', 'Budget deficit years', 10, 1 - (bs.deficitYearsCount / bs.yearsCount) / 0.5,
            `${bs.deficitYearsCount}/${bs.yearsCount}`, `${bs.deficitYearsCount}/${bs.yearsCount}`);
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
            ? summarizeBudgetData(budgetData, inputs, undefined, undefined, getDisplayPref('budgetInflation') ? { inflationRate: budgetInflationRate(inputs) } : {})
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
 * Earliest retirement age that reaches a strong score (≥ 85) with the same monthly withdrawal
 * (the end-balance target is dropped so the age actually changes the outcome). Searches in
 * one-year steps from the current plan: earlier while it stays strong, later until it becomes strong.
 * The current plan's own score (currentScore / currentComponents) comes from the same evaluation.
 * @returns {Promise<{ age, score, strong, currentScore, currentComponents, checked: Array<{age, score}> } | null>}
 */
export async function findRecommendedRetirementAge(inputs, results, budgetData = null, { threshold = STRONG_SCORE, maxSteps = 12, signal } = {}) {
    const startAge = parseFloat(inputs?.retirementStartAge);
    const endAge = parseFloat(inputs?.retirementEndAge);
    const currentAge = parseFloat(inputs?.currentAge);
    if (!Number.isFinite(startAge) || !Number.isFinite(endAge)) return null;
    // Same monthly spending as the plan, whatever age
    const base = { ...applyResolvedWithdrawalTarget(inputs, results?.goalSeekBaseWithdrawal), targetEndBalance: '' };
    const checked = [];
    const evaluate = async (age) => {
        await yieldToUi();
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const candidate = { ...base, retirementStartAge: Math.round(age * 100) / 100 };
        let candidateResults;
        try { candidateResults = calculateRetirementProjection(candidate); } catch { return null; }
        const { score, components } = computeReadinessScore(computeReadinessCriteria(candidate, candidateResults, budgetData), candidateResults);
        const row = { age: candidate.retirementStartAge, score, components };
        checked.push(row);
        return row;
    };
    const minAge = Number.isFinite(currentAge) ? currentAge : -Infinity;
    const current = await evaluate(startAge);
    if (!current) return null;
    let best = current.score >= threshold ? current : null;
    if (best) {
        for (let k = 1; k <= maxSteps; k++) {
            const age = startAge - k;
            if (age < minAge) break;
            const row = await evaluate(age);
            if (!row || row.score < threshold) break;
            best = row;
        }
    } else {
        for (let k = 1; k <= maxSteps; k++) {
            const age = startAge + k;
            if (age >= endAge) break;
            const row = await evaluate(age);
            if (row && row.score >= threshold) { best = row; break; }
        }
    }
    checked.sort((a, b) => a.age - b.age);
    return {
        age: best ? best.age : null,
        score: best ? best.score : null,
        strong: Boolean(best),
        currentScore: current.score,
        currentComponents: current.components,
        checked: checked.map(({ age, score }) => ({ age, score })),
    };
}
