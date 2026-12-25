import { describe, expect, it } from 'vitest';
import { DEFAULT_INPUTS } from '../constants';
import { calculateRetirementProjection } from './calculator';
import { runEarlyPensionAnalysis } from './earlyPensionAnalysis';
import { calculateRetirementIncomeSummary, getPensionView } from './pensionCalculator';
import { simulatePostPlanSavings } from './postPlanSavings';
import { buildRetirementJourney } from './retirementJourney';
import { calculateTotalBalances } from './totalBalances';
import { toPurchasingPower } from './valueView';

const plan = {
    ...DEFAULT_INPUTS,
    currentAge: 48, manualAge: true, retirementStartAge: 53, retirementEndAge: 65,
    currentSavings: 2_500_000, monthlyContribution: 8_000, monthlyNetIncomeDesired: 18_000,
    annualReturnRate: 6, inflationRate: 2.5, taxRate: 25,
    pensionInterestRate: 4, pensionOfficialRetirementAge: 67, pensionIncomeSources: [],
};
const taxFree = (amount, startAge, extra) => ({ id: `p${startAge}`, name: 'p', type: 'pension', amount, startAge, enabled: true, isTaxable: false, ...extra });
const fromBalance = (id, startAge, balance) => ({
    id, name: id, type: 'pension', amount: 0, startAge, endAge: null, enabled: true, isTaxable: true,
    currentAsset: { kind: 'pension', balance, coefficient: 200, returnRate: 4, ageAtDate: 48, baseStartAge: startAge },
});
const fund = { id: 'fund', name: 'fund', type: 'capital', isLumpSum: true, isTaxable: false, startAge: 67, enabled: true, amount: 300_000, currentAsset: { kind: 'provident', balance: 300_000, returnRate: 4, ageAtDate: 48 } };
const results = (balance, basis = balance) => ({ balanceAtEnd: balance, history: [{ month: 204, age: 65, balance, taxBasis: basis }] });
const flat = { ...plan, inflationRate: 0, annualReturnRate: 0, pensionInterestRate: 0 };

describe('savings after the plan complete the pension up to the target', () => {
    it('draws exactly what is missing, and nothing once the pension covers the target', () => {
        const post = simulatePostPlanSavings({ inputs: { ...flat, pensionIncomeSources: [taxFree(12_000, 65), taxFree(6_000, 67)] }, results: results(1_000_000) });
        expect(post.at(65)).toMatchObject({ net: 6_000, gross: 6_000, tax: 0 });
        expect(post.at(67).balance).toBeCloseTo(1_000_000 - 24 * 6_000, 6);
        expect(post.at(90).balance).toBeCloseTo(1_000_000 - 24 * 6_000, 6);
        expect(post.depletedAtAge).toBeNull();
    });

    it('takes the tax on the profit part of the draw from the savings too', () => {
        const post = simulatePostPlanSavings({ inputs: { ...flat, pensionIncomeSources: [taxFree(12_000, 65)] }, results: results(1_000_000, 600_000) });
        // 40% of the savings is profit: 10% effective tax
        expect(post.at(65).net).toBeCloseTo(6_000, 6);
        expect(post.at(65).tax).toBeCloseTo(6_000 / 0.9 - 6_000, 6);
        expect(post.at(66).balance).toBeCloseTo(1_000_000 - 12 * 6_000 / 0.9, 4);
        const indexed = simulatePostPlanSavings({ inputs: { ...flat, inflationRate: 2 }, results: results(1_000_000, 600_000) });
        expect(indexed.at(66).tax / indexed.at(66).gross).toBeLessThan(0.1);
    });

    it('adds a pension surplus to the savings', () => {
        const post = simulatePostPlanSavings({ inputs: { ...flat, pensionIncomeSources: [taxFree(20_000, 65)] }, results: results(1_000_000) });
        expect(post.at(65)).toMatchObject({ net: 0, added: 2_000 });
        expect(post.at(66).balance).toBeCloseTo(1_024_000, 6);
    });

    it('the target stays fixed in shekels while the pension rises with the CPI', () => {
        const post = simulatePostPlanSavings({ inputs: { ...plan, pensionIncomeSources: [taxFree(8_000, 65)] }, results: results(3_000_000) });
        expect(post.at(75).spending).toBe(18_000);
        expect(post.at(66).net).toBeLessThan(post.at(65).net);
        expect(post.at(66).pension + post.at(66).net).toBeCloseTo(18_000, 6);
    });

    it('continues the target of the last plan year, not a leftover target of a later year', () => {
        const last = new Date().getFullYear() + 17;
        const history = [{ month: 204, age: 65, balance: 1, taxBasis: 1, calendarYear: last }];
        const post = simulatePostPlanSavings({ inputs: { ...flat, yearlyIncomeOverrides: { [last]: 15_000, [last + 1]: 30_000 } }, results: { balanceAtEnd: 2_000_000, history } });
        expect(post.at(66).spending).toBe(15_000);
    });

    it('other income comes before the savings, only in its years', () => {
        const year = new Date().getFullYear() + 19;
        const post = simulatePostPlanSavings({
            inputs: { ...flat, additionalYearlyIncome: [{ id: 1, startYear: year, endYear: year, monthlyAmount: 5_000, enabled: true }] },
            results: results(5_000_000),
        });
        const total = Array.from({ length: 6 }, (_, i) => post.year(i).additional).reduce((a, b) => a + b, 0);
        expect(total).toBe(60_000);
        expect(Array.from({ length: 6 }, (_, i) => post.year(i).net).reduce((a, b) => a + b, 0)).toBeCloseTo(6 * 12 * 18_000 - 60_000, 4);
    });

    it('when the savings run out the shortage is reported, and later surplus is saved again', () => {
        const inputs = { ...flat, pensionIncomeSources: [taxFree(12_000, 65), taxFree(10_000, 70)] };
        const post = simulatePostPlanSavings({ inputs, results: results(100_000) });
        expect(post.depletedAtAge).toBeCloseTo(65 + 16 / 12, 6);
        expect(post.at(68)).toMatchObject({ balance: 0, net: 0, unfunded: 6_000 });
        expect(post.at(71).balance).toBeCloseTo(12 * 4_000, 6);
        const rows = buildRetirementJourney({ inputs, results: { ...results(100_000), ranOutAtAge: null } }).rows;
        expect(rows.find((r) => r.phase === 'pension' && r.monthlyGap < -5_000)).toMatchObject({ status: 'deficit' });
    });

    it('a minimum yearly draw applies only above what is needed', () => {
        const run = (pct) => simulatePostPlanSavings({ inputs: { ...flat, pensionIncomeSources: [taxFree(12_000, 65)] }, results: results(3_000_000), minYearlyDrawPct: pct }).at(65).gross;
        expect(run(1)).toBeCloseTo(6_000, 6);
        expect(run(4)).toBeCloseTo(10_000, 6);
    });
});

describe('every screen shows the same savings after the plan', () => {
    const NI = { id: 'ni', name: 'ni', type: 'nationalInsurance', startAge: 67, endAge: null, enabled: true, autoCalculated: true, amount: 0, details: { contributionYears: 35 } };
    const buckets = { enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 7, bucketSafeAmount: 1_500_000 };
    const cases = [
        ['no pension', {}],
        ['short pension', { pensionIncomeSources: [taxFree(6_000, 60), NI] }],
        ['lump sum at 67', { pensionIncomeSources: [taxFree(6_000, 60), NI, fund] }],
        ['buckets until 70', { pensionIncomeSources: [taxFree(6_000, 60), NI], ...buckets, pensionRateStartAge: 70 }],
        ['savings run out', { pensionIncomeSources: [NI], currentSavings: 1_200_000, annualReturnRate: 5 }],
    ];
    it.each(cases.flatMap(([name, extra]) => [[name, false, extra], [name, true, extra]]))('%s (purchasing power: %s)', (_, today, extra) => {
        const inputs = { ...plan, ...extra };
        const account = calculateRetirementProjection(inputs);
        const shown = today ? toPurchasingPower(account, inputs) : account;
        const post = simulatePostPlanSavings({ inputs, results: shown });
        const at67 = post.toView(post.at(67).balance, 67, today);
        // The same account shekels whichever view the results came in
        expect(post.at(67).balance).toBeCloseTo(simulatePostPlanSavings({ inputs, results: account }).at(67).balance, 2);

        const { rows } = buildRetirementJourney({ inputs, results: shown, purchasingPowerView: today });
        const row = (age) => rows.find((r) => r.ageInt === age);
        expect(row(67).startBalance).toBeCloseTo(at67 - (extra.pensionIncomeSources?.includes(fund) ? row(67).injectedCommutation : 0), -1);
        const summary = calculateRetirementIncomeSummary({
            incomeSources: [...inputs.pensionIncomeSources, taxFree(0, 67, { id: 'marker' })], retirementStartAge: 53, retirementEndAge: 65,
            capital: shown.balanceAtEnd, monthlyExpenses: 18_000, postPlan: post, currentAge: 48,
            parameters: { officialRetirementAge: 67, currentAge: 48, pensionView: getPensionView(inputs, today) },
        });
        const milestone = summary.milestones.find((m) => m.age === 67);
        expect(milestone.accumulatedCapital).toBeCloseTo(at67, -1);
        expect(calculateTotalBalances({ inputs, accountResults: account, purchasingPower: today }).combined.official).toBeCloseTo(at67, -1);

        // Pension + draw = target on every row, unless the savings ran out
        [65, 66, 67, 70].forEach((age) => {
            const r = row(age);
            if (r.status === 'deficit') expect(r.endBalance).toBeCloseTo(0, 0);
            else expect(r.totalMonthlyIncome).toBeGreaterThanOrEqual(r.targetMonthlyIncome - 1);
            expect(r.startBalance + r.injectedCommutation + r.interestEarned - r.yearlyGrossWithdrawal + r.yearlySurplusAdded).toBeCloseTo(r.endBalance, -1);
        });
        const at65 = summary.milestones.find((m) => m.age === 65);
        if (post.depletedAtAge === null) expect(at65.savingsDraw.net).toBe(at65.monthlyDeficit);
    });

    it('early pension comparison: waiting as planned gives the same savings as the other screens', () => {
        const inputs = { ...plan, pensionIncomeSources: [fromBalance('p', 67, 1_500_000), NI] };
        const account = calculateRetirementProjection(inputs);
        const post = simulatePostPlanSavings({ inputs, results: account });
        const row = runEarlyPensionAnalysis(inputs).rows.find((r) => r.claimAge === 67);
        [65, 67, 75, 90].forEach((age) => expect(row.netWorthByAgeNom[age]).toBeCloseTo(post.at(age).balance, -1));
        const path = row.yearlyPath.find((p) => p.age === 66);
        expect(path.netPensionMonthly + path.portfolioDrawMonthly).toBe(path.livingExpenseMonthly);
    });

    it('fractional ages: a pension that starts in the middle of a year leaves no false deficit', () => {
        const inputs = { ...plan, currentAge: 48.7, retirementStartAge: 53.7, retirementEndAge: 65.5, pensionIncomeSources: [taxFree(6_000, 66.2), NI] };
        const account = calculateRetirementProjection(inputs);
        const { rows } = buildRetirementJourney({ inputs, results: account });
        const after = rows.filter((r) => r.phase === 'pension');
        expect(after.length).toBeGreaterThan(5);
        after.forEach((r) => { expect(r.status).toBe('healthy'); expect(r.monthlyGap).toBeGreaterThan(-50); });
    });
});
