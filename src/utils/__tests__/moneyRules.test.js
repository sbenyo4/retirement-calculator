import { describe, expect, it } from 'vitest';
import { DEFAULT_INPUTS } from '../../constants';
import { calculateRetirementProjection } from '../calculator';
import {
    adjustPensionSourceStartAge,
    buildPensionProjectionModel,
    calculateIncomeAtAge,
    calculateRetirementIncomeSummary,
    getPensionView,
    resolvePensionExemption,
    toRealRatePct,
} from '../pensionCalculator';
import { runWithdrawalFrequencyAnalysis } from '../withdrawalFrequency';
import { computeCrashResilienceSummary, computeFireAndSafetyMetrics, summarizeBudgetData } from '../retirementSummary';
import { buildFutureYearPlanInputs } from '../readinessScore';
import { runEarlyPensionAnalysis } from '../earlyPensionAnalysis';
import { calculateTotalBalances, computeAge67ComparisonMetrics } from '../totalBalances';
import { buildRetirementJourney } from '../retirementJourney';
import { toPurchasingPower } from '../valueView';

const CPI = 1.025;
const YEAR = new Date().getFullYear();
const plan = {
    ...DEFAULT_INPUTS,
    currentAge: 48, manualAge: true, retirementStartAge: 53, retirementEndAge: 65,
    currentSavings: 2_500_000, monthlyContribution: 8_000, monthlyNetIncomeDesired: 18_000,
    annualReturnRate: 6, inflationRate: 2.5, taxRate: 25,
    pensionInterestRate: 4, pensionOfficialRetirementAge: 67,
};
const pension = (id, startAge, balance) => ({
    id, name: id, type: 'pension', startAge, endAge: null, enabled: true, isTaxable: true,
    currentAsset: { kind: 'pension', balance, coefficient: 200, returnRate: 4, ageAtDate: 48, baseStartAge: startAge },
});
const typedPension = { id: 'typed', name: 'typed', type: 'pension', startAge: 67, endAge: null, enabled: true, isTaxable: true, amount: 8_000 };
const nationalInsurance = { id: 'ni', name: 'ni', type: 'nationalInsurance', startAge: 67, endAge: null, enabled: true, autoCalculated: true, amount: 0, details: { contributionYears: 35 } };

const grossAt = (source, age, purchasingPower) => {
    const inputs = { ...plan, pensionIncomeSources: [source] };
    const model = buildPensionProjectionModel(inputs, { view: getPensionView(inputs, purchasingPower) });
    return calculateIncomeAtAge(model.nonNISources, age, model.baseParams).totalGross;
};

describe('pension amounts in the two views', () => {
    const atStart = (1_000_000 * 1.04 ** 19) / 200;

    it('account view: the amount paid, rising with the CPI from the day the pension starts', () => {
        const source = pension('p', 67, 1_000_000);
        expect(grossAt(source, 66, false)).toBe(0);
        expect(grossAt(source, 67, false)).toBeCloseTo(atStart, -1);
        expect(grossAt(source, 68, false)).toBeCloseTo(atStart * CPI, -1);
        expect(grossAt(source, 85, false)).toBeCloseTo(atStart * CPI ** 18, -1);
    });

    it('today view: the same money deflated, so it stays level', () => {
        const source = pension('p', 67, 1_000_000);
        for (const age of [67, 75, 85]) {
            expect(grossAt(source, age, true)).toBeCloseTo(atStart / CPI ** 19, -1);
            expect(grossAt(source, age, true)).toBeCloseTo(grossAt(source, age, false) / CPI ** (age - 48), 6);
        }
    });

    it('a typed amount is in today\'s money', () => {
        expect(grossAt(typedPension, 67, true)).toBeCloseTo(8_000, 6);
        expect(grossAt(typedPension, 67, false)).toBeCloseTo(8_000 * CPI ** 19, 6);
    });

    it('a slice deferred from a balance is indexed from its own start', () => {
        const source = { ...pension('p', 60, 1_000_000), earlyClaimFraction: 0.5, deferredStartAge: 67 };
        source.currentAsset.baseStartAge = 67;
        const at66 = grossAt(source, 66, false);
        const at67 = grossAt(source, 67, false);
        expect(grossAt(source, 68, false)).toBeCloseTo(at67 * CPI, 0);
        expect(at67).toBeGreaterThan(at66 * CPI);
    });

    it('National Insurance stays at today\'s amount, and the pension is deflated only once, on every screen', () => {
        const inputs = { ...plan, pensionIncomeSources: [pension('m', 65, 900_000), pension('p', 67, 1_000_000), nationalInsurance] };
        const results = calculateRetirementProjection(inputs);
        const summaryNet = (today) => calculateRetirementIncomeSummary({
            incomeSources: buildPensionProjectionModel(inputs, { view: getPensionView(inputs) }).projected,
            currentAge: 48, retirementStartAge: 53, retirementEndAge: 65, capital: 1_000_000, monthlyExpenses: 18_000,
            parameters: { officialRetirementAge: 67, retirementAge: 67, familyStatus: 'single', currentAge: 48, pensionView: getPensionView(inputs, today) },
        }).milestones.find((m) => m.age === 67).income;
        const journeyRow = (today) => buildRetirementJourney({ inputs, results, purchasingPowerView: today }).rows.find((r) => r.ageInt === 67);
        const early = (today) => runEarlyPensionAnalysis(inputs, { purchasingPower: today }).rows
            .find((r) => r.claimAge === 67).netPensionAtOfficial;

        for (const today of [false, true]) {
            const expected = summaryNet(today).totalNet;
            const row = journeyRow(today);
            expect(Math.abs(row.pensionNetMonthly + row.niMonthly - expected)).toBeLessThan(3);
            if (!today) expect(Math.abs(computeAge67ComparisonMetrics(inputs, results).pensionNetAt67 - expected)).toBeLessThan(3);
            // The early-pension tab moves every source to the claim age, so compare its own National Insurance
            expect(early(today)).toBeGreaterThan(0);
        }
        expect(journeyRow(true).niMonthly).toBe(journeyRow(false).niMonthly);
        const totals = calculateTotalBalances({ inputs, accountResults: results, purchasingPower: false });
        expect(Math.abs(totals.annuityMonthlyTotal.official - grossAt(pension('m', 65, 900_000), 67, false) - grossAt(pension('p', 67, 1_000_000), 67, false))).toBeLessThan(3);
    });

    it('early pension: pension keeps its value in today\'s money, and the break-even age is the same in both views', () => {
        const inputs = { ...plan, pensionIncomeSources: [pension('p', 67, 1_000_000), nationalInsurance] };
        const today = runEarlyPensionAnalysis(inputs, { purchasingPower: true });
        const account = runEarlyPensionAnalysis(inputs, { purchasingPower: false });
        const path = today.rows.find((r) => r.claimAge === 67).yearlyPath;
        const netAt = (age) => path.find((p) => p.age === age).netPensionMonthly;
        expect(netAt(79)).toBe(netAt(67));
        const breakEven = (res) => res.rows.find((r) => r.claimAge === 60).breakEvenAgeVsOfficial;
        expect(breakEven(today)).toBe(breakEven(account));
        // Claiming ages are ranked in the shekels of one common year
        const steady = (res) => res.rows.map((r) => r.netPensionAtSteady);
        expect(steady(today)).toEqual(today.rows.map((r) => r.yearlyPath.find((p) => p.age === 70).netPensionMonthly));
        expect(steady(account)).toEqual(account.rows.map((r) => r.yearlyPath.find((p) => p.age === 70).netPensionMonthly));
    });

    it('lump sums projected from a balance follow the today view', () => {
        const fund = { id: 'f', type: 'capital', isLumpSum: true, startAge: 67, amount: 500_000, enabled: true, currentAsset: { kind: 'provident', balance: 300_000 } };
        const capital = (today) => calculateRetirementIncomeSummary({
            incomeSources: [fund], currentAge: 48, retirementStartAge: 53, retirementEndAge: 65,
            capital: 0, monthlyExpenses: 0, capitalReturnRate: 0,
            parameters: { pensionView: getPensionView(plan, today) },
        }).milestones.find((m) => m.age === 67).accumulatedCapital;
        expect(capital(false)).toBe(500_000);
        expect(capital(true)).toBe(Math.round(500_000 / CPI ** 19));
    });
});

describe('pension exemption by year of payment', () => {
    const params = { currentAge: 60 };
    const in2026 = new Date(2026, 11, 1);
    it.each([[60, 0.575, 5_422], [61, 0.625, 5_894], [62, 0.67, 6_318], [67, 0.67, 6_318]])('at age %i', (age, rate, maxMonthly) => {
        expect(resolvePensionExemption(params, age, in2026)).toMatchObject({ rate, maxMonthly });
    });
    it('keeps a higher entered rate, and the entered rate when the age is unknown', () => {
        const entered = { rate: 0.7, maxMonthly: 7_000, maxQualifiedIncome: 10_000 };
        expect(resolvePensionExemption({ ...params, pensionExemption: entered }, 67, in2026)).toBe(entered);
        expect(resolvePensionExemption({}, 67).rate).toBe(0.575);
    });
});

describe('withdrawals stay as set', () => {
    it('withdrawal frequency: monthly selling with no fees ends close to the main projection', () => {
        for (const extra of [{}, { taxRate: 0 }, { inflationRate: 0 }]) {
            const inputs = { ...plan, ...extra };
            const results = calculateRetirementProjection(inputs);
            const end = runWithdrawalFrequencyAnalysis(inputs, results, { feePerTrade: 0 }).monthlyRow.detEndBalance;
            expect(Math.abs(end / results.balanceAtEnd - 1)).toBeLessThan(0.04);
        }
    });

    it('a 0% tax rate stays 0%', () => {
        const inputs = { ...plan, taxRate: 0 };
        expect(runWithdrawalFrequencyAnalysis(inputs, calculateRetirementProjection(inputs)).monthlyRow.totalTax).toBe(0);
    });

    it.each([
        ['fixed withdrawal', {}],
        ['withdrawal set per year', Object.fromEntries(Array.from({ length: 18 }, (_, i) => [YEAR + i, Math.round(16_000 * CPI ** i)]))],
    ])('years ahead reaches the same end balance as the plan: %s', (_name, yearlyIncomeOverrides) => {
        for (const buckets of [{}, { enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 6 }]) {
            const inputs = { ...plan, ...buckets, yearlyIncomeOverrides };
            const base = calculateRetirementProjection(inputs);
            for (const years of [1, 3, 5]) {
                const future = buildFutureYearPlanInputs(inputs, base, years, YEAR);
                expect(future.monthlyNetIncomeDesired).toBe(18_000);
                expect(Math.abs(calculateRetirementProjection(future).balanceAtEnd / base.balanceAtEnd - 1)).toBeLessThan(0.005);
            }
        }
    });
});

describe('market drop tomorrow', () => {
    it('takes the loss off the accrued gain before the paid-in money', () => {
        const endWith = (initialRealGain) => computeCrashResilienceSummary({ ...plan, initialRealGain })
            .crashes.find((c) => c.id === 'tomorrow30').endBalance;
        const expected = (initialRealGain) => calculateRetirementProjection({ ...plan, currentSavings: 1_750_000, initialRealGain }).balanceAtEnd;
        expect(endWith(1_200_000)).toBeCloseTo(expected(450_000), 0);
        expect(endWith(300_000)).toBeCloseTo(expected(0), 0);
    });
});

describe('budget with inflation', () => {
    const budget = { items: [{ id: 'a', categoryId: 'food', label: 'a', amount: 12_000, frequency: 'monthly', isActive: true }] };

    it('the FIRE target does not change when the inflation switch is turned on', () => {
        const results = calculateRetirementProjection(plan);
        const metrics = (options) => computeFireAndSafetyMetrics(plan, results, summarizeBudgetData(budget, plan, undefined, undefined, options));
        const off = metrics({});
        const on = metrics({ inflationRate: 0.025 });
        expect(off.fireNumber).toBe(3_600_000);
        expect(on.fireNumber).toBe(3_600_000);
    });

    it('a plan that starts later reads the budget of its own calendar years', () => {
        const yearsAhead = 5;
        const future = buildFutureYearPlanInputs(plan, calculateRetirementProjection(plan), yearsAhead, YEAR);
        const now = summarizeBudgetData(budget, plan, undefined, undefined, { inflationRate: 0.025 });
        const later = summarizeBudgetData(budget, future, undefined, undefined, { inflationRate: 0.025, yearsAhead });
        const nowByYear = Object.fromEntries(now.yearlyComparison.map((r) => [r.year, r.budgetMonthly]));
        const full = later.yearlyComparison.filter((r) => nowByYear[r.year + yearsAhead]);
        expect(full.length).toBeGreaterThan(10);
        for (const r of full) expect(r.budgetMonthly).toBe(nowByYear[r.year + yearsAhead]);
        expect(later.today.budgetAvg).toBe(Math.round(12_000 * CPI ** yearsAhead));
    });
});

describe('moving the start age of a typed pension', () => {
    it('uses the return above inflation', () => {
        const shift = (age, options) => adjustPensionSourceStartAge({ ...typedPension, amount: 4_000 }, age, { currentAge: 48, officialAge: 67, ...options }).amount;
        const realRate = toRealRatePct(4, 2.5);
        for (const age of [60, 63, 70]) {
            expect(shift(age, { defaultReturnRate: 4, inflationRate: 2.5 })).toBe(shift(age, { defaultReturnRate: realRate }));
        }
        expect(shift(60, { defaultReturnRate: 4, inflationRate: 2.5 })).toBeGreaterThan(shift(60, { defaultReturnRate: 4 }));
    });
});

describe('pension counts from the age that was set', () => {
    const early = (source) => adjustPensionSourceStartAge(source, 60, { currentAge: 48, defaultReturnRate: 4, inflationRate: 2.5, officialAge: 67 });
    const sources = [pension('m', 65, 900_000), pension('p', 67, 1_000_000), nationalInsurance];
    const project = (pensionIncomeSources, extra = {}) => calculateRetirementProjection({ ...plan, ...extra, pensionIncomeSources });

    it('an early pension reduces the plan withdrawals; one from the end age on does not touch the plan', () => {
        const none = project([]).balanceAtEnd;
        expect(project(sources).balanceAtEnd).toBeCloseTo(none, 6);
        expect(project(sources.map((s) => (s.type === 'pension' ? early(s) : s))).balanceAtEnd).toBeGreaterThan(none + 500_000);
    });

    it('the old switch in a saved profile changes nothing', () => {
        const list = [early(pension('p', 67, 1_000_000))];
        expect(project(list, { includePensionInProjection: false }).balanceAtEnd)
            .toBe(project(list, { includePensionInProjection: true }).balanceAtEnd);
    });

    it('the pension never drops when the plan ends, and equals what the pension screens show', () => {
        const inputs = { ...plan, pensionIncomeSources: sources.map((s) => (s.type === 'pension' ? early(s) : s)) };
        const { rows } = buildRetirementJourney({ inputs, results: calculateRetirementProjection(inputs) });
        const model = buildPensionProjectionModel(inputs, { view: getPensionView(inputs) });
        const paid = rows.filter((r) => r.ageInt >= 60 && r.ageInt <= 72);
        expect(paid.length).toBeGreaterThan(10);
        paid.forEach((row, i) => {
            expect(row.pensionNetMonthly).toBeCloseTo(calculateIncomeAtAge(model.nonNISources, row.ageInt, model.baseParams).totalNet, -1);
            if (i > 0) expect(row.pensionNetMonthly).toBeGreaterThan(paid[i - 1].pensionNetMonthly);
            if (row.phase === 'bridge') {
                expect(row.status).toBe('healthy');
                expect(Math.abs(row.monthlyGap)).toBeLessThan(50);
            }
        });
    });

    it('money marked as already in the savings is not paid a second time', () => {
        const fund = (startAge, includedInSavings) => ({
            id: 'fund', name: 'fund', type: 'capital', isLumpSum: true, isTaxable: false, startAge, enabled: true, includedInSavings,
            amount: 300_000, currentAsset: { kind: 'provident', balance: 300_000, returnRate: 4, ageAtDate: 48 },
        });
        const none = project([]).balanceAtEnd;
        expect(project([fund(60, true)]).balanceAtEnd).toBeCloseTo(none, 6);
        expect(project([fund(60, false)]).balanceAtEnd).toBeGreaterThan(none + 300_000);
        const at67 = (included) => calculateRetirementIncomeSummary({
            incomeSources: [fund(67, included), nationalInsurance], retirementStartAge: 53, retirementEndAge: 65,
            capital: 1_000_000, monthlyExpenses: 0, capitalReturnRate: 0, currentAge: 48,
        }).milestones.find((m) => m.age === 67).accumulatedCapital;
        expect(at67(true)).toBe(1_000_000);
        expect(at67(false)).toBeGreaterThan(1_000_000);
    });

    it('an early pension lowers the portfolio draw, not the household spending', () => {
        const withEarly = sources.map((s) => (s.type === 'pension' ? early(s) : s));
        const none = project([]);
        const some = project(withEarly);
        expect(none.averageMonthlySpending).toBeCloseTo(none.averageNetWithdrawal, 6);
        expect(some.averageMonthlySpending).toBeCloseTo(18_000, 0);
        expect(some.averageNetWithdrawal).toBeLessThan(15_000);
        const today = (results) => toPurchasingPower(results, plan).averageMonthlySpending;
        expect(Math.abs(today(some) / today(none) - 1)).toBeLessThan(0.01);
        // Early pension card: pension + what is still drawn = the target
        const card = calculateRetirementIncomeSummary({
            incomeSources: withEarly, retirementStartAge: 53, retirementEndAge: 65, capital: some.balanceAtEnd,
            monthlyExpenses: some.averageMonthlySpending, capitalReturnRate: 4, currentAge: 48,
        }).earlyMilestones[0];
        expect(card.totalCombinedNetMonthly + card.remainingFromPortfolio).toBe(18_000);
    });

    it('a pension that starts in the middle of a plan year does not show as a shortfall', () => {
        const inputs = {
            ...plan, currentAge: 48.7, retirementStartAge: 53.7, retirementEndAge: 75,
            pensionIncomeSources: sources.map((s) => (s.type === 'pension' ? early(s) : s)),
        };
        const { rows } = buildRetirementJourney({ inputs, results: calculateRetirementProjection(inputs) });
        const planRows = rows.filter((r) => r.phase === 'bridge');
        planRows.forEach((r) => {
            expect(r.status).toBe('healthy');
            expect(r.monthlyGap).toBeGreaterThan(-50);
        });
        const age = (a) => planRows.find((r) => r.ageInt === a);
        expect(age(59).pensionNetMonthly).toBeGreaterThan(0);
        expect(age(59).pensionNetMonthly).toBeLessThan(age(60).pensionNetMonthly);
        expect(age(66).niMonthly).toBeGreaterThan(0);
        expect(age(66).niMonthly).toBeLessThan(age(67).niMonthly);
    });
});
