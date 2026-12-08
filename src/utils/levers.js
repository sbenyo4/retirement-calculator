import { calculateRetirementProjection } from './calculator';
import { EVENT_TYPES, WITHDRAWAL_STRATEGIES } from '../constants';

/**
 * "Levers": single changes that could raise the end balance without moving the retirement age.
 * Each lever re-runs the projection engine with one change and reports the difference in the
 * end balance (today's money, like the rest of the app) and in the age the money runs out.
 */

export const DEFAULT_LEVER_SETTINGS = {
    expenseCut: 500,          // ₪/month less spending in retirement
    extraContribution: 1000,  // ₪/month more saving until retirement
    workIncome: 3000,         // ₪/month from part-time work in retirement
    workYears: 5,             // ... for the first N years of retirement
    returnBoost: 0.3,         // % per year more return (cheaper fees / another track)
};

// Unit used to compare the monthly-money levers with each other
export const PER_UNIT_AMOUNT = 1000;

// Strategies where the portfolio draw is set by the strategy rule, not by the spending target
const PORTFOLIO_DEFINED = new Set([
    WITHDRAWAL_STRATEGIES.FOUR_PERCENT,
    WITHDRAWAL_STRATEGIES.PERCENTAGE,
    WITHDRAWAL_STRATEGIES.INTEREST_ONLY,
    WITHDRAWAL_STRATEGIES.VPW,
    WITHDRAWAL_STRATEGIES.CAPE,
].filter(Boolean));

const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
};

const shiftRateMap = (map, delta) => {
    if (!map || typeof map !== 'object') return map;
    const out = {};
    for (const [year, rate] of Object.entries(map)) {
        const parsed = parseFloat(rate);
        out[year] = Number.isFinite(parsed) ? +(parsed + delta).toFixed(4) : rate;
    }
    return out;
};

// ── Single-change input transforms ─────────────────────────────────────────────

export function withLowerSpending(inputs, amount) {
    const overrides = {};
    for (const [year, value] of Object.entries(inputs.yearlyIncomeOverrides || {})) {
        overrides[year] = Math.max(0, num(value) - amount);
    }
    return {
        ...inputs,
        monthlyNetIncomeDesired: Math.max(0, num(inputs.monthlyNetIncomeDesired) - amount),
        yearlyIncomeOverrides: overrides,
    };
}

export function withExtraContribution(inputs, amount) {
    return { ...inputs, monthlyContribution: num(inputs.monthlyContribution) + amount };
}

export function withRetirementWork(inputs, monthlyAmount, years, retirementStartYear) {
    return {
        ...inputs,
        additionalYearlyIncome: [
            ...(Array.isArray(inputs.additionalYearlyIncome) ? inputs.additionalYearlyIncome : []),
            {
                id: 'lever-retirement-work',
                startYear: retirementStartYear,
                endYear: retirementStartYear + Math.max(1, Math.round(years)) - 1,
                monthlyAmount,
                enabled: true,
            },
        ],
    };
}

/** Higher market return: the general rate, the surplus-bucket rate and their per-year maps. The safe bucket is untouched. */
export function withHigherReturn(inputs, delta) {
    const next = {
        ...inputs,
        annualReturnRate: num(inputs.annualReturnRate) + delta,
        variableRates: shiftRateMap(inputs.variableRates, delta),
        surplusVariableRates: shiftRateMap(inputs.surplusVariableRates, delta),
    };
    if (inputs.enableBuckets) next.bucketSurplusRate = num(inputs.bucketSurplusRate) + delta;
    return next;
}

export function withoutLifeEvent(inputs, eventId) {
    return {
        ...inputs,
        lifeEvents: (inputs.lifeEvents || []).map(e => (e.id === eventId ? { ...e, enabled: false } : e)),
    };
}

// ── Evaluation ────────────────────────────────────────────────────────────────

const PROBE_OPTIONS = { skipNI: true, skipRequiredCapitalSearch: true };

function runProjection(inputs) {
    const res = calculateRetirementProjection(inputs, null, PROBE_OPTIONS);
    return {
        end: res?.balanceAtEnd ?? 0,
        ranOutAtAge: res?.ranOutAtAge ?? null,
    };
}

/** Life events whose removal could raise the end balance: enabled one-time and recurring expenses. */
export function expenseLifeEvents(inputs) {
    return (inputs.lifeEvents || []).filter(e => {
        if (e.enabled === false) return false;
        if (e.type === EVENT_TYPES.ONE_TIME_EXPENSE) return num(e.amount) > 0;
        if (e.type === EVENT_TYPES.EXPENSE_CHANGE) return num(e.monthlyChange ?? e.amount) > 0;
        return false;
    });
}

/**
 * @param {object} inputs  the same inputs the results screen uses
 * @param {object} settings lever amounts (see DEFAULT_LEVER_SETTINGS)
 * @param {object} ctx { yearsToRetirement, retirementStartYear }
 * @returns {{ base, rows, perUnit, spendingHasNoEffect }}
 *   rows: [{ id, kind, end, delta, ranOutAtAge, event? }] sorted by delta (largest first)
 *   perUnit: the same ₪1,000/month applied to spending, saving and retirement work
 */
export function evaluateLevers(inputs, settings, { yearsToRetirement, retirementStartYear }) {
    const s = { ...DEFAULT_LEVER_SETTINGS, ...settings };
    const base = runProjection(inputs);
    const measure = (changed) => {
        const r = runProjection(changed);
        return { end: r.end, delta: r.end - base.end, ranOutAtAge: r.ranOutAtAge };
    };

    const canContribute = yearsToRetirement > 0;
    const hasRetirementYear = Number.isFinite(retirementStartYear);
    const spendingHasNoEffect = PORTFOLIO_DEFINED.has(inputs.withdrawalStrategy);

    // The adjustable levers are always listed (even at 0) so their amount stays editable
    const rows = [];
    rows.push({ id: 'expense', kind: 'expense', ...measure(withLowerSpending(inputs, Math.max(0, s.expenseCut))) });
    if (canContribute) rows.push({ id: 'contribution', kind: 'contribution', ...measure(withExtraContribution(inputs, Math.max(0, s.extraContribution))) });
    if (hasRetirementYear) {
        rows.push({ id: 'work', kind: 'work', ...measure(withRetirementWork(inputs, Math.max(0, s.workIncome), Math.max(1, s.workYears), retirementStartYear)) });
    }
    rows.push({ id: 'return', kind: 'return', ...measure(withHigherReturn(inputs, s.returnBoost)) });
    for (const event of expenseLifeEvents(inputs)) {
        rows.push({ id: `event:${event.id}`, kind: 'event', event, ...measure(withoutLifeEvent(inputs, event.id)) });
    }
    rows.sort((a, b) => b.delta - a.delta);

    const perUnit = [
        { id: 'expense', ...measure(withLowerSpending(inputs, PER_UNIT_AMOUNT)) },
        canContribute ? { id: 'contribution', ...measure(withExtraContribution(inputs, PER_UNIT_AMOUNT)) } : null,
        hasRetirementYear
            ? { id: 'work', ...measure(withRetirementWork(inputs, PER_UNIT_AMOUNT, Math.max(1, s.workYears), retirementStartYear)) }
            : null,
    ].filter(Boolean).sort((a, b) => b.delta - a.delta);

    return { base, rows, perUnit, spendingHasNoEffect };
}
