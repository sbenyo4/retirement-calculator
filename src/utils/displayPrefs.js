import { useSyncExternalStore } from 'react';

/**
 * Display preferences shared across screens (saved on this device):
 * - valueView: 'account' (amounts as the account will show them) | 'today' (today's purchasing power)
 * - budgetInflation: expenses grown by inflation to each year (the budget screen's inflation switch)
 * A change in one screen updates every screen that reads it.
 */
const KEYS = {
    valueView: 'rc.valueView',
    budgetInflation: 'rc.budgetInflation',
};
const DEFAULTS = { valueView: 'account', budgetInflation: false };
const EVENT = 'rc:display-prefs';

function read(name) {
    try {
        const raw = localStorage.getItem(KEYS[name]);
        if (name === 'valueView') return raw === 'today' ? 'today' : 'account';
        if (name === 'budgetInflation') return raw === '1';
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
