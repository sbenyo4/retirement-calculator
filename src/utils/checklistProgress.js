/**
 * Per-item progress for the checklist, next to the existing "done" set:
 *   { inProgress?: boolean, doneAt?: 'YYYY-MM-DD', repeatMonths?: number }
 * Recurring items (repeatMonths > 0) are "in progress" by default; marking one done records the date,
 * and once the interval has passed it comes back as "in progress".
 *
 * Saved as an array ({ key, ...progress }) so a removed entry is really removed: the checklist document
 * is written with merge, which would keep stale keys of a nested map.
 */

export const REPEAT_OPTIONS = [1, 3, 6, 12, 24];

const pad = (n) => String(n).padStart(2, '0');

/** Local date as YYYY-MM-DD */
export function toDateStr(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDateStr(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
}

/** Adds whole months, clamping the day to the target month's length (31 Jan + 1 month = 28/29 Feb) */
export function addMonthsStr(dateStr, months) {
    const p = parseDateStr(dateStr);
    if (!p) return null;
    const first = new Date(p.y, p.m - 1 + months, 1);
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    first.setDate(Math.min(p.d, lastDay));
    return toDateStr(first);
}

/** When a done recurring item comes back, or null */
export function nextDueDate(progress) {
    return progress?.repeatMonths > 0 && progress?.doneAt ? addMonthsStr(progress.doneAt, progress.repeatMonths) : null;
}

/** Displays YYYY-MM-DD as a local short date */
export function formatDateStr(dateStr, language) {
    const p = parseDateStr(dateStr);
    if (!p) return '';
    return new Date(p.y, p.m - 1, p.d).toLocaleDateString(language === 'he' ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'numeric', year: 'numeric' });
}

/** Repeat interval label: "כל חודש" / "כל 6 חודשים" / "כל שנה" ... */
export function repeatLabel(months, language) {
    const he = language === 'he';
    if (months === 12) return he ? 'כל שנה' : 'Every year';
    if (months === 24) return he ? 'כל שנתיים' : 'Every 2 years';
    if (months === 1) return he ? 'כל חודש' : 'Every month';
    return he ? `כל ${months} חודשים` : `Every ${months} months`;
}

export function progressFromArray(arr) {
    const out = {};
    if (!Array.isArray(arr)) return out;
    for (const e of arr) {
        if (!e || typeof e.key !== 'string') continue;
        const { key, ...rest } = e;
        out[key] = rest;
    }
    return out;
}

export function progressToArray(map) {
    return Object.entries(map || {})
        .map(([key, p]) => ({ key, ...clean(p) }))
        .filter((e) => Object.keys(e).length > 1);
}

function clean(p) {
    const out = {};
    if (p?.inProgress) out.inProgress = true;
    if (p?.doneAt) out.doneAt = p.doneAt;
    if (p?.repeatMonths > 0) out.repeatMonths = p.repeatMonths;
    return out;
}

function withEntry(map, key, entry) {
    const next = { ...map };
    const c = clean(entry);
    if (Object.keys(c).length) next[key] = c;
    else delete next[key];
    return next;
}

/** Done ↔ open. Done records today's date; un-doing a recurring item puts it back in progress. */
export function applyToggleDone(checked, progress, key, today = toDateStr()) {
    const nextChecked = new Set(checked);
    const p = progress?.[key] || {};
    if (nextChecked.has(key)) {
        nextChecked.delete(key);
        return { checked: nextChecked, progress: withEntry(progress, key, { ...p, doneAt: null, inProgress: p.repeatMonths > 0 }) };
    }
    nextChecked.add(key);
    return { checked: nextChecked, progress: withEntry(progress, key, { ...p, doneAt: today, inProgress: false }) };
}

/** Open ↔ in progress. A done item that is set in progress is re-opened. */
export function applyToggleInProgress(checked, progress, key) {
    const nextChecked = new Set(checked);
    const p = progress?.[key] || {};
    if (nextChecked.has(key)) {
        nextChecked.delete(key);
        return { checked: nextChecked, progress: withEntry(progress, key, { ...p, doneAt: null, inProgress: true }) };
    }
    return { checked: nextChecked, progress: withEntry(progress, key, { ...p, inProgress: !p.inProgress }) };
}

/** Sets or clears the repeat interval. A new recurring item that is not done starts in progress. */
export function applySetRepeat(checked, progress, key, months) {
    const p = progress?.[key] || {};
    const repeatMonths = months > 0 ? months : null;
    const inProgress = repeatMonths && !checked.has(key) ? true : p.inProgress;
    return { checked: new Set(checked), progress: withEntry(progress, key, { ...p, repeatMonths, inProgress }) };
}

/** Recurring items whose interval has passed come back as "in progress". */
export function expireRecurring(checked, progress, today = toDateStr()) {
    let changed = false;
    const nextChecked = new Set(checked);
    let nextProgress = progress;
    for (const [key, p] of Object.entries(progress || {})) {
        const due = nextDueDate(p);
        if (!due || !nextChecked.has(key) || due > today) continue;
        nextChecked.delete(key);
        nextProgress = withEntry(nextProgress, key, { ...p, inProgress: true });
        changed = true;
    }
    return { checked: nextChecked, progress: nextProgress, changed };
}
