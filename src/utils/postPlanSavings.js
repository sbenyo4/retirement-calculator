import { EVENT_TYPES } from '../constants';
import { getCalendarYearForMonth, getMonthFromDate, getMonthlyAmount } from './calculators/helpers';
import { numberOr } from './numberOr';
import {
    buildPensionProjectionModel,
    calculateIncomeAtAge,
    calculateNationalInsurance,
    getClampedForm161dCommutation,
    getPensionView,
    isCommutationCoveredByCapitalSources,
    isProjectedFromBalance,
    resolveContributionYears,
} from './pensionCalculator';
import { getPostPlanGrowth } from './postPlanGrowth';
import { stepSavingsMonth } from './savingsStep';

const LAST_AGE = 120;
/** Ages at which National Insurance itself changes (end of the income test, old-age supplement) */
const NI_CHANGE_AGES = [70, 75, 80];

/** Net pension + National Insurance per month, whole shekels, as every pension screen shows it */
function netPensionAt(model, age) {
    const income = calculateIncomeAtAge(model.nonNISources, age, model.baseParams);
    const ni = model.niSource;
    let niNet = 0;
    if (ni && ni.enabled !== false) {
        const start = parseFloat(ni.startAge);
        const end = parseFloat(ni.endAge);
        if (!(age < start) && !(age >= end)) {
            niNet = ni.autoCalculated
                ? calculateNationalInsurance(
                    age,
                    resolveContributionYears(ni.details?.contributionYears, model.contribYears),
                    model.niParams,
                    model.familyStatus,
                    income.workIncome
                ).netMonthly || 0
                : numberOr(ni.amount, 0);
        }
    }
    return Math.max(0, Math.round(income.totalNet || 0)) + Math.max(0, Math.round(niNet));
}

/** Capital paid by the pension sources from the plan's end age on; earlier payments are already in its balance */
function collectLumpSums(inputs, model, endAge, currentAge, cpi, nominalModel) {
    const lumps = [];
    model.projected.forEach((s) => {
        if (!s?.isLumpSum || s.enabled === false) return;
        const amount = numberOr(s.amount, 0);
        const age = numberOr(s.startAge, model.officialAge);
        if (!(amount > 0) || age < endAge || age < currentAge) return;
        const inflation = Math.pow(1 + cpi, age - currentAge);
        const projected = isProjectedFromBalance(s);
        // A projected balance is in the shekels of its payment age; a typed amount is in today's money
        const factor = nominalModel ? (projected ? 1 : inflation) : (projected ? 1 / inflation : 1);
        lumps.push({ id: s.id, name: s.name, nameEn: s.nameEn || s.name, startAge: age, amount: amount * factor });
    });
    const commutation = getClampedForm161dCommutation(model.baseParams);
    const fromPension = model.baseParams.form161d?.commutationSource === 'pension';
    if (commutation > 0 && !(fromPension && model.officialAge < endAge)
        && !isCommutationCoveredByCapitalSources(model.baseParams.form161d, inputs.pensionIncomeSources)) {
        const age = Math.max(model.officialAge, endAge);
        lumps.push({
            id: 'form161d_commutation',
            name: 'היוון 161ד (פטור ממס)',
            nameEn: 'Form 161d Commutation (tax-free)',
            startAge: age,
            amount: nominalModel ? commutation : commutation / Math.pow(1 + cpi, model.officialAge - currentAge),
        });
    }
    return lumps;
}

/**
 * The savings after the plan's end age, the same on every screen. The pension (and any other income) pays for the
 * monthly target; what it does not cover is drawn from the savings together with the tax on the draw, and what is
 * left over is added to them.
 * The target is the one of the plan's last year, in fixed shekels like the withdrawal inside the plan.
 * Everything is in account shekels, also when `results` are in today's purchasing power: use `toView` to convert.
 * `minYearlyDrawPct`: draw at least this share of the savings each year, even when the pension covers the target.
 */
export function simulatePostPlanSavings({ inputs, results, minYearlyDrawPct = 0, now = new Date() }) {
    const currentAge = numberOr(inputs?.currentAge, 30);
    const endAge = numberOr(inputs?.retirementEndAge, 65);
    const nominalModel = inputs?.inflationModel !== 'real';
    const enteredCpi = numberOr(inputs?.inflationRate, 0) / 100;
    const cpi = nominalModel ? enteredCpi : 0;

    const last = results?.history?.at(-1);
    const endMonth = last?.month ?? Math.max(0, Math.round((endAge - currentAge) * 12));
    const deflator = (month) => Math.pow(1 + cpi, -Math.max(0, endMonth + month) / 12);
    const toAccount = results?.valueView === 'today' ? 1 / deflator(0) : 1;

    let balance = Math.max(0, results?.balanceAtEnd ?? last?.balance ?? 0) * toAccount;
    let basis = Math.min(balance, numberOr(last?.taxBasis, balance / toAccount) * toAccount);

    const growth = getPostPlanGrowth(inputs, results, { real: !nominalModel });
    const taxRate = (numberOr(inputs?.taxRate, 25) / 100) * (1 - (results?.taxExemptRatio || 0));
    const safeTaxRate = numberOr(inputs?.bucketSafeTaxRate, taxRate * 100) / 100;

    const model = buildPensionProjectionModel(inputs, { view: getPensionView(inputs) });
    const lumps = collectLumpSums(inputs, model, endAge, currentAge, enteredCpi, nominalModel);

    const startYear = now.getFullYear();
    const startMonth = now.getMonth() + 1;
    const yearOf = (month) => getCalendarYearForMonth(endMonth + month, startYear, startMonth);
    const resolvedTarget = results?.goalSeekBaseWithdrawal;
    const lastYearTarget = parseFloat(inputs?.yearlyIncomeOverrides?.[last?.calendarYear ?? yearOf(0)]);
    const target = Number.isFinite(resolvedTarget)
        ? resolvedTarget
        : (lastYearTarget > 0 ? lastYearTarget : Math.max(0, numberOr(inputs?.monthlyNetIncomeDesired, 0)));

    // Other income and recurring changes continue as in the plan, until the dates set for them
    const extraIncome = (inputs?.additionalYearlyIncome || []).filter((e) => e && e.enabled !== false).map((e) => {
        const from = parseInt(e.startYear, 10);
        return { from, to: e.endYear ? parseInt(e.endYear, 10) : from, amount: numberOr(e.monthlyAmount, 0) };
    }).filter((e) => e.amount > 0);
    const recurring = (inputs?.lifeEvents || [])
        .filter((e) => e && e.enabled !== false && [EVENT_TYPES.INCOME_CHANGE, EVENT_TYPES.EXPENSE_CHANGE].includes(e.type))
        .map((e) => ({
            isIncome: e.type === EVENT_TYPES.INCOME_CHANGE,
            from: getMonthFromDate(e.startDate, startYear, startMonth),
            to: e.endDate ? getMonthFromDate(e.endDate, startYear, startMonth) : null,
            amount: getMonthlyAmount(e),
        })).filter((e) => e.from !== null);

    const monthAtAge = (age) => Math.max(0, Math.ceil((age - endAge) * 12 - 1e-6));
    const months = Math.max(12, Math.round((LAST_AGE - endAge) * 12));
    // The pension is set once a year and when a source starts or ends, so that a year's pension and draw add up
    const pensionChangeAt = new Map();
    [model.officialAge, ...NI_CHANGE_AGES, ...model.annuitySources.flatMap((s) => [parseFloat(s.startAge), parseFloat(s.endAge)])]
        .filter((age) => age > endAge)
        .forEach((age) => pensionChangeAt.set(monthAtAge(age), Math.max(age, pensionChangeAt.get(monthAtAge(age)) || 0)));

    let pension = 0;
    let yearDraw = 0;
    let depletedAtAge = null;
    let items = [];
    const balances = [];
    const itemsByMonth = [];
    const flows = [];
    for (let m = 0; m <= months; m++) {
        const age = endAge + m / 12;
        const arriving = lumps.filter((l) => monthAtAge(l.startAge) === m);
        if (arriving.length) {
            arriving.forEach((l) => { balance += l.amount; basis += l.amount; });
            items = [...items, ...arriving];
        }
        balances.push(balance);
        itemsByMonth.push(items);
        if (m === months) break;

        if (m % 12 === 0 || pensionChangeAt.has(m)) {
            pension = netPensionAt(model, Math.max(age, pensionChangeAt.get(m) || 0));
        }
        if (m % 12 === 0) yearDraw = balance * Math.max(0, minYearlyDrawPct) / 100 / 12;

        const month = endMonth + m + 1;
        const year = yearOf(m + 1);
        let additional = extraIncome.reduce((sum, e) => (year >= e.from && year <= e.to ? sum + e.amount : sum), 0);
        let spending = target;
        recurring.forEach((e) => {
            if (month < e.from || (e.to !== null && month > e.to)) return;
            if (e.isIncome) additional += e.amount;
            else spending += e.amount;
        });

        const safeShare = growth.safeShareAt(age) ?? 0;
        const step = stepSavingsMonth({ balance, basis }, {
            factor: growth.factor(age, age + 1 / 12),
            basisFactor: Math.pow(1 + cpi, 1 / 12),
            need: spending - pension - additional,
            minGross: yearDraw,
            taxRate: safeShare * safeTaxRate + (1 - safeShare) * taxRate,
        });
        if (step.unfunded > 0.5) depletedAtAge ??= age;
        balance = step.balance;
        basis = step.basis;
        items = items.map((item) => ({ ...item, amount: item.amount * step.keptShare }));
        flows.push({
            pension, additional, spending,
            growth: step.growth, gross: step.gross, net: step.net, tax: step.gross - step.net, added: step.added, unfunded: step.unfunded,
        });
    }

    const clampMonth = (age) => Math.min(months, monthAtAge(age));
    const YEAR_KEYS = ['pension', 'additional', 'spending', 'growth', 'gross', 'net', 'tax', 'added', 'unfunded'];
    return {
        endAge,
        target,
        growth,
        depletedAtAge,
        /** Balance at an age (with capital received at that age) and the monthly amounts from then on */
        at: (age) => {
            const m = clampMonth(age);
            const nextYear = flows.slice(m, m + 12);
            const sum = (key) => nextYear.reduce((total, f) => total + f[key], 0);
            const drawn = sum('net');
            return {
                balance: balances[m],
                items: itemsByMonth[m],
                ...(flows[m] || flows.at(-1)),
                /** Tax per 1 net shekel drawn, over the coming year (it changes a little every month) */
                taxPerNet: drawn > 0 ? sum('tax') / drawn : 0,
            };
        },
        /** Totals of the year that starts `index` years after the end age */
        year: (index) => {
            const from = Math.min(index * 12, months - 12);
            const total = Object.fromEntries(YEAR_KEYS.map((key) => [key, 0]));
            flows.slice(from, from + 12).forEach((f) => YEAR_KEYS.forEach((key) => { total[key] += f[key]; }));
            const lumpSum = lumps.reduce((sum, l) => {
                const m = monthAtAge(l.startAge);
                return m >= from && m < from + 12 ? sum + l.amount : sum;
            }, 0);
            // Capital received exactly when the next year starts belongs to that year
            const nextLump = lumps.reduce((sum, l) => (monthAtAge(l.startAge) === from + 12 ? sum + l.amount : sum), 0);
            const startLump = lumps.reduce((sum, l) => (monthAtAge(l.startAge) === from ? sum + l.amount : sum), 0);
            return { ...total, lumpSum, startLump, startBalance: balances[from] - startLump, endBalance: balances[from + 12] - nextLump };
        },
        /** Account shekels at an age → the money of the view */
        toView: (amount, age, purchasingPower) => (purchasingPower ? amount * deflator((age - endAge) * 12) : amount),
    };
}
