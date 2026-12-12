import { getMonthsBetweenAges } from './dateUtils';
import { getCalendarYearForMonth } from './calculators/helpers';

// As in decumulation, the first withdrawal is one month after accumulation ends.
function schedule(plan, now) {
    const first = getMonthsBetweenAges(plan.currentAge, plan.retirementStartAge) + 1;
    const last = getMonthsBetweenAges(plan.currentAge, plan.retirementEndAge);
    const year = month => getCalendarYearForMonth(month, now.getFullYear(), now.getMonth() + 1);
    return {
        first, last, firstYear: year(first), lastYear: year(last),
        overrides: plan.yearlyIncomeOverrides ?? {},
        base: Number(plan.monthlyNetIncomeDesired),
    };
}

function shared(a, b, year) {
    return Math.max(a.first, b.first) <= Math.min(a.last, b.last)
        && year >= Math.max(a.firstYear, b.firstYear) && year <= Math.min(a.lastYear, b.lastYear);
}

function target(s, year) {
    const amount = Number(s.overrides[year]);
    return amount > 0 ? amount : s.base;
}

// For three or more plans compare each pair, so a shorter third plan cannot
// hide a real difference between the other two.
export function differingIncomeYears(plans, now = new Date()) {
    const schedules = plans.map(plan => schedule(plan, now));
    const values = plans.map(() => ({}));
    const years = new Set(schedules.flatMap(s => Object.keys(s.overrides)));
    for (const year of years) {
        schedules.forEach((a, i) => {
            schedules.forEach((b, j) => {
                if (j <= i || !shared(a, b, year)) return;
                if (!(Number(a.overrides[year]) > 0 || Number(b.overrides[year]) > 0)) return;
                const left = target(a, year), right = target(b, year);
                if (Math.abs(left - right) > 0.001) {
                    values[i][year] = left;
                    values[j][year] = right;
                }
            });
        });
    }
    return values;
}

// When changing the horizon, newly added years already use the new plan's
// targets. Only changes inside the overlap belong to the subsequent income step.
export function overridesAfterAgeChange(from, to, now = new Date()) {
    const a = schedule(from, now), b = schedule(to, now);
    const overrides = { ...b.overrides };
    for (const year of new Set([...Object.keys(a.overrides), ...Object.keys(b.overrides)])) {
        if (!shared(a, b, year)) continue;
        if (Number(a.overrides[year]) > 0) overrides[year] = a.overrides[year];
        else delete overrides[year];
    }
    return overrides;
}
