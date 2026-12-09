import { useSyncExternalStore } from 'react';

/**
 * Display preferences shared across screens (saved on this device):
 * - valueView: 'account' (amounts as the account will show them) | 'today' (today's purchasing power)
 * - budgetInflation: expenses grown by inflation to each year (the budget screen's inflation switch)
 * - budgetTargetPct: spending goal, as a % of the monthly withdrawal (default 75); also kept in the user's
 *   settings so it follows the user to other devices (see useBudgetTargetPct)
 * A change in one screen updates every screen that reads it.
 */
const KEYS = {
    valueView: 'rc.valueView',
    budgetInflation: 'rc.budgetInflation',
    budgetTargetPct: 'rc.budgetTargetPct',
};
export const DEFAULT_BUDGET_TARGET_PCT = 75;
/** A spending goal between 1% and 100% of the withdrawal, whole or with one decimal */
export function clampBudgetTargetPct(value) {
    const n = parseFloat(value);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_BUDGET_TARGET_PCT;
    return Math.round(Math.min(100, Math.max(1, n)) * 10) / 10;
}
const DEFAULTS = { valueView: 'account', budgetInflation: false, budgetTargetPct: DEFAULT_BUDGET_TARGET_PCT };
const EVENT = 'rc:display-prefs';

function read(name) {
    try {
        const raw = localStorage.getItem(KEYS[name]);
        if (name === 'valueView') return raw === 'today' ? 'today' : 'account';
        if (name === 'budgetInflation') return raw === '1';
        if (name === 'budgetTargetPct') return raw == null || raw === '' ? DEFAULT_BUDGET_TARGET_PCT : clampBudgetTargetPct(raw);
    } catch { /* storage unavailable */ }
    return DEFAULTS[name];
}

// Cache so useSyncExternalStore gets a stable snapshot (and works where storage is mocked)
const cache = {};
export function getDisplayPref(name) {
    if (!(name in cache)) cache[name] = read(name);
    return cache[name];
}

export function setDisplayPref(name, value) {
    cache[name] = value;
    try {
        localStorage.setItem(KEYS[name], name === 'budgetInflation' ? (value ? '1' : '0') : String(value));
    } catch { /* storage unavailable */ }
    window.dispatchEvent(new CustomEvent(EVENT, { detail: { name, value } }));
}

function subscribe(callback) {
    window.addEventListener(EVENT, callback);
    return () => window.removeEventListener(EVENT, callback);
}

/** [value, setValue] for a shared display preference */
export function useDisplayPref(name) {
    const value = useSyncExternalStore(subscribe, () => getDisplayPref(name), () => DEFAULTS[name]);
    return [value, (v) => setDisplayPref(name, typeof v === 'function' ? v(getDisplayPref(name)) : v)];
}

/** The spending goal as a ratio of the withdrawal (0.75), for code outside React */
export function getBudgetTargetRatio() {
    return clampBudgetTargetPct(getDisplayPref('budgetTargetPct')) / 100;
}
