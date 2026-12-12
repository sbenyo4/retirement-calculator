
// --- Date & Event Helpers ---

export const FUNDING_SHORTFALL_TOLERANCE = 1e-7;

export const isPlanFunded = (projection) =>
    Number.isFinite(projection?.balanceAtEnd) &&
    projection.balanceAtEnd >= 0 &&
    projection.ranOutAtAge == null &&
    !projection.hasRetirementFundingShortfall;

export const coversRetirementIncomeTarget = (projection) =>
    projection?.retirementIncomeCoverage?.shortfallMonths === 0;

/**
 * Converts an event date object {year, month} to a month index (from now).
 * @param {Object} date - {year, month}
 * @returns {number|null} Month index from now (0-based approx context, but returned as monthsFromNow)
 */
export const getMonthFromDate = (date, refYear = null, refMonth = null) => {
    if (!date) return null;
    const year = parseInt(date.year, 10);
    const month = parseInt(date.month, 10);
    if (isNaN(year) || isNaN(month) || year <= 0 || month < 1 || month > 12) return null;
    let currentYear = refYear;
    let currentMonth = refMonth;
    if (currentYear === null || currentMonth === null) {
        const now = new Date();
        currentYear = now.getFullYear();
        currentMonth = now.getMonth() + 1;
    }
    const yearsFromNow = year - currentYear;
    const monthsFromNow = yearsFromNow * 12 + (month - currentMonth);
    return monthsFromNow;
};

/**
 * Checks if an event is active at a given month index.
 * @param {Object} event 
 * @param {number} currentMonth 
 * @returns {boolean}
 */
export const isEventActive = (event, currentMonth) => {
    const startMonth = getMonthFromDate(event.startDate);
    if (startMonth === null || currentMonth < startMonth) return false;

    // If no end date, event is active from start onwards
    if (!event.endDate) return true;

    // If has end date, check if we're before it
    const endMonth = getMonthFromDate(event.endDate);
    return endMonth === null || currentMonth <= endMonth;
};

/**
 * Safely gets the monthly value (fallback to amount if monthlyChange is missing).
 * @param {Object} event 
 * @returns {number}
 */
export const getMonthlyAmount = (event) => {
    const raw = event.monthlyChange !== undefined && event.monthlyChange !== null
        ? event.monthlyChange
        : event.amount;
    const parsed = parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Gets the calendar year for a month index relative to the calculation start.
 * Month 0 is the current/start month; month 1 is the following month.
 *
 * @param {number} monthIndex
 * @param {number} startYear
 * @param {number} startMonth 1-based month number (1 = January)
 * @returns {number}
 */
export const getCalendarYearForMonth = (monthIndex, startYear, startMonth = new Date().getMonth() + 1) => {
    const safeStartMonth = Math.min(12, Math.max(1, parseInt(startMonth) || 1));
    return startYear + Math.floor((safeStartMonth - 1 + monthIndex) / 12);
};

/**
 * Gets the applicable monthly interest rate for a specific month, accounting for variable rates.
 * @param {number} monthIndex 
 * @param {number} startYear 
 * @param {number} startMonth
 * @param {boolean} variableRatesEnabled 
 * @param {Object} variableRates 
 * @param {number} defaultAnnualRate 
 * @returns {number} Monthly rate (decimal)
 */
export const getMonthlyRateForMonth = (monthIndex, startYear, variableRatesEnabled, variableRates, defaultAnnualRate, startMonth = new Date().getMonth() + 1) => {
    const currentCalcYear = getCalendarYearForMonth(monthIndex, startYear, startMonth);
    let yearRate = defaultAnnualRate;
    if (variableRatesEnabled && variableRates && variableRates[currentCalcYear] !== undefined) {
        const parsed = parseFloat(variableRates[currentCalcYear]);
        if (!isNaN(parsed)) {
            yearRate = parsed;
        }
    }
    return Math.pow(1 + Math.max(-99.99, yearRate) / 100, 1 / 12) - 1;
};


/**
 * Returns true when a life event's date has already passed (before the current calendar month).
 * - One-time events: startDate is before the current month (startMonth < 0).
 * - Recurring events: has an endDate that is before the current month (endMonth < 0).
 */
export const isLifeEventPast = (event) => {
    if (!event) return false;
    const isOneTime = event.type === 'oneTimeIncome' || event.type === 'oneTimeExpense';
    if (isOneTime) {
        const startM = getMonthFromDate(event.startDate);
        return startM !== null && !isNaN(startM) && startM < 0;
    }
    if (event.endDate) {
        const endM = getMonthFromDate(event.endDate);
        return endM !== null && !isNaN(endM) && endM < 0;
    }
    return false;
};

export function capeToWithdrawalRate(cape) {
    return Math.max(0.025, 0.5 / cape + 0.015);
}
