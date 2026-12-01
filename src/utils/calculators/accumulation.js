import { EVENT_TYPES } from '../../constants.js';
import { getMonthFromDate, getMonthlyAmount, getMonthlyRateForMonth, getCalendarYearForMonth } from './helpers.js';
import { getMonthsBetweenAges } from '../dateUtils.js';

/**
 * Calculates the accumulation phase (Now -> Retirement Start).
 * 
 * @param {Object} params
 * @param {number} params.currentAge
 * @param {number} params.retirementStartAge
 * @param {number} params.currentSavings
 * @param {number} params.monthlyContribution
 * @param {number} params.annualReturnRate
 * @param {Object} params.variableRates
 * @param {boolean} params.variableRatesEnabled
 * @param {Array} params.lifeEvents
 * @param {number} params.startYear
 * @param {number} params.startMonth
 * 
 * @returns {Object} { history, balanceAtRetirement, totalPrincipal, lastMonthIndex, yearlyBreakdown }
 */
export function calculateAccumulation({
    currentAge,
    retirementStartAge,
    currentSavings,
    taxExemptSavings = 0,
    monthlyContribution,
    annualReturnRate,
    variableRates,
    variableRatesEnabled,
    lifeEvents,
    startYear,
    startMonth
}) {
    const monthsToRetirement = getMonthsBetweenAges(currentAge, retirementStartAge);

    let balance = currentSavings;
    let totalPrincipal = currentSavings; // Track principal for tax basis
    // Tax-exempt portion of currentSavings (e.g. Keren Hishtalmut), compounded alongside the portfolio
    let taxExemptBalance = Math.min(Math.max(0, currentSavings), Math.max(0, parseFloat(taxExemptSavings) || 0));
    let history = [];
    let currentMonth = 0;

    // Yearly breakdown buckets keyed by calendar year (preserves chronological order)
    const yearlyMap = new Map();
    const getOrCreateYearRow = (year, openingBalance, annualRatePct) => {
        if (!yearlyMap.has(year)) {
            yearlyMap.set(year, {
                year,
                months: 0,
                startBalance: openingBalance,
                contributions: 0,
                interest: 0,
                oneTimeEvents: 0,
                endBalance: openingBalance,
                annualRate: annualRatePct,
            });
        }
        return yearlyMap.get(year);
    };

    // Initial state
    history.push({
        month: 0,
        age: currentAge,
        balance: balance,
        contribution: 0,
        withdrawal: 0,
        accumulatedWithdrawals: 0,
        phase: 'accumulation'
    });

    // Track active monthly contribution (can be modified by INCOME_CHANGE events)
    let activeMonthlyContribution = monthlyContribution;

    // Pre-calculate event month ranges — dates never change during the loops
    const eventMonthRanges = lifeEvents.map(event => ({
        startMonth: getMonthFromDate(event.startDate),
        endMonth: event.endDate ? getMonthFromDate(event.endDate) : null
    }));

    // Pre-scan for events active at start (Month 0)
    const balanceBeforeMonth0Events = balance;
    lifeEvents.forEach((event, idx) => {
        if (!event.enabled) return;
        const { startMonth: evStart, endMonth } = eventMonthRanges[idx];
        // Skip if no valid start, NaN (corrupted date), or future event
        if (evStart === null || isNaN(evStart) || evStart > 0) return;

        const amount = getMonthlyAmount(event);
        switch (event.type) {
            case EVENT_TYPES.INCOME_CHANGE:
                // Only include if the recurring change extends into month 1+
                // (endMonth > 0 = extends past current month; null = no end date)
                if (endMonth === null || endMonth > 0) activeMonthlyContribution += amount;
                break;
            case EVENT_TYPES.EXPENSE_CHANGE:
                if (endMonth === null || endMonth > 0) activeMonthlyContribution -= amount;
                break;
            case EVENT_TYPES.ONE_TIME_INCOME:
                balance += event.amount;
                totalPrincipal += event.amount;
                break;
            case EVENT_TYPES.ONE_TIME_EXPENSE: {
                const expenseAmount = Math.min(event.amount, balance);
                if (balance > 0) {
                    const expenseFraction = expenseAmount / balance;
                    totalPrincipal = Math.max(0, totalPrincipal - totalPrincipal * expenseFraction);
                    taxExemptBalance = Math.max(0, taxExemptBalance - taxExemptBalance * expenseFraction);
                }
                balance = Math.max(0, balance - event.amount);
                break;
            }
            default: break;
        }
    });
    const month0OneTimeDelta = balance - balanceBeforeMonth0Events;
    if (month0OneTimeDelta !== 0) {
        const firstYear = startYear ?? new Date().getFullYear();
        const row0 = getOrCreateYearRow(firstYear, balanceBeforeMonth0Events, annualReturnRate);
        row0.oneTimeEvents += month0OneTimeDelta;
        row0.endBalance = balance;
    }

    for (let i = 1; i <= monthsToRetirement; i++) {
        currentMonth++;
        const monthlyRate = getMonthlyRateForMonth(currentMonth, startYear, variableRatesEnabled, variableRates, annualReturnRate, startMonth);
        const calendarYear = getCalendarYearForMonth(currentMonth, startYear, startMonth);
        const effectiveAnnualRate = (Math.pow(1 + monthlyRate, 12) - 1) * 100;
        const yearRow = getOrCreateYearRow(calendarYear, balance, effectiveAnnualRate);
        const balanceBeforeEvents = balance;

        // Apply life events for this month
        lifeEvents.forEach((event, idx) => {
            if (!event.enabled) return; // Skip disabled events

            const { startMonth: eventStartMonth, endMonth: eventEndMonth } = eventMonthRanges[idx];

            // Check if this is the exact month the event starts
            if (eventStartMonth === currentMonth) {
                switch (event.type) {
                    case EVENT_TYPES.ONE_TIME_INCOME:
                        balance += event.amount;
                        totalPrincipal += event.amount;
                        break;

                    case EVENT_TYPES.ONE_TIME_EXPENSE: {
                        // Reduce principal and tax-exempt balance proportionally to the fraction spent
                        const expenseAmount = Math.min(event.amount, balance);
                        if (balance > 0) {
                            const expenseFraction = expenseAmount / balance;
                            totalPrincipal = Math.max(0, totalPrincipal - totalPrincipal * expenseFraction);
                            taxExemptBalance = Math.max(0, taxExemptBalance - taxExemptBalance * expenseFraction);
                        }
                        balance = Math.max(0, balance - event.amount);
                        break;
                    }

                    case EVENT_TYPES.INCOME_CHANGE:
                        // This modifies monthly contribution going forward
                        activeMonthlyContribution += getMonthlyAmount(event);
                        break;

                    case EVENT_TYPES.EXPENSE_CHANGE:
                        // This reduces monthly contribution capacity going forward
                        activeMonthlyContribution -= getMonthlyAmount(event);
                        break;
                }
            }

            // Check if recurring event ended after the previous month (inclusive endDate, matching decumulation.js & buckets.js)
            if (eventEndMonth !== null && eventEndMonth + 1 === currentMonth) {
                const amount = getMonthlyAmount(event);
                if (event.type === EVENT_TYPES.INCOME_CHANGE) {
                    activeMonthlyContribution -= amount;
                } else if (event.type === EVENT_TYPES.EXPENSE_CHANGE) {
                    activeMonthlyContribution += amount;
                }
            }
        });

        const oneTimeDelta = balance - balanceBeforeEvents;

        // Interest
        const interest = balance * monthlyRate;
        balance += interest;
        if (taxExemptBalance > 0) {
            taxExemptBalance = Math.max(0, taxExemptBalance * (1 + monthlyRate));
        }

        // Contribution (using active contribution which may have been modified by events).
        // Clamp to 0: a large expense event can make activeMonthlyContribution negative,
        // but a portfolio balance cannot go below zero (bankruptcy).
        const balanceBeforeContrib = balance;
        balance = Math.max(0, balance + activeMonthlyContribution);
        const actualContrib = balance - balanceBeforeContrib;
        if (actualContrib >= 0) {
            totalPrincipal += actualContrib;
        } else if (balanceBeforeContrib > 0) {
            // Proportional principal & tax-exempt reduction when withdrawing via negative net contribution
            const retainRatio = Math.max(0, 1 + actualContrib / balanceBeforeContrib);
            totalPrincipal = Math.max(0, totalPrincipal * retainRatio);
            taxExemptBalance = Math.max(0, taxExemptBalance * retainRatio);
        }

        yearRow.months += 1;
        yearRow.oneTimeEvents += oneTimeDelta;
        yearRow.interest += interest;
        yearRow.contributions += actualContrib;
        yearRow.endBalance = balance;
        yearRow.annualRate = effectiveAnnualRate;

        if (i % 12 === 0 || i === monthsToRetirement) { // Record yearly (plus exact retirement boundary) for chart data
            history.push({
                month: currentMonth,
                age: currentAge + (i / 12),
                balance: balance,
                contribution: activeMonthlyContribution * 12, // Annual contribution (current rate)
                withdrawal: 0,
                accumulatedWithdrawals: 0,
                phase: 'accumulation'
            });
        }
    }

    const yearlyBreakdown = Array.from(yearlyMap.values()).map((row) => ({
        ...row,
        isPartial: row.months < 12,
        totalAccumulated: row.endBalance - row.startBalance,
    }));

    return {
        balanceAtRetirement: balance,
        totalPrincipal,
        taxExemptBalanceAtRetirement: Math.min(balance, Math.max(0, taxExemptBalance)),
        history,
        lastMonthIndex: currentMonth,
        yearlyBreakdown,
    };
}
