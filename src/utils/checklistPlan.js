/**
 * Checklist action plan: which open items to do first, how the open work spreads over time,
 * and where each category stands. Pure functions, no AI.
 */

// timing: { type: 'before'|'after'|'range'|'age'|'ongoing', value: number, valueTo?: number }
// Returns { status: 'done'|'overdue'|'urgent'|'soon'|'ok'|'ongoing', years } or null when there is no timing.
export function getTimingStatus(timing, inputs, checked) {
    if (!timing) return null;
    const currentAge = parseFloat(inputs?.currentAge) || 30;
    const retAge = parseFloat(inputs?.retirementStartAge) || 67;
    const yearsToRet = retAge - currentAge;

    let yearsUntilDeadline = null; // positive = still time, negative = overdue

    if (timing.type === 'before') {
        // e.g. value: -5 means "5 years before retirement" → deadline = yearsToRet - 5
        yearsUntilDeadline = yearsToRet + timing.value; // value is negative
    } else if (timing.type === 'after') {
        // value: 1 means "do in first year of retirement" → deadline = yearsToRet + value
        yearsUntilDeadline = yearsToRet + timing.value;
    } else if (timing.type === 'range') {
        // value = start (years from ret), valueTo = end (years from ret)
        const startFromNow = yearsToRet + timing.value;
        const endFromNow = yearsToRet + (timing.valueTo ?? 0);
        if (currentAge >= retAge + (timing.valueTo ?? 0)) {
            yearsUntilDeadline = -1; // past the window
        } else if (currentAge < retAge + timing.value) {
            yearsUntilDeadline = startFromNow; // before window
        } else {
            yearsUntilDeadline = endFromNow; // inside window
        }
    } else if (timing.type === 'age') {
        yearsUntilDeadline = timing.value - currentAge;
    } else if (timing.type === 'ongoing') {
        return { status: 'ongoing', years: null };
    }

    if (yearsUntilDeadline === null) return null;
    if (checked) return { status: 'done', years: yearsUntilDeadline };
    if (yearsUntilDeadline < 0) return { status: 'overdue', years: yearsUntilDeadline };
    if (yearsUntilDeadline <= 1) return { status: 'urgent', years: yearsUntilDeadline };
    if (yearsUntilDeadline <= 3) return { status: 'soon', years: yearsUntilDeadline };
    return { status: 'ok', years: yearsUntilDeadline };
}

const PRIORITY_WEIGHT = { critical: 0, high: 1, medium: 2, low: 3 };
// How much the deadline pulls an item forward (lower = sooner)
const TIMING_WEIGHT = { overdue: -2, urgent: -1, soon: 0, ongoing: 1, none: 1, ok: 2 };

/** Time buckets shown on the plan, in display order */
export const PLAN_BUCKETS = ['overdue', 'thisYear', 'soon', 'later', 'ongoing'];

const bucketOf = (status) => {
    if (status === 'overdue') return 'overdue';
    if (status === 'urgent') return 'thisYear';
    if (status === 'soon') return 'soon';
    if (status === 'ok') return 'later';
    return 'ongoing'; // ongoing or no timing: no deadline to count down to
};

/**
 * @param {Array<{key: string, item: object, catId: string, categoryTitle: string}>} entries all active (not dismissed) items
 * @param {Set<string>} checkedKeys keys of items marked done
 * @param {object} inputs calculator inputs (ages)
 * @param {number} [nextCount=5] how many "next steps" to return
 * @param {object} [progress] per-item progress ({ [key]: { inProgress } }), see checklistProgress.js
 */
export function buildActionPlan(entries, checkedKeys, inputs, nextCount = 5, progress = {}) {
    const list = Array.isArray(entries) ? entries : [];
    const isDone = (e) => checkedKeys?.has?.(e.key) ?? false;

    const open = list.filter((e) => !isDone(e)).map((e) => {
        const timing = getTimingStatus(e.item?.timing, inputs, false);
        const status = timing?.status || 'none';
        const priority = PRIORITY_WEIGHT[e.item?.priority] != null ? e.item.priority : 'medium';
        return {
            ...e,
            priority,
            status,
            years: timing?.years ?? null,
            bucket: bucketOf(status),
            inProgress: Boolean(progress?.[e.key]?.inProgress),
            score: PRIORITY_WEIGHT[priority] + TIMING_WEIGHT[status],
        };
    });

    // Lowest score first; on a tie the nearer deadline, then the higher priority
    const byUrgency = (a, b) =>
        a.score - b.score
        || (a.years ?? Infinity) - (b.years ?? Infinity)
        || PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];

    const sortedOpen = [...open].sort(byUrgency);

    const buckets = Object.fromEntries(PLAN_BUCKETS.map((id) => [id, { id, items: [], critical: 0 }]));
    for (const e of sortedOpen) {
        const b = buckets[e.bucket];
        b.items.push(e);
        if (e.priority === 'critical') b.critical++;
    }

    const catMap = new Map();
    for (const e of list) {
        if (!catMap.has(e.catId)) catMap.set(e.catId, { catId: e.catId, title: e.categoryTitle, total: 0, done: 0, criticalOpen: 0, overdueOpen: 0 });
        const c = catMap.get(e.catId);
        c.total++;
        if (isDone(e)) c.done++;
        else {
            if (e.item?.priority === 'critical') c.criticalOpen++;
            if (getTimingStatus(e.item?.timing, inputs, false)?.status === 'overdue') c.overdueOpen++;
        }
    }
    // Categories that need attention first: open critical items, then the lowest share done
    const categories = [...catMap.values()].sort((a, b) =>
        b.criticalOpen - a.criticalOpen
        || (a.done / Math.max(1, a.total)) - (b.done / Math.max(1, b.total))
    );

    const done = list.length - open.length;
    return {
        total: list.length,
        done,
        open: open.length,
        inProgress: open.filter((e) => e.inProgress).length,
        pctDone: list.length > 0 ? Math.round((done / list.length) * 100) : 0,
        nextSteps: sortedOpen.slice(0, nextCount),
        buckets,
        categories,
    };
}
