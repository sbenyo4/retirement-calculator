import { EVENT_TYPES } from '../../constants.js';
import { FUNDING_SHORTFALL_TOLERANCE, getMonthFromDate, getMonthlyAmount, getMonthlyRateForMonth, getCalendarYearForMonth } from './helpers.js';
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
    initialRealGain = 0,
    monthlyContribution,
    annualReturnRate,
    variableRates,
    variableRatesEnabled,
    lifeEvents,
    startYear,
    startMonth,
    // Nominal model: annual CPI % the tax basis is indexed by each month (real capital-gains tax).
    // 0 in the legacy real-terms model, where amounts are already in today's money.
    basisIndexRate = 0
}) {
    const basisMonthlyIndex = basisIndexRate > 0 ? Math.pow(1 + basisIndexRate / 100, 1 / 12) - 1 : 0;
    const monthsToRetirement = getMonthsBetweenAges(currentAge, retirementStartAge);

    let balance = currentSavings;
    // Subtract pre-existing accumulated real gain from starting cost basis (principal),
    // clamped to [0, currentSavings], so proportional capital-gains tax reflects gains already accrued today.
    const clampedInitialGain = Math.min(Math.max(0, currentSavings), Math.max(0, parseFloat(initialRealGain) || 0));
    let totalPrincipal = Math.max(0, currentSavings - clampedInitialGain); // Track principal for tax basis
    // Tax-exempt portion of currentSavings (e.g. Keren Hishtalmut), compounded alongside the portfolio
    let taxExemptBalance = Math.min(Math.max(0, currentSavings), Math.max(0, parseFloat(taxExemptSavings) || 0));
    let history = [];
    let currentMonth = 0;
    let ranOutAtAge = null;
    let unfundedExpenses = 0;

    const recordShortfall = (amount) => {
        if (!(amount > FUNDING_SHORTFALL_TOLERANCE)) return;
        unfundedExpenses += amount;
        ranOutAtAge ??= currentAge + currentMonth / 12;
    };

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
        calendarYear: startYear ?? new Date().getFullYear(),
        age: currentAge,
        balance: balance,
        taxBasis: totalPrincipal,
        contribution: 0,
        interestEarned: 0,
        withdrawal: 0,
        accumulatedWithdrawals: 0,
        phase: 'accumulation'
    });

    // Track active monthly contribution and per-history-period actuals (handles partial final years accurately)
    let activeMonthlyContribution = monthlyContribution;
    let periodContributions = 0;
    let periodInterest = 0;

    // Pre-calculate event month ranges — dates never change during the loops
    const eventMonthRanges = lifeEvents.map(event => ({
        startMonth: getMonthFromDate(event.startDate),
        endMonth: event.endDate ? getMonthFromDate(event.endDate) : null
    }));

    // Pre-scan for one-time events active at start (Month 0).
    // Recurring INCOME_CHANGE / EXPENSE_CHANGE are computed statelessly inside the monthly loop
    // (matching decumulation.js & buckets.js) to avoid boundary bugs when endMonth === 0.
    const balanceBeforeMonth0Events = balance;
    lifeEvents.forEach((event, idx) => {
        if (event.enabled === false) return;
        const { startMonth: evStart } = eventMonthRanges[idx];
        // Skip if no valid start, NaN (corrupted date), or future event
        if (evStart === null || isNaN(evStart) || evStart > 0) return;

        const oneTimeAmount = parseFloat(event.amount) || 0;
        switch (event.type) {
            case EVENT_TYPES.ONE_TIME_INCOME:
                balance += oneTimeAmount;
                totalPrincipal += oneTimeAmount;
                break;
            case EVENT_TYPES.ONE_TIME_EXPENSE: {
                const expenseAmount = Math.min(oneTimeAmount, balance);
                recordShortfall(oneTimeAmount - expenseAmount);
                if (balance > 0) {
                    const expenseFraction = expenseAmount / balance;
                    totalPrincipal = Math.max(0, totalPrincipal - totalPrincipal * expenseFraction);
                    taxExemptBalance = Math.max(0, taxExemptBalance - taxExemptBalance * expenseFraction);
                }
                balance = Math.max(0, balance - oneTimeAmount);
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
        // Real tax: the cost basis rises with the CPI, so only the real gain is taxed
        if (basisMonthlyIndex) totalPrincipal *= (1 + basisMonthlyIndex);
        const monthlyRate = getMonthlyRateForMonth(currentMonth, startYear, variableRatesEnabled, variableRates, annualReturnRate, startMonth);
        const calendarYear = getCalendarYearForMonth(currentMonth, startYear, startMonth);
        const effectiveAnnualRate = (Math.pow(1 + monthlyRate, 12) - 1) * 100;
        const yearRow = getOrCreateYearRow(calendarYear, balance, effectiveAnnualRate);
        const balanceBeforeEvents = balance;

        // Apply one-time life events for this month and compute recurring contribution statelessly
        activeMonthlyContribution = monthlyContribution;
        lifeEvents.forEach((event, idx) => {
            if (event.enabled === false) return; // Skip disabled events

            const { startMonth: eventStartMonth, endMonth: eventEndMonth } = eventMonthRanges[idx];
            if (eventStartMonth === null || isNaN(eventStartMonth)) return;

            // One-time events apply on their exact start month
            if (eventStartMonth === currentMonth) {
                const oneTimeAmount = parseFloat(event.amount) || 0;
                if (event.type === EVENT_TYPES.ONE_TIME_INCOME) {
                    balance += oneTimeAmount;
                    totalPrincipal += oneTimeAmount;
                } else if (event.type === EVENT_TYPES.ONE_TIME_EXPENSE) {
                    // Reduce principal and tax-exempt balance proportionally to the fraction spent
                    const expenseAmount = Math.min(oneTimeAmount, balance);
                    recordShortfall(oneTimeAmount - expenseAmount);
                    if (balance > 0) {
                        const expenseFraction = expenseAmount / balance;
                        totalPrincipal = Math.max(0, totalPrincipal - totalPrincipal * expenseFraction);
                        taxExemptBalance = Math.max(0, taxExemptBalance - taxExemptBalance * expenseFraction);
                    }
                    balance = Math.max(0, balance - oneTimeAmount);
                }
            }

            // Recurring events apply statelessly across [eventStartMonth, eventEndMonth] (inclusive)
            if (
                (event.type === EVENT_TYPES.INCOME_CHANGE || event.type === EVENT_TYPES.EXPENSE_CHANGE) &&
                currentMonth >= eventStartMonth &&
                (eventEndMonth === null || currentMonth <= eventEndMonth)
            ) {
                const amount = getMonthlyAmount(event);
                if (event.type === EVENT_TYPES.INCOME_CHANGE) {
                    activeMonthlyContribution += amount;
                } else {
                    activeMonthlyContribution -= amount;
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
        recordShortfall(-(balance + activeMonthlyContribution));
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

        periodContributions += actualContrib;
        periodInterest += interest;

        if (i % 12 === 0 || i === monthsToRetirement) { // Record yearly (plus exact retirement boundary) for chart data
            history.push({
                month: currentMonth,
                calendarYear,
                age: currentAge + (i / 12),
                balance: balance,
                taxBasis: totalPrincipal,
                contribution: periodContributions,
                interestEarned: periodInterest,
                withdrawal: 0,
                accumulatedWithdrawals: 0,
                phase: 'accumulation'
            });
            periodContributions = 0;
            periodInterest = 0;
        }
    }

    const yearlyBreakdown = Array.from(yearlyMap.values()).map((row) => ({
        ...row,
        isPartial: row.months < 12,
        totalAccumulated: row.endBalance - row.startBalance,
    }));

    return {
        balanceAtRetirement: balance,
        ranOutAtAge,
        unfundedExpenses,
        totalPrincipal,
        taxExemptBalanceAtRetirement: Math.min(balance, Math.max(0, taxExemptBalance)),
        history,
        lastMonthIndex: currentMonth,
        yearlyBreakdown,
    };
}
