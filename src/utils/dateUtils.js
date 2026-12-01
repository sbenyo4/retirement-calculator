/**
 * Calculates the age from a birth date string.
 * @param {string} dateString - The birth date string (YYYY-MM-DD).
 * @returns {number|null} The calculated age in years (float), or null if input is invalid.
 */
const parseLocalISODate = (dateString) => {
    if (!dateString) return null;
    const str = String(dateString).trim();
    const m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) {
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }
    const fallback = new Date(str);
    return isNaN(fallback.getTime()) ? null : fallback;
};

export const calculateAgeFromDate = (dateString) => {
    if (!dateString) return null;
    const birthDateObj = parseLocalISODate(dateString);
    if (!birthDateObj) return null;
    const today = new Date();
    // 365.25 accounts for leap years on average
    const age = (today - birthDateObj) / (1000 * 60 * 60 * 24 * 365.25);
    return age;
};

/**
 * Converts an age or an age span into whole model months.
 * Decimal ages are month selectors in the UI, so the monthly calculation engine
 * must receive one integer month count rather than letting loop bounds truncate.
 */
export const ageToWholeMonths = (age) => {
    const parsedAge = parseFloat(age);
    return isNaN(parsedAge) ? null : Math.round(parsedAge * 12);
};

export const getMonthsBetweenAges = (fromAge, toAge) => {
    const fromMonths = ageToWholeMonths(fromAge);
    const toMonths = ageToWholeMonths(toAge);
    return fromMonths === null || toMonths === null ? null : toMonths - fromMonths;
};

/**
 * Returns the calendar month in which a target age is reached.
 * When a birthdate is unavailable or current age was entered manually, the
 * current month is the anchor for the age span.
 */
export const getProjectedAgeDate = (targetAge, currentAge, birthdate, isAgeManual = false) => {
    if (targetAge == null || targetAge === '') return null;

    if (birthdate && !isAgeManual) {
        const birthDateObj = parseLocalISODate(birthdate);
        const targetAgeMonths = ageToWholeMonths(targetAge);
        if (!birthDateObj || isNaN(birthDateObj.getTime()) || targetAgeMonths === null) return null;

        return new Date(
            birthDateObj.getFullYear(),
            birthDateObj.getMonth() + targetAgeMonths,
            1
        );
    }

    if (currentAge == null || currentAge === '') return null;
    const monthsToTarget = getMonthsBetweenAges(currentAge, targetAge);
    if (monthsToTarget === null) return null;

    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth() + monthsToTarget, 1);
};

/**
 * Calculates the projected calendar year when a person reaches a target age.
 * @param {number|string} targetAge - The target age to project to.
 * @param {number|string} currentAge - The person's current age.
 * @param {string} [birthdate] - Optional birthdate string (YYYY-MM-DD) for precise calculation.
 * @param {boolean} [isAgeManual=false] - If true, ignores birthdate and uses currentAge-based arithmetic.
 * @returns {number|null} The projected year, or null if inputs are invalid.
 */
export const getProjectedYear = (targetAge, currentAge, birthdate, isAgeManual = false) => {
    const projectedDate = getProjectedAgeDate(targetAge, currentAge, birthdate, isAgeManual);
    return projectedDate ? projectedDate.getFullYear() : null;
};

/**
 * Normalizes a date value (ISO YYYY-MM-DD, Israeli DD/MM/YYYY or DD.MM.YYYY,
 * Excel serial number, or Date instance) into canonical ISO `YYYY-MM-DD`.
 * Returns '' if invalid or empty.
 */
export const normalizeDateToISO = (value) => {
    if (value === null || value === undefined || value === '') return '';

    if (value instanceof Date) {
        if (isNaN(value.getTime())) return '';
        const y = value.getFullYear();
        const m = String(value.getMonth() + 1).padStart(2, '0');
        const d = String(value.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    // Excel serial date number (e.g. 46154 -> 2026-05-12)
    if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 100000) {
        const utcMs = Math.round((value - 25569) * 86400 * 1000);
        const dt = new Date(utcMs);
        if (!isNaN(dt.getTime())) {
            const y = dt.getUTCFullYear();
            const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
            const d = String(dt.getUTCDate()).padStart(2, '0');
            return `${y}-${m}-${d}`;
        }
    }

    const str = String(value).trim();
    if (!str) return '';

    // Numeric string Excel serial
    if (/^\d{5}(\.\d+)?$/.test(str)) {
        return normalizeDateToISO(parseFloat(str));
    }

    // ISO YYYY-MM-DD (optionally followed by T...)
    const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
    if (isoMatch) {
        const y = Number(isoMatch[1]);
        const m = Number(isoMatch[2]);
        const d = Number(isoMatch[3]);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
    }

    // DD/MM/YYYY or DD.MM.YYYY or DD-MM-YYYY (Israeli / European format)
    const dmyMatch = str.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
    if (dmyMatch) {
        const first = Number(dmyMatch[1]);
        const second = Number(dmyMatch[2]);
        let year = Number(dmyMatch[3]);
        if (year < 100) year += year >= 70 ? 1900 : 2000;
        // Default to DD/MM/YYYY; if second > 12 and first <= 12, it was MM/DD/YYYY
        let day = first;
        let month = second;
        if (second > 12 && first <= 12) {
            month = first;
            day = second;
        }
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }

    return '';
};

/**
 * Formats any date value according to app language:
 * - Hebrew ('he'): DD/MM/YYYY (or DD/MM/YY when short=true)
 * - English ('en'): MM/DD/YYYY (or MM/DD/YY when short=true)
 */
export const formatDisplayDate = (value, language = 'he', { short = false } = {}) => {
    if (value === null || value === undefined || value === '') return '';
    const iso = normalizeDateToISO(value);
    if (!iso) return String(value);
    const [y, m, d] = iso.split('-');
    const yr = short ? y.slice(-2) : y;
    return language === 'he' ? `${d}/${m}/${yr}` : `${m}/${d}/${yr}`;
};
