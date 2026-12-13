// Only fixed categories reach the production console. Never include payloads,
// provider responses, error messages or user identifiers.
const isProd = import.meta.env.PROD;
const noop = () => {};
const printError = console.error.bind(console);
const categories = new Set(['database', 'render', 'chunk', 'promise', 'runtime', 'worker']);
const storageKey = 'calculator:diagnostics:v1';
const listeners = new Set();

function restore() {
    try {
        const stored = JSON.parse(sessionStorage.getItem(storageKey));
        // Rebuild from allowed fields only, even if storage was modified externally.
        return [...categories].flatMap(key => {
            const row = stored?.[key];
            return Number.isSafeInteger(row?.count) && row.count > 0 &&
                Number.isSafeInteger(row.last) && row.last > 0 && row.last <= Date.now()
                ? [{ key, count: row.count, last: row.last }] : [];
        }).sort((a, b) => b.last - a.last);
    } catch { return []; }
}

let failures = restore();
export const getFailures = () => failures;
export function subscribeFailures(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function update(rows) {
    failures = rows;
    try {
        if (rows.length) {
            const data = Object.fromEntries(rows.map(({ key, count, last }) => [key, { count, last }]));
            sessionStorage.setItem(storageKey, JSON.stringify(data));
        } else sessionStorage.removeItem(storageKey);
    } catch { /* Storage is optional. Keep diagnostics in memory if blocked. */ }
    listeners.forEach(listener => listener());
}

export const clearFailures = () => update([]);

export function reportFailure(category, error) {
    const key = categories.has(category) ? category : 'runtime';
    const count = (failures.find(row => row.key === key)?.count ?? 0) + 1;
    update([{ key, count, last: Date.now() }, ...failures.filter(row => row.key !== key)]);
    const label = `[calculator] ${key} #${count}`;
    if (isProd) printError(label);
    else printError(label, error);
}

export const logger = {
    log:   isProd ? noop : console.log.bind(console),
    info:  isProd ? noop : console.info.bind(console),
    warn:  isProd ? noop : console.warn.bind(console),
    debug: isProd ? noop : console.debug.bind(console),
};
