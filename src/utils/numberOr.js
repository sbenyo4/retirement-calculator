/** The entered number, including a real 0; the default only when nothing valid was entered */
export function numberOr(value, fallback) {
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : fallback;
}
