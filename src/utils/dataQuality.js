import { validateInputs } from './calculators/validators';
import { getCalendarYearForMonth, getMonthFromDate, getMonthlyAmount } from './calculators/helpers';
import { getMonthsBetweenAges } from './dateUtils';
import { ageIssues } from './ageValidation';

const targets = {
    validationCurrentSavingsNonNegative: 'currentSavings',
    validationMonthlyContributionNonNegative: 'monthlyContribution',
    validationMonthlyIncomeNonNegative: 'monthlyNetIncomeDesired',
    validationAnnualReturnBetween: 'annualReturnRate',
    validationTaxRateBetween: 'taxRate',
    validationInflationRateBetween: 'inflationRate',
    validationContributionYearsBetween: 'open:pension',
    validationWithdrawalPercentageBetween: 'withdrawalPercentage',
    validationBucketRatesBetween: 'bucketSafeRate',
    validationBucketSafeAmountNonNegative: 'open:safeBucket',
};

const enabled = items => Array.isArray(items) ? items.filter(item => item && item.enabled !== false) : [];
const overlaps = (a, b) => a.start <= b.end && b.start <= a.end;

export function reviewPlan(plan, { he, t, monthlyBudget, fiscalUpdatedAt, goalSeekWithdrawal, now = new Date() }) {
    const notes = [];
    const add = (id, target, textHe, textEn) => notes.push({ id, target, text: he ? textHe : textEn });
    const ages = ageIssues(plan);
    const errors = validateInputs(plan, id => id).map(id => ({
        id, target: targets[id] ?? Object.keys(ages).find(key => ages[key] === id), text: t(id),
    }));
    const pensions = enabled(plan.pensionIncomeSources);
    if (Number(plan.taxExemptSavings) > Number(plan.currentSavings) || Number(plan.taxExemptSavings) < 0)
        add('exempt', 'taxExemptSavings', 'החיסכון הפטור צריך להיות בין אפס לסך החיסכון. החישוב מגביל אותו לטווח הזה.',
            'Tax-exempt savings are capped between zero and total savings.');
    if (plan.includePensionInProjection && !pensions.length)
        add('empty', 'open:pension', 'הכללת פנסיה פעילה ללא מקורות פעילים.', 'Pension inclusion is on without active sources.');
    if (!plan.includePensionInProjection && pensions.some(s => s.type !== 'nationalInsurance' && (s.amount > 0 || s.currentAsset?.balance > 0)))
        add('excluded', 'open:pension', 'יש מקורות פנסיה פעילים שאינם כלולים בתחזית.', 'Active pension sources are excluded from the projection.');
    if (plan.variableRatesEnabled && ![plan.variableRates, ...(plan.enableBuckets
        ? [plan.safeVariableRates, plan.surplusVariableRates] : [])].some(map => Object.keys(map ?? {}).length))
        add('rates', 'open:variableRates', 'תשואה משתנה פעילה ללא שיעורי תשואה לפי שנה.', 'Variable returns are on without any yearly rates.');
    if (plan.inflationRate > 0 && Number(plan.annualReturnRate) <= Number(plan.inflationRate))
        add('inflation', 'inflationRate', `תשואת הבסיס (${plan.annualReturnRate}%) אינה עולה על האינפלציה (${plan.inflationRate}%). בדוק אם זו הנחה מכוונת.`,
            `Base return (${plan.annualReturnRate}%) does not exceed inflation (${plan.inflationRate}%). Check whether this is intentional.`);

    const year = now.getFullYear(), month = now.getMonth() + 1;
    const cutoff = new Date(year - 1, month - 1, now.getDate());
    const missing = [];
    for (const [name, raw] of [['pension', plan.pensionMaslekaSummary?.asOfDate], ['fiscal', fiscalUpdatedAt]]) {
        const pension = name === 'pension';
        const label = pension ? (he ? 'דוח המסלקה' : 'Pension report') : (he ? 'הפרמטרים הפיסקליים' : 'Fiscal parameters');
        const date = new Date(raw);
        if (!raw || !Number.isFinite(date.getTime())) missing.push(label);
        else if (date < cutoff) {
            const stamp = date.toLocaleDateString(he ? 'he-IL' : 'en-US');
            add(name, pension ? 'open:pension' : 'open:fiscal', `עברה יותר משנה ממועד העדכון של ${label} (${stamp}).`, `${label} last updated over a year ago (${stamp}).`);
        }
    }
    if (monthlyBudget == null) missing.push(he ? 'התקציב' : 'Budget');
    const first = getMonthsBetweenAges(plan.currentAge, plan.retirementStartAge) + 1;
    const last = getMonthsBetweenAges(plan.currentAge, plan.retirementEndAge);
    if (Object.keys(ages).length || last < first) return { errors, notes, missing };
    const firstYear = getCalendarYearForMonth(first, year, month);
    const override = Number(plan.yearlyIncomeOverrides?.[firstYear]);
    const income = goalSeekWithdrawal ?? (override > 0 ? override : Number(plan.monthlyNetIncomeDesired));
    if (monthlyBudget > 0 && Math.round(monthlyBudget) > Math.round(income)) {
        const gap = (Math.round(monthlyBudget) - Math.round(income)).toLocaleString('en-US');
        add('budget', 'tab:budget', `תקציב הבסיס החודשי השמור גבוה ב־${gap} ₪ מיעד ההכנסה בתחילת הפרישה (${firstYear}), לפני הצמדה.`,
            `Saved monthly base expenses exceed the initial income target (${firstYear}) by $${gap}, before inflation.`);
    }

    const events = [];
    const streams = [];
    for (const e of enabled(plan.lifeEvents)) {
        const oneTime = e.type === 'oneTimeIncome' || e.type === 'oneTimeExpense';
        const start = getMonthFromDate(e.startDate, year, month);
        const end = oneTime ? start : e.endDate ? getMonthFromDate(e.endDate, year, month) : last;
        if (start == null || end == null || end < 0 || start > last || end < start) continue;
        const event = { start, end, name: e.description || t(e.type), type: e.type, amount: getMonthlyAmount(e) };
        const match = events.find(other => other.type === e.type && overlaps(other, event));
        if (match) add('event-' + events.length, 'open:lifeEvents',
            `אירועים מאותו סוג חופפים בזמן — ${match.name} ו־${event.name}.`, `Overlapping events of the same type — ${match.name} and ${event.name}.`);
        events.push(event);
        if (e.type === 'incomeChange') streams.push(event);
    }
    if (plan.includePensionInProjection) {
        for (const s of pensions) {
            if (s.isLumpSum || s.type === 'nationalInsurance' || s.type === 'capital' || !(s.amount > 0)) continue;
            const start = 1 + getMonthsBetweenAges(plan.currentAge, s.startAge ?? plan.pensionOfficialRetirementAge ?? 67);
            const end = s.endAge ? getMonthsBetweenAges(plan.currentAge, s.endAge) : last;
            streams.push({ start, end, name: s.name || (he ? 'פנסיה' : 'Pension'), amount: Number(s.amount), type: 'pension' });
        }
    }
    for (const e of enabled(plan.additionalYearlyIncome)) {
        const start = (Number(e.startYear) - year) * 12 + 1 - month;
        const end = (Number(e.endYear || e.startYear) - year) * 12 + 12 - month;
        streams.push({ start, end, name: e.description || (he ? 'הכנסה נוספת' : 'Additional income'), amount: Number(e.monthlyAmount), type: 'additional' });
    }
    const seen = new Map();
    for (const stream of streams) {
        if (!(stream.amount > 0) || !(Math.max(first, stream.start) <= Math.min(last, stream.end))) continue;
        const sameAmount = seen.get(stream.amount) ?? [];
        const match = sameAmount.find(other => overlaps(other, stream) && !(other.type === 'incomeChange' && stream.type === 'incomeChange'));
        if (match) add('duplicate-' + notes.length, stream.type === 'additional' ? 'open:additionalIncome' : 'open:pension',
            `חשש לכפל הכנסה — ${match.name} ו־${stream.name} חופפים בסכום חודשי זהה של ${stream.amount} ₪.`,
            `Possible double counting — ${match.name} and ${stream.name} overlap at $${stream.amount} per month.`);
        sameAmount.push(stream);
        seen.set(stream.amount, sameAmount);
    }
    return { errors, notes, missing };
}
