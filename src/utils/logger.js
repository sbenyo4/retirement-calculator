// Only fixed categories reach the production console. Never include payloads,
// provider responses, error messages or user identifiers.
const isProd = import.meta.env.PROD;
const noop = () => {};
const printError = console.error.bind(console);
const failures = new Map();
const categories = new Set(['database', 'render', 'chunk', 'promise', 'runtime', 'worker']);

export function reportFailure(category, error) {
    const key = categories.has(category) ? category : 'runtime';
    const count = (failures.get(key) ?? 0) + 1;
    failures.set(key, count);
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
