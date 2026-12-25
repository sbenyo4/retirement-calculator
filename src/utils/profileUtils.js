
import { DEFAULT_INPUTS } from '../constants';
import { calculateAgeFromDate } from './dateUtils';

function normalizeReminderDate(reminderDate, fallbackYear, fallbackMonth) {
    if (typeof reminderDate === 'string') {
        const isoMatch = reminderDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (isoMatch) return reminderDate;
    }

    return `${String(fallbackYear).padStart(4, '0')}-${String(fallbackMonth).padStart(2, '0')}-01`;
}

export const normalizeInputs = (data) => {
    // 1. Start with a clean object based ONLY on allowed keys in DEFAULT_INPUTS
    // This removes "ghost" fields and treats null as undefined (forcing default)
    const normalized = {};
    Object.keys(DEFAULT_INPUTS).forEach(key => {
        normalized[key] = (data[key] !== undefined && data[key] !== null) ? data[key] : DEFAULT_INPUTS[key];
    });

    // 2. Birthdate standardization (Handle both birthDate and birthdate)
    if (!normalized.birthdate && (data.birthDate || data.birthdate)) {
        normalized.birthdate = data.birthDate || data.birthdate;
    }

    // 3. Recalculate age if manualAge is NOT explicitly enabled and birthdate exists
    if (!normalized.manualAge && normalized.birthdate) {
        const newAge = calculateAgeFromDate(normalized.birthdate);
        if (newAge !== null) {
            normalized.currentAge = newAge.toFixed(2);
        }
    }

    // 4. Ensure numeric fields are numbers (not strings from Inputs)
    const numericFields = [
        'currentSavings', 'taxExemptSavings', 'initialRealGain', 'monthlyContribution', 'monthlyNetIncomeDesired',
        'annualReturnRate', 'taxRate', 'retirementStartAge',
        'retirementEndAge', 'currentAge',
        'bucketSafeRate', 'bucketSurplusRate', 'withdrawalPercentage',
        'inflationRate', 'contributionYears', 'targetEndBalance'
    ];

    numericFields.forEach(field => {
        if (normalized[field] !== undefined && normalized[field] !== null && normalized[field] !== '') {
            const val = parseFloat(normalized[field]);
            normalized[field] = isNaN(val) ? 0 : val;
        } else if (normalized[field] === '' && field !== 'targetEndBalance') {
            // Default to 0 for required numeric fields, but NOT for targetEndBalance (which can be empty)
            normalized[field] = 0;
        }
    });

    // Optional custom Safe Bucket amount: null means auto/full required capital
    if (normalized.bucketSafeAmount === '' || normalized.bucketSafeAmount === undefined || normalized.bucketSafeAmount === null) {
        normalized.bucketSafeAmount = null;
    } else {
        const parsedSafeAmount = parseFloat(normalized.bucketSafeAmount);
        normalized.bucketSafeAmount = isNaN(parsedSafeAmount) ? null : Math.max(0, parsedSafeAmount);
    }

    // Safe bucket draw order mode: 'weak' (default), 'negative', 'drawdown', or 'first'
    if (!['weak', 'negative', 'drawdown', 'first'].includes(normalized.bucketSafeDrawMode)) {
        normalized.bucketSafeDrawMode = 'weak';
    }
    if (!['chronological', 'weakest'].includes(normalized.bucketSafeWeakOrder)) {
        normalized.bucketSafeWeakOrder = 'chronological';
    }
    normalized.bucketSafeRefill = Boolean(normalized.bucketSafeRefill);
    normalized.bucketSafeRefillTaxable = normalized.bucketSafeRefillTaxable !== false;
    // Removed switch, still present in saved profiles: pension is always counted from its start age
    delete normalized.includePensionInProjection;
    normalized.initialRealGain = Math.max(0, Number(normalized.initialRealGain) || 0);
    normalized.initialRealGainFromHistory = data.initialRealGainFromHistory !== undefined && data.initialRealGainFromHistory !== null
        ? Boolean(data.initialRealGainFromHistory)
        : normalized.initialRealGain === 0;

    // 5. Normalize and Prune nested rate objects
    const rateMappings = {
        'variableRates': 'annualReturnRate',
        'safeVariableRates': 'bucketSafeRate',
        'surplusVariableRates': 'bucketSurplusRate'
    };

    Object.entries(rateMappings).forEach(([objKey, baseKey]) => {
        const baseRate = parseFloat(normalized[baseKey]) || 0;
        const rateObj = normalized[objKey];

        if (rateObj && typeof rateObj === 'object' && Object.keys(rateObj).length > 0) {
            const normalizedObj = {};
            let hasSignificantDifference = false;

            Object.entries(rateObj).forEach(([year, val]) => {
                const numVal = parseFloat(val);
                const finalVal = isNaN(numVal) ? 0 : numVal;
                
                if (Math.abs(finalVal - baseRate) > 0.001) {
                    normalizedObj[year] = finalVal;
                    hasSignificantDifference = true;
                }
            });

            normalized[objKey] = hasSignificantDifference ? normalizedObj : {};
        } else {
            normalized[objKey] = {};
        }
    });

    // 6. Normalize Life Events (Structure, Types, and Deterministic Order)
    if (Array.isArray(normalized.lifeEvents)) {
        normalized.lifeEvents = normalized.lifeEvents.map(event => {
            const startMonth = parseInt(event.startDate?.month) || 1;
            const startYear = parseInt(event.startDate?.year) || 2024;
            const normalizedEvent = {
                id: String(event.id),
                description: event.description || '',
                type: event.type || 'oneTimeExpense',
                enabled: event.enabled !== false, // default true
                // Explicitly preserve both fields, defaulting to null if missing/empty
                amount: (event.amount !== undefined && event.amount !== null && event.amount !== '') ? parseFloat(event.amount) : null,
                monthlyChange: (event.monthlyChange !== undefined && event.monthlyChange !== null && event.monthlyChange !== '') ? parseFloat(event.monthlyChange) : null,
                duration: (event.duration !== undefined && event.duration !== null) ? parseInt(event.duration) : 1,
                linkedTo: event.linkedTo || null, // UI uses null for unlinked
                startDate: {
                    month: startMonth,
                    year: startYear
                },
                // Explicitly include endDate as null if missing to match deepEqual key counts
                endDate: null,
                // Life-event reminders are derived from the event date but persisted as a normal reminder object
                reminder: event.reminder
                    ? {
                        date: normalizeReminderDate(event.reminder.date, startYear, startMonth),
                        text: event.reminder.text || ''
                    }
                    : null
            };

            if (event.endDate && event.endDate.year) {
                normalizedEvent.endDate = {
                    month: parseInt(event.endDate.month) || 12,
                    year: parseInt(event.endDate.year) || 2024
                };
            }

            return normalizedEvent;
        }).sort((a, b) => a.id.localeCompare(b.id)); // Deterministic order for deepEqual
    } else {
        normalized.lifeEvents = [];
    }

    // 7. Normalize Additional Yearly Income
    if (Array.isArray(normalized.additionalYearlyIncome)) {
        normalized.additionalYearlyIncome = normalized.additionalYearlyIncome
            .filter(e => e && e.id)
            .map(e => ({
                id: String(e.id),
                description: typeof e.description === 'string' ? e.description : '',
                startYear: parseInt(e.startYear) || new Date().getFullYear(),
                endYear: e.endYear ? parseInt(e.endYear) : null,
                monthlyAmount: parseFloat(e.monthlyAmount) || 0,
                enabled: e.enabled !== false
            }))
            .filter(e => e.monthlyAmount > 0)
            .sort((a, b) => a.startYear - b.startYear);
    } else {
        normalized.additionalYearlyIncome = [];
    }

    // 8. Normalize yearly income overrides.
    // Only keep years with a positive value that differs from the base income.
    if (normalized.yearlyIncomeOverrides && typeof normalized.yearlyIncomeOverrides === 'object') {
        const baseIncome = parseFloat(normalized.monthlyNetIncomeDesired) || 0;
        const yearlyIncomeOverrides = {};
        Object.entries(normalized.yearlyIncomeOverrides).forEach(([year, amount]) => {
            const parsedYear = parseInt(year);
            const parsedAmount = parseFloat(amount);
            if (
                parsedYear > 0 &&
                !isNaN(parsedAmount) &&
                parsedAmount > 0 &&
                Math.abs(parsedAmount - baseIncome) > 0.001
            ) {
                yearlyIncomeOverrides[parsedYear] = parsedAmount;
            }
        });
        normalized.yearlyIncomeOverrides = yearlyIncomeOverrides;
    } else {
        normalized.yearlyIncomeOverrides = {};
    }

    // 9. Switched-off per-year income (restorable from the income field): keep positive per-year amounts.
    const parked = {};
    if (normalized.yearlyIncomeOverridesParked && typeof normalized.yearlyIncomeOverridesParked === 'object') {
        Object.entries(normalized.yearlyIncomeOverridesParked).forEach(([year, amount]) => {
            const parsedYear = parseInt(year);
            const parsedAmount = parseFloat(amount);
            if (parsedYear > 0 && !isNaN(parsedAmount) && parsedAmount > 0) parked[parsedYear] = parsedAmount;
        });
    }
    normalized.yearlyIncomeOverridesParked = parked;

    return normalized;
};

// Global-pension fields live in a separate document, not the profile snapshot —
// exclude them from change diffs so they never appear as profile edits.
const HISTORY_DIFF_IGNORE_KEYS = new Set([
    'pensionInterestRate',
    'pensionRateStartAge',
    'pensionMaslekaSummary',
    'pensionAIInsight',
    'pensionOfficialRetirementAge',
    'pensionManagerInsuranceAge',
    'includePensionInProjection', // removed switch, kept in old saved profiles
]);

/**
 * Numeric input fields exposed in the history "trend" chart. `key` matches the
 * field in the normalized inputs snapshot; `labelKey` resolves via translations.
 */
export const HISTORY_TRACKED_FIELDS = [
    { key: 'currentSavings', labelKey: 'currentSavings' },
    { key: 'monthlyContribution', labelKey: 'monthlyContribution' },
    { key: 'monthlyNetIncomeDesired', labelKey: 'monthlyIncome' },
    { key: 'annualReturnRate', labelKey: 'annualReturnRate' },
    { key: 'taxRate', labelKey: 'taxRate' },
    { key: 'retirementStartAge', labelKey: 'retirementAge' },
    { key: 'retirementEndAge', labelKey: 'endAge' },
    { key: 'inflationRate', labelKey: 'inflationRate' },
];

const isPlainObjectOrArray = (v) => v !== null && typeof v === 'object';

/**
 * Structured diff between two normalized profile snapshots.
 * Returns an array of changes:
 *   scalar change → { field, from, to }
 *   nested (object/array) change → { field, nested: true }
 * Numeric values are compared with a small tolerance to avoid float-noise entries.
 */
export const diffProfileData = (prev, next) => {
    const a = prev || {};
    const b = next || {};
    const changes = [];
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);

    keys.forEach((key) => {
        if (HISTORY_DIFF_IGNORE_KEYS.has(key)) return;

        const v1 = a[key];
        const v2 = b[key];

        if (isPlainObjectOrArray(v1) || isPlainObjectOrArray(v2)) {
            if (JSON.stringify(v1 ?? null) !== JSON.stringify(v2 ?? null)) {
                changes.push({ field: key, nested: true });
            }
            return;
        }

        const isStrictNumeric = (v) =>
            (typeof v === 'number' && Number.isFinite(v)) ||
            (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));

        const bothNumeric = isStrictNumeric(v1) && isStrictNumeric(v2);
        const n1 = bothNumeric ? Number(v1) : NaN;
        const n2 = bothNumeric ? Number(v2) : NaN;

        const equal = bothNumeric
            ? Math.abs(n1 - n2) < 0.0001
            : (v1 ?? null) === (v2 ?? null);

        if (!equal) {
            changes.push({ field: key, from: v1 ?? null, to: v2 ?? null });
        }
    });

    return changes;
};

export const getDetailedDiff = (obj1, obj2) => {
    if (!obj1 || !obj2) return ['One object is missing'];
    const diffs = [];
    const allKeys = new Set([...Object.keys(obj1), ...Object.keys(obj2)]);

    allKeys.forEach(key => {
        const val1 = obj1[key];
        const val2 = obj2[key];
        
        if (typeof val1 !== typeof val2) {
            diffs.push(`${key}: Type mismatch (${typeof val1} vs ${typeof val2}). Values: [${String(val1)}] vs [${String(val2)}]`);
        } else if (val1 === null || val2 === null) {
            if (val1 !== val2) {
                diffs.push(`${key}: Null mismatch. Values: [${val1}] vs [${val2}]`);
            }
        } else if (Array.isArray(val1) && Array.isArray(val2)) {
            if (val1.length !== val2.length) {
                diffs.push(`${key}: Array length mismatch (${val1.length} vs ${val2.length})`);
            } else if (JSON.stringify(val1) !== JSON.stringify(val2)) {
                diffs.push(`${key}: Array content mismatch`);
            }
        } else if (typeof val1 === 'object') {
            if (JSON.stringify(val1) !== JSON.stringify(val2)) {
                diffs.push(`${key}: Object mismatch. Current: ${JSON.stringify(val1)} vs DB: ${JSON.stringify(val2)}`);
            }
        } else if (val1 !== val2) {
            // Check for strict numeric equality to avoid float precision issues (0.0001)
            // without treating date strings like "1980-05-15" and "1980-11-20" as equal (1980 === 1980)
            const isStrictNumeric = (v) =>
                (typeof v === 'number' && Number.isFinite(v)) ||
                (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
            if (isStrictNumeric(val1) && isStrictNumeric(val2)) {
                const num1 = Number(val1);
                const num2 = Number(val2);
                if (Math.abs(num1 - num2) > 0.0001) {
                    diffs.push(`${key}: Numeric mismatch (${num1} vs ${num2})`);
                }
            } else {
                diffs.push(`${key}: Value mismatch ('${val1}' vs '${val2}')`);
            }
        }
    });
    return diffs;
};

/**
 * Estimate the accumulated real (CPI-adjusted) investment gain already present in
 * `currentSavings`, derived from the profile's saved change-history snapshots.
 *
 * Uses the same interval decomposition as ProfileHistoryModal:
 *   - Starts with cost basis = first snapshot's `currentSavings`.
 *   - Across each chronological interval, indexes the running cost basis by `inflationRate`
 *     and adds `monthlyContribution * months` (indexed at half-interval CPI).
 *   - Compares the latest balance (live `currentSavings` if provided, otherwise last snapshot)
 *     against the CPI-indexed cost basis to obtain the real taxable gain.
 *
 * @param {Array} entries - Profile history entries sorted in any order
 * @param {number} [currentSavings] - Optional live currentSavings to extend past the last snapshot
 * @param {number} [inflationRate=0] - Annual CPI % used to index the cost basis
 * @param {number} [nowMs=Date.now()] - Reference timestamp for extending to live currentSavings
 * @returns {Object|null} { realGain, nominalGain, indexedPrincipal, monthsElapsed, firstDate, lastDate, entriesUsed }
 */
export const estimateInitialRealGainFromHistory = (
    entries,
    currentSavings = null,
    inflationRate = 0,
    nowMs = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate())
) => {
    if (!Array.isArray(entries) || entries.length === 0) return null;
    const MS_PER_MONTH = 1000 * 60 * 60 * 24 * 30.4375;
    const cpiPct = Math.max(0, parseFloat(inflationRate) || 0);

    const asc = entries
        .filter((e) => e && Number.isFinite(Number(e.createdAt)) && !isNaN(parseFloat(e.data?.currentSavings)))
        .sort((a, b) => Number(a.createdAt) - Number(b.createdAt));

    if (asc.length === 0) return null;

    const first = asc[0];
    const firstBalance = Math.max(0, parseFloat(first.data.currentSavings) || 0);
    let indexedPrincipal = firstBalance;
    let nominalPrincipal = firstBalance;
    let totalMonths = 0;

    for (let i = 1; i < asc.length; i++) {
        const prev = asc[i - 1];
        const cur = asc[i];
        const months = Math.max(0, (Number(cur.createdAt) - Number(prev.createdAt)) / MS_PER_MONTH);
        const monthlyContrib = parseFloat(prev.data?.monthlyContribution) || 0;
        const contrib = monthlyContrib * months;
        const cpiFactor = (cpiPct > 0 && months > 0) ? Math.pow(1 + cpiPct / 100, months / 12) : 1;

        indexedPrincipal = indexedPrincipal * cpiFactor + contrib * Math.sqrt(cpiFactor);
        nominalPrincipal += contrib;
        totalMonths += months;
    }

    const last = asc[asc.length - 1];
    const lastSnapshotBalance = Math.max(0, parseFloat(last.data.currentSavings) || 0);
    const liveSavings = parseFloat(currentSavings);
    const hasLive = Number.isFinite(liveSavings) && liveSavings > 0;

    // Require either at least 2 history snapshots, or 1 snapshot with a distinct live balance
    if (asc.length < 2 && (!hasLive || Math.abs(liveSavings - lastSnapshotBalance) < 1)) {
        return null;
    }

    let finalBalance = lastSnapshotBalance;
    let lastDate = Number(last.createdAt);

    if (hasLive) {
        const extraMonths = Math.max(0, (nowMs - Number(last.createdAt)) / MS_PER_MONTH);
        if (extraMonths > 0.01) {
            const monthlyContrib = parseFloat(last.data?.monthlyContribution) || 0;
            const contrib = monthlyContrib * extraMonths;
            const cpiFactor = cpiPct > 0 ? Math.pow(1 + cpiPct / 100, extraMonths / 12) : 1;
            indexedPrincipal = indexedPrincipal * cpiFactor + contrib * Math.sqrt(cpiFactor);
            nominalPrincipal += contrib;
            totalMonths += extraMonths;
            lastDate = nowMs;
        }
        finalBalance = liveSavings;
    }

    const nominalGain = Math.max(0, Math.min(finalBalance, Math.round(finalBalance - nominalPrincipal)));
    const realGain = Math.max(0, Math.min(finalBalance, Math.round(finalBalance - indexedPrincipal)));

    return {
        realGain,
        nominalGain,
        indexedPrincipal: Math.round(indexedPrincipal),
        monthsElapsed: Math.round(totalMonths * 10) / 10,
        firstDate: Number(first.createdAt),
        lastDate,
        entriesUsed: asc.length,
    };
};
