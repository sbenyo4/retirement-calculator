import { calculateRetirementProjection } from './calculator';
import { applyResolvedWithdrawalTarget } from './calculators/goalSeek.js';
import { getBudgetTargetRatio, getDisplayPref } from './displayPrefs';
import {
    budgetInflationRate,
    computeCrashResilienceSummary,
    computeFireAndSafetyMetrics,
    computeMonteCarloSuccessSummary,
    getRetirementMonthsByYear,
    summarizeBudgetData,
} from './retirementSummary';
import { runHistoricalBacktest } from './historicalBacktest';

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
    histFull: 98, histZero: 60,
    swrFull: 3, swrZero: 7,
    bufferMonths: 60,
    returnMargin: 3,
    deficitYearsZero: 0.3,
    mcStrongMin: 85,
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * The score a points breakdown leads to: round(sum of points / sum of their max × 100) + adjustment (±5), within 0…cap.
 * Criteria without points or max are left out of both sums. null when nothing was scored.
 */
export function scoreFromBreakdown(breakdown, adjustmentPoints = 0, cap = 100) {
    const rows = (Array.isArray(breakdown) ? breakdown : [])
        .filter((b) => Number.isFinite(Number(b?.points)) && Number(b?.max) > 0);
    const max = rows.reduce((s, b) => s + Number(b.max), 0);
    if (!(max > 0)) return null;
    const pts = rows.reduce((s, b) => s + Math.max(0, Math.min(Number(b.max), Number(b.points))), 0);
    const adj = Number.isFinite(Number(adjustmentPoints)) ? Math.max(-5, Math.min(5, Number(adjustmentPoints))) : 0;
    const limit = Number.isFinite(cap) ? cap : 100;
    return Math.max(0, Math.min(limit, Math.round((pts / max) * 100 + adj)));
}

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
    const hb = context?.historicalBacktest;
    if (hb && Number.isFinite(hb.successRate) && (hb.totalCohorts ?? 1) > 0) {
        add('historicalBacktest', 'בדיקת עבר היסטורית', 'Historical backtest', 10, (hb.successRate - T.histZero) / (T.histFull - T.histZero),
            `${hb.successRate}%`, `${hb.successRate}%`);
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
export function computeReadinessCriteria(inputs, results, budgetData = null, budgetPreferences = null, yearsAhead = 0) {
    let crashSummary = null;
    let monteCarlo = null;
    let historicalBacktest = null;
    let budgetSummary = null;
    let fireMetrics = null;
    try { crashSummary = computeCrashResilienceSummary(inputs); } catch { crashSummary = null; }
    try { monteCarlo = computeMonteCarloSuccessSummary(inputs); } catch { monteCarlo = null; }
    try { historicalBacktest = runHistoricalBacktest(inputs, { equityWeight: 0.8, scope: 'decumulation', baseProjection: results || null }); } catch { historicalBacktest = null; }
    // Same budget view as the summary / AI context (grown by inflation when the budget inflation switch is on)
    try {
        budgetSummary = budgetData
            ? summarizeBudgetData(budgetData, inputs, undefined, undefined, {
                yearsAhead,
                targetRatio: budgetPreferences?.targetRatio ?? getBudgetTargetRatio(),
                ...((budgetPreferences?.inflateBudget ?? getDisplayPref('budgetInflation'))
                    ? { inflationRate: budgetInflationRate(inputs) } : {}),
            })
            : null;
    } catch { budgetSummary = null; }
    try { fireMetrics = computeFireAndSafetyMetrics(inputs, results, budgetSummary, null); } catch { fireMetrics = null; }
    const baseDesired = Math.max(0, parseFloat(inputs?.monthlyNetIncomeDesired) || 0);
    const effectiveMonthlyDesired = (() => {
        if (budgetSummary?.targetAvg > 0) return budgetSummary.targetAvg;
        const overrides = inputs?.yearlyIncomeOverrides;
        if (overrides && typeof overrides === 'object' && Object.keys(overrides).length > 0) {
            const monthsByYear = getRetirementMonthsByYear(inputs);
            let total = 0;
            let months = 0;
            for (const [yr, m] of monthsByYear) {
                const ov = parseFloat(overrides[yr]);
                total += (Number.isFinite(ov) && ov > 0 ? ov : baseDesired) * m;
                months += m;
            }
            if (months > 0) return total / months;
        }
        return baseDesired;
    })();
    const endBalance = Number(results?.balanceAtEnd) || 0;
    return {
        crashSummary,
        monteCarlo,
        historicalBacktest,
        budgetSummary,
        fireMetrics,
        endBalanceMonthsOfSpending: effectiveMonthlyDesired > 0 ? Math.round((endBalance / effectiveMonthlyDesired) * 10) / 10 : null,
        fundingGap: (Number(results?.balanceAtRetirement) || 0) - (Number(results?.requiredCapitalAtRetirement) || 0),
    };
}

const yieldToUi = () => new Promise((r) => setTimeout(r, 0));

/** The computed score of a plan (inputs already with a fixed withdrawal) at one retirement age */
function scoreRetirementAge(base, age, budgetData, budgetPreferences) {
    const candidate = { ...base, retirementStartAge: Math.round(age * 100) / 100 };
    let candidateResults;
    try { candidateResults = calculateRetirementProjection(candidate); } catch { return null; }
    const { score, components, cap } = computeReadinessScore(
        computeReadinessCriteria(candidate, candidateResults, budgetData, budgetPreferences),
        candidateResults,
    );
    return {
        age: candidate.retirementStartAge,
        score,
        components,
        cap,
        endBalance: Math.round(Number(candidateResults?.balanceAtEnd) || 0),
        ranOutAtAge: candidateResults?.ranOutAtAge ?? null,
    };
}

/**
 * The computed score at any retirement age, with the plan's monthly withdrawal kept fixed (as in the age table):
 * used to check the age the AI recommends.
 */
export function scoreAtRetirementAge(inputs, results, age, budgetData = null) {
    if (!Number.isFinite(parseFloat(age))) return null;
    const base = { ...applyResolvedWithdrawalTarget(inputs, results?.goalSeekBaseWithdrawal), targetEndBalance: '' };
    return scoreRetirementAge(base, parseFloat(age), budgetData);
}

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
export async function findRecommendedRetirementAge(inputs, results, budgetData = null, {
    threshold = STRONG_SCORE, maxSteps = 40, signal, budgetPreferences,
} = {}) {
    const startAge = parseFloat(inputs?.retirementStartAge);
    const endAge = parseFloat(inputs?.retirementEndAge);
    const currentAge = parseFloat(inputs?.currentAge);
    if (!Number.isFinite(startAge) || !Number.isFinite(endAge)) return null;
    // Same monthly spending as the plan, whatever age
    const base = { ...applyResolvedWithdrawalTarget(inputs, results?.goalSeekBaseWithdrawal), targetEndBalance: '' };
    const evaluate = async (age) => {
        await yieldToUi();
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        return scoreRetirementAge(base, age, budgetData, budgetPreferences);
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
    // The table ends at the first age with a full score, while always keeping the current retirement age
    const firstFull = rows.findIndex((r) => r.score >= 100);
    const currentIdx = rows.findIndex((r) => r.current);
    if (firstFull >= 0) rows.splice(Math.max(firstFull, currentIdx) + 1);
    // Earliest age from which every later age is strong
    let best = null;
    for (let i = rows.length - 1; i >= 0 && rows[i].score >= threshold; i--) best = rows[i];
    return {
        age: best ? best.age : null,
        score: best ? best.score : null,
        strong: Boolean(best),
        currentScore: current.score,
        currentComponents: current.components,
        currentCap: current.cap,
        checked: rows.map(({ age, score, endBalance, ranOutAtAge, current: isCurrent }) => ({ age, score, endBalance, ranOutAtAge, current: isCurrent })),
    };
}

/** Criterion keys the AI uses in its scoreBreakdown (same as computeReadinessScore's components) */
export const READINESS_CRITERIA_KEYS = ['crashes', 'monteCarlo', 'historicalBacktest', 'withdrawalRate', 'buffer', 'returnMargin', 'budget', 'budgetRatio'];

/**
 * Lines comparing the AI's points with the computed ones, criterion by criterion (for a tooltip).
 * @param {Array} components computed components (computeReadinessScore)
 * @param {Array} aiBreakdown the AI's scoreBreakdown [{ key, points, max, note }]
 * @param {{ points, reason }|null} aiAdjustment the AI's judgement adjustment
 */
export function readinessBreakdownLines(components = [], aiBreakdown = [], aiAdjustment = null, isHebrew = true) {
    const ai = new Map((Array.isArray(aiBreakdown) ? aiBreakdown : []).filter((b) => b && b.key).map((b) => [b.key, b]));
    const fmt = (v) => (Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 10) / 10) : '–');
    const lines = (components || []).map((c) => {
        const a = ai.get(c.key);
        const aiPart = a ? ` · AI ${fmt(a.points)}/${fmt(a.max ?? c.max)}${a.note ? ` (${a.note})` : ''}` : (ai.size ? ' · AI –' : '');
        return `${isHebrew ? c.he : c.en} (${isHebrew ? c.detailHe : c.detailEn}): ${isHebrew ? 'מחושב' : 'computed'} ${fmt(c.points)}/${c.max}${aiPart}`;
    });
    // AI criteria the computed score did not have data for
    for (const [key, a] of ai) {
        if (!(components || []).some((c) => c.key === key)) lines.push(`${key}: AI ${fmt(a.points)}/${fmt(a.max)}${a.note ? ` (${a.note})` : ''}`);
    }
    const adj = Number(aiAdjustment?.points);
    if (Number.isFinite(adj) && adj !== 0) {
        lines.push(`${isHebrew ? 'התאמת שיקול דעת של ה-AI' : 'AI judgement adjustment'}: ${adj > 0 ? '+' : ''}${fmt(adj)}${aiAdjustment.reason ? ` — ${aiAdjustment.reason}` : ''}`);
    }
    return lines;
}

/**
 * The scoring rules in words, from the same constants as computeReadinessScore, so the AI judges by exactly
 * the criteria the computed score uses (it gets the rules, not the computed results).
 * @param {number} goalPct the user's spending goal (% of the withdrawal)
 */
export function describeReadinessRubric(goalPct = 75) {
    const T = READINESS_THRESHOLDS;
    return [
        `Score = points earned / points available × 100. Each criterion scores linearly between its zero point and its full-points level (a criterion with no data is left out of both sums):`,
        `  • Crash resilience — 25 pts × (crashes survived / crashes tested)`,
        `  • Monte Carlo success — 25 pts: 0 at ${T.mcZero}%, full at ${T.mcFull}%`,
        `  • Historical rolling backtest (1928–2024, 80/20) — 10 pts: 0 at ${T.histZero}%, full at ${T.histFull}%`,
        `  • Gross withdrawal rate — 15 pts: full at ≤ ${T.swrFull}%, 0 at ≥ ${T.swrZero}%`,
        `  • End-balance buffer — 15 pts: months of desired spending left at the end, full at ${T.bufferMonths} months, 0 at 0`,
        `  • Return margin of safety (assumed return − break-even return) — 10 pts: full at +${T.returnMargin}%, 0 at ≤ 0`,
        `  • Budget deficit years — 10 pts: full with none, 0 when ${Math.round(T.deficitYearsZero * 100)}% of the retirement years are in deficit`,
        `  • Spending goal — 5 pts × (years whose spending is within ${goalPct}% of the withdrawal / all years)`,
        `Bands: ${STRONG_SCORE}–100 strong · 70–${STRONG_SCORE - 1} good with risks · 50–69 fragile · below 50 high risk.`,
    ];
}

/**
 * The scoring criteria now and after retiring one year later, both with the plan's monthly withdrawal kept fixed
 * (the end-balance target dropped, as in findRecommendedRetirementAge): how one year of delay moves each criterion.
 * @returns {{ age, delayedAge, now: object, delayed: object } | null}
 */
export function computeOneYearDelayCriteria(inputs, results, budgetData = null, precomputedNow = null) {
    const startAge = parseFloat(inputs?.retirementStartAge);
    const endAge = parseFloat(inputs?.retirementEndAge);
    if (!Number.isFinite(startAge) || !Number.isFinite(endAge) || startAge + 1 >= endAge) return null;
    const base = { ...applyResolvedWithdrawalTarget(inputs, results?.goalSeekBaseWithdrawal), targetEndBalance: '' };
    const formatCriteria = (c, res) => ({
        crashesSurvived: c.crashSummary ? c.crashSummary.survivedCount : null,
        crashesTotal: c.crashSummary ? c.crashSummary.totalCount : null,
        monteCarloPct: c.monteCarlo?.successRatePct ?? null,
        historicalPct: c.historicalBacktest?.successRate ?? null,
        swrGrossPct: Number.isFinite(c.fireMetrics?.swrGrossPct) ? Math.round(c.fireMetrics.swrGrossPct * 100) / 100 : null,
        bufferMonths: c.endBalanceMonthsOfSpending,
        returnMargin: c.fireMetrics?.returnMarginOfSafety ?? null,
        fundingGap: Math.round(c.fundingGap),
        ranOut: Boolean(res?.ranOutAtAge) || (Number(res?.balanceAtEnd) || 0) <= 0,
        deficitYears: c.budgetSummary?.hasData ? c.budgetSummary.deficitYearsCount : null,
        overGoalYears: c.budgetSummary?.hasData ? c.budgetSummary.ratioOverYearsCount : null,
        budgetYears: c.budgetSummary?.hasData ? c.budgetSummary.yearsCount : null,
    });
    const pick = (candidate) => {
        const res = calculateRetirementProjection(candidate);
        return formatCriteria(computeReadinessCriteria(candidate, res, budgetData), res);
    };
    const canReuseNow = Boolean(precomputedNow) && !(parseFloat(inputs?.targetEndBalance) > 0);
    const delayedAge = Math.round((startAge + 1) * 100) / 100;
    return {
        age: startAge,
        delayedAge,
        now: canReuseNow ? formatCriteria(precomputedNow, results) : pick({ ...base, retirementStartAge: startAge }),
        delayed: pick({ ...base, retirementStartAge: delayedAge }),
    };
}

function shiftYearMap(map, yearsAhead, minSourceYear) {
    if (!map || typeof map !== 'object') return map;
    const out = {};
    for (const [k, v] of Object.entries(map)) {
        const y = parseInt(k, 10);
        if (Number.isFinite(y) && y >= minSourceYear) {
            out[y - yearsAhead] = v;
        }
    }
    return out;
}

function getEventDateYear(d) {
    if (!d) return null;
    if (typeof d === 'object') {
        const y = parseInt(d.year, 10);
        return Number.isFinite(y) && y > 0 ? y : null;
    }
    const m = /^(\d{4})/.exec(String(d).trim());
    return m ? parseInt(m[1], 10) : null;
}

function shiftEventDate(d, yearsAhead) {
    if (!d) return d;
    if (typeof d === 'object') {
        const y = parseInt(d.year, 10);
        if (!Number.isFinite(y)) return d;
        return { ...d, year: y - yearsAhead };
    }
    const m = /^(\d{4})(.*)$/.exec(String(d).trim());
    if (!m) return d;
    const yr = parseInt(m[1], 10);
    return Number.isFinite(yr) ? `${yr - yearsAhead}${m[2]}` : d;
}

function interpolateHistoryValue(history, targetAge, fallbackBalance, field = 'balance') {
    if (!Array.isArray(history) || history.length === 0) return fallbackBalance;
    if (targetAge <= history[0].age) return Number(history[0][field]) || 0;
    const last = history[history.length - 1];
    if (targetAge >= last.age) return Number(last[field]) || 0;
    for (let i = 0; i < history.length - 1; i++) {
        const a0 = Number(history[i].age);
        const a1 = Number(history[i + 1].age);
        if (targetAge >= a0 && targetAge <= a1) {
            const b0 = Number(history[i][field]) || 0;
            const b1 = Number(history[i + 1][field]) || 0;
            if (a1 === a0) return b1;
            const t = (targetAge - a0) / (a1 - a0);
            return b0 + (b1 - b0) * t;
        }
    }
    return fallbackBalance;
}

/**
 * Builds the plan's inputs as they will look `yearsAhead` calendar years from today,
 * assuming the plan unfolds as projected (portfolio at projected nominal balance and accrued gain,
 * year-keyed overrides/events shifted forward). Withdrawals stay exactly as set: fixed shekels, never
 * raised by inflation. Only the budget may grow with it.
 */
export function buildFutureYearPlanInputs(inputs, baseProjection, yearsAhead, nowYear = new Date().getFullYear()) {
    const base = { ...inputs, targetEndBalance: '' };
    if (yearsAhead <= 0) return base;

    const currentAge = parseFloat(inputs?.currentAge) || 0;
    const retStartAge = parseFloat(inputs?.retirementStartAge) || currentAge;
    const retEndAge = parseFloat(inputs?.retirementEndAge) || retStartAge + 1;
    const futureAge = Math.min(retEndAge, Math.round((currentAge + yearsAhead) * 100) / 100);
    const futureBalance = Math.max(0, Math.round(
        interpolateHistoryValue(baseProjection?.history, futureAge, parseFloat(inputs?.currentSavings) || 0)
    ));
    // The gain accrued by then stays taxable when it is withdrawn; it must not turn into tax-free principal
    const futureGain = Math.max(0, Math.round(
        futureBalance - interpolateHistoryValue(baseProjection?.history, futureAge, futureBalance, 'taxBasis')
    ));
    const minSourceYear = nowYear + yearsAhead;

    const shiftedAdditionalIncome = Array.isArray(inputs?.additionalYearlyIncome)
        ? inputs.additionalYearlyIncome
            .map((e) => {
                if (!e) return null;
                const from = parseInt(e.startYear, 10);
                const to = e.endYear ? parseInt(e.endYear, 10) : from;
                if (!Number.isFinite(from) || to < minSourceYear) return null;
                return {
                    ...e,
                    startYear: Math.max(nowYear, from - yearsAhead),
                    endYear: to - yearsAhead,
                };
            })
            .filter(Boolean)
        : inputs?.additionalYearlyIncome;

    const shiftedEvents = Array.isArray(inputs?.lifeEvents)
        ? inputs.lifeEvents
            .map((ev) => {
                if (!ev) return null;
                const startYr = getEventDateYear(ev.startDate);
                const endYr = getEventDateYear(ev.endDate) ?? startYr;
                if (endYr !== null && endYr < minSourceYear) return null;
                return {
                    ...ev,
                    ...(ev.startDate ? { startDate: shiftEventDate(ev.startDate, yearsAhead) } : {}),
                    ...(ev.endDate ? { endDate: shiftEventDate(ev.endDate, yearsAhead) } : {}),
                };
            })
            .filter(Boolean)
        : inputs?.lifeEvents;

    const origSavings = parseFloat(inputs?.currentSavings) || 0;
    const origTaxExempt = parseFloat(inputs?.taxExemptSavings) || 0;
    const scaledTaxExempt = origSavings > 0 && origTaxExempt > 0
        ? Math.min(futureBalance, Math.round(origTaxExempt * (futureBalance / origSavings)))
        : origTaxExempt;

    return {
        ...base,
        currentAge: futureAge,
        currentSavings: futureBalance,
        initialRealGain: futureGain,
        ...(origTaxExempt > 0 ? { taxExemptSavings: scaledTaxExempt } : {}),
        retirementStartAge: Math.max(futureAge, retStartAge),
        yearlyIncomeOverrides: shiftYearMap(inputs?.yearlyIncomeOverrides, yearsAhead, minSourceYear),
        variableRates: shiftYearMap(inputs?.variableRates, yearsAhead, minSourceYear),
        safeVariableRates: shiftYearMap(inputs?.safeVariableRates, yearsAhead, minSourceYear),
        surplusVariableRates: shiftYearMap(inputs?.surplusVariableRates, yearsAhead, minSourceYear),
        additionalYearlyIncome: shiftedAdditionalIncome,
        lifeEvents: shiftedEvents,
    };
}

/**
 * Evaluates the deterministic readiness score (0–100) for every future year from today
 * through `retirementEndAge`, assuming the plan unfolds as projected.
 */
export async function computeYearsAheadReadinessScores(inputs, {
    budgetData = null,
    budgetPreferences = null,
    signal,
    onProgress,
} = {}) {
    const currentAge = parseFloat(inputs?.currentAge);
    const retStartAge = parseFloat(inputs?.retirementStartAge);
    const retEndAge = parseFloat(inputs?.retirementEndAge);
    if (!Number.isFinite(currentAge) || !Number.isFinite(retStartAge) || !Number.isFinite(retEndAge) || retEndAge <= currentAge) {
        return [];
    }

    let baseProjection;
    try {
        baseProjection = calculateRetirementProjection(inputs);
    } catch {
        return [];
    }

    const nowYear = new Date().getFullYear();
    const totalYears = Math.max(1, Math.round(retEndAge - currentAge));
    const rows = [];

    for (let k = 0; k <= totalYears; k++) {
        await yieldToUi();
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

        const futureAge = Math.min(retEndAge, Math.round((currentAge + k) * 100) / 100);
        const year = nowYear + k;
        const projectedBalance = Math.max(0, Math.round(
            k === 0
                ? (parseFloat(inputs?.currentSavings) || 0)
                : interpolateHistoryValue(baseProjection?.history, futureAge, parseFloat(inputs?.currentSavings) || 0)
        ));

        // Final plan year (0 years left): plan reached its end age with positive balance -> 100, else 0
        if (futureAge >= retEndAge - 0.08) {
            const survived = projectedBalance > 0 && !baseProjection?.ranOutAtAge;
            rows.push({
                year,
                age: Math.round(futureAge * 10) / 10,
                yearsAhead: k,
                score: survived ? 100 : 0,
                cap: survived ? 100 : 45,
                projectedBalance,
                endBalance: Math.round(Number(baseProjection?.balanceAtEnd) || projectedBalance),
                ranOutAtAge: baseProjection?.ranOutAtAge ?? null,
                isCurrent: k === 0,
            });
            onProgress?.([...rows]);
            continue;
        }

        const futureInputs = buildFutureYearPlanInputs(inputs, baseProjection, k, nowYear);
        let candidateResults;
        try {
            candidateResults = k === 0 ? baseProjection : calculateRetirementProjection(futureInputs);
        } catch {
            continue;
        }

        const { score, cap } = computeReadinessScore(
            computeReadinessCriteria(futureInputs, candidateResults, budgetData, budgetPreferences, k),
            candidateResults,
        );

        rows.push({
            year,
            age: Math.round(futureAge * 10) / 10,
            yearsAhead: k,
            score,
            cap,
            projectedBalance,
            endBalance: Math.round(Number(candidateResults?.balanceAtEnd) || 0),
            ranOutAtAge: candidateResults?.ranOutAtAge ?? null,
            isCurrent: k === 0,
        });
        onProgress?.([...rows]);
    }

    return rows;
}
