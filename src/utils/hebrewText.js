/**
 * Cleans AI text meant to be Hebrew: language models sometimes slip into a letter from another script —
 * usually Arabic, e.g. "و" (waw) instead of the Hebrew "ו". Arabic letters/marks are mapped to their Hebrew
 * or common equivalent where there is one, and removed otherwise.
 */

// Arabic characters with a clear equivalent
const MAP = {
    '\u0648': 'ו', // و waw
    '\uFEED': 'ו', // ﻭ waw (isolated form)
    '\uFEEE': 'ו', // ﻮ waw (final form)
    '\u060C': ',', // ، comma
    '\u061B': ';', // ؛ semicolon
    '\u061F': '?', // ؟ question mark
    '\u066A': '%', // ٪ percent
    '\u066B': '.', // ٫ decimal separator
    '\u066C': ',', // ٬ thousands separator
};
// Arabic-Indic digits → 0-9
for (let d = 0; d <= 9; d++) {
    MAP[String.fromCharCode(0x0660 + d)] = String(d);
    MAP[String.fromCharCode(0x06F0 + d)] = String(d);
}

// Arabic, Arabic Supplement, Arabic Extended-A, Arabic presentation forms A and B
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/g;

/** One string: map or drop stray Arabic characters (Hebrew text only) */
export function cleanHebrewText(text) {
    if (typeof text !== 'string' || !ARABIC.test(text)) {
        ARABIC.lastIndex = 0;
        return text;
    }
    ARABIC.lastIndex = 0;
    return text
        .replace(ARABIC, (ch) => MAP[ch] ?? '')
        .replace(/ {2,}/g, ' ');
}

/** Every string in an AI response object (arrays and nested objects too) */
export function cleanHebrewDeep(value) {
    if (typeof value === 'string') return cleanHebrewText(value);
    if (Array.isArray(value)) return value.map(cleanHebrewDeep);
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = cleanHebrewDeep(v);
        return out;
    }
    return value;
}
