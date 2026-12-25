import { describe, it, expect } from 'vitest';
import {
    budgetBreakEvenInflation,
    BUDGET_TARGET_RATIO,
    budgetInflationRate,
    buildBudgetIncomeByYear,
    comparePlanWithBudget,
    computeCrashResilienceSummary,
    computeFireAndSafetyMetrics,
    computeMonteCarloSuccessSummary,
    computeOneMoreYearAnalysis,
    computeTopSensitivityDrivers,
    summarizeBudgetData,
    summarizeChecklistData,
    summarizeLifeEvents,
    summarizePlanVsActual,
} from '../retirementSummary';
import { calculateRetirementProjection } from '../calculator';
import { applyResolvedWithdrawalTarget, runProjectionWithGoalSeek } from '../calculators/goalSeek.js';
import { DEFAULT_INPUTS } from '../../constants';

describe('retirementSummary utilities', () => {
    const sampleInputs = {
        ...DEFAULT_INPUTS,
        currentAge: 48,
        retirementStartAge: 58,
        retirementEndAge: 65,
        currentSavings: 3000000,
        monthlyContribution: 15000,
        monthlyNetIncomeDesired: 25000,
        annualReturnRate: 7,
        inflationRate: 2.5,
        taxRate: 25,
    };

    it('evaluates all 5 crash presets (4 historical + tomorrow -30%) at their worst start year', () => {
        const summary = computeCrashResilienceSummary(sampleInputs);
        expect(summary.totalCount).toBe(5);
        expect(summary.crashes).toHaveLength(5);
        expect(summary.crashes.some((c) => c.id === 'tomorrow30')).toBe(true);
        expect(summary.survivedCount).toBeGreaterThanOrEqual(0);
        expect(summary.survivedCount).toBeLessThanOrEqual(5);
        expect(summary.worstCrash).not.toBeNull();
        for (const c of summary.crashes) {
            expect(Number.isFinite(c.worstStartYear)).toBe(true);
        }
    });

    it('counts a fully paid plan ending at zero as funded, but rejects a missed one-time expense', () => {
        const now = new Date();
        const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
        const inputs = {
            ...sampleInputs,
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 61,
            currentSavings: 0,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 100,
            annualReturnRate: 0,
            inflationRate: 0,
            taxRate: 0,
            additionalYearlyIncome: [{ startYear: now.getFullYear(), endYear: now.getFullYear() + 2, monthlyAmount: 100 }],
        };
        const funded = calculateRetirementProjection(inputs);
        expect(funded.balanceAtEnd).toBe(0);
        expect(funded.ranOutAtAge).toBeNull();
        expect(computeCrashResilienceSummary(inputs).survivedCount).toBe(5);
        expect(computeMonteCarloSuccessSummary(inputs, 12).successCount).toBe(12);

        const withExpense = {
            ...inputs,
            currentSavings: 1200,
            lifeEvents: [{ enabled: true, type: 'oneTimeExpense', amount: 5000, startDate: { year: next.getFullYear(), month: next.getMonth() + 1 } }],
        };
        const missed = calculateRetirementProjection(withExpense);
        expect(missed.hasRetirementFundingShortfall).toBe(true);
        expect(missed.ranOutAtAge).toBeCloseTo(60 + 1 / 12);
        expect(computeCrashResilienceSummary(withExpense).survivedCount).toBe(0);
        expect(computeMonteCarloSuccessSummary(withExpense, 12).successCount).toBe(0);
        expect(computeFireAndSafetyMetrics(withExpense, missed).isCoastFire).toBe(false);
    });

    it('distinguishes funding the chosen strategy from covering the desired monthly income', () => {
        const year = new Date().getFullYear();
        const inputs = {
            ...sampleInputs,
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 61,
            currentSavings: 12000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 1000,
            annualReturnRate: 0,
            inflationRate: 0,
            taxRate: 0,
            withdrawalStrategy: 'interestOnly',
            additionalYearlyIncome: [{ startYear: year, endYear: year + 1, monthlyAmount: 300 }],
        };
        const projection = calculateRetirementProjection(inputs);
        expect(projection.hasRetirementFundingShortfall).toBe(false);
        expect(projection.averageNetWithdrawal).toBe(0);
        expect(projection.retirementIncomeCoverage).toEqual({
            totalMonths: 12,
            shortfallMonths: 12,
            totalShortfall: 8400,
        });
        const withdrawalRates = computeFireAndSafetyMetrics(inputs, projection);
        expect(withdrawalRates.swrGrossPct).toBe(0);
        expect(withdrawalRates.swrNetPct).toBe(0);
        expect(computeMonteCarloSuccessSummary(inputs, 12)).toMatchObject({
            successRatePct: 100,
            incomeTargetCoverageRatePct: 0,
        });

        const fixed = calculateRetirementProjection({ ...inputs, withdrawalStrategy: 'fixed' });
        expect(fixed.averageNetWithdrawal).toBe(700);
        expect(fixed.retirementIncomeCoverage.shortfallMonths).toBe(0);
    });

    it('uses the projected average withdrawal in the summary when income starts later', () => {
        const now = new Date();
        const incomeStart = new Date(now.getFullYear(), now.getMonth() + 13, 1);
        const inputs = {
            ...sampleInputs,
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 62,
            currentSavings: 12000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 100,
            annualReturnRate: 0,
            inflationRate: 0,
            taxRate: 0,
            lifeEvents: [{
                enabled: true,
                type: 'incomeChange',
                monthlyChange: 50,
                startDate: { year: incomeStart.getFullYear(), month: incomeStart.getMonth() + 1 },
            }],
        };
        const projection = calculateRetirementProjection(inputs);
        expect(projection.initialGrossWithdrawal).toBe(100);
        expect(projection.averageGrossWithdrawal).toBe(75);
        expect(computeFireAndSafetyMetrics(inputs, projection).swrGrossPct).toBe(7.5);
    });

    it('ranks sensitivity drivers descending by impact spread', () => {
        const base = calculateRetirementProjection(sampleInputs);
        const drivers = computeTopSensitivityDrivers(sampleInputs, base.balanceAtEnd);
        expect(drivers.length).toBeGreaterThanOrEqual(4);
        // Sorted by the largest single-direction effect
        for (let i = 1; i < drivers.length; i++) {
            expect(drivers[i - 1].impact).toBeGreaterThanOrEqual(drivers[i].impact);
        }
        // Return rate +1% should increase end balance
        const retDriver = drivers.find((d) => d.id === 'return');
        expect(retDriver.upside).toBeGreaterThan(0);
    });

    it('the earlier-retirement probe never goes below the current age (rounding to 0.1)', () => {
        // 54.53 − 0.79 = 53.74 → rounded 53.7, before today: used to throw and drop every driver
        const inputs = { ...sampleInputs, currentAge: 53.74, retirementStartAge: 54.53 };
        const base = calculateRetirementProjection(inputs);
        const drivers = computeTopSensitivityDrivers(inputs, base.balanceAtEnd);
        expect(drivers.length).toBeGreaterThanOrEqual(3);
        const age = drivers.find((d) => d.id === 'retAge');
        expect(age).toBeDefined();
        expect(age.downside).not.toBe(0);
    });

    it('labels one-sided drivers honestly (0% inflation, less than a year to retirement)', () => {
        // The inflation driver belongs to the legacy real-terms model
        const inputs = { ...sampleInputs, inflationRate: 0, currentAge: 57.5, retirementStartAge: 58, inflationModel: 'real' };
        const base = calculateRetirementProjection(inputs);
        const drivers = computeTopSensitivityDrivers(inputs, base.balanceAtEnd);
        const nominalInputs = { ...inputs, inflationModel: undefined };
        const nominalDrivers = computeTopSensitivityDrivers(nominalInputs, calculateRetirementProjection(nominalInputs).balanceAtEnd);
        expect(nominalDrivers.find((d) => d.id === 'inflation')).toBeUndefined();
        const infl = drivers.find((d) => d.id === 'inflation');
        expect(infl.he).toBe('אינפלציה (+0.5%)');
        expect(infl.upside).toBe(0);
        expect(infl.downside).toBeLessThan(0);
        const age = drivers.find((d) => d.id === 'retAge');
        expect(age.he).toBe('גיל פרישה (+שנה / −6 ח׳)');
    });

    it('includes One More Year driver even when less than 1 year from retirement', () => {
        const nearRetInputs = {
            ...sampleInputs,
            currentAge: 52.8,
            retirementStartAge: 53.7,
            retirementEndAge: 65,
        };
        const base = calculateRetirementProjection(nearRetInputs);
        const drivers = computeTopSensitivityDrivers(nearRetInputs, base.balanceAtEnd);
        const retAgeDriver = drivers.find((d) => d.id === 'retAge');
        expect(retAgeDriver).toBeDefined();
        expect(retAgeDriver.upside).toBeGreaterThan(0);

        const omy = computeOneMoreYearAnalysis(nearRetInputs, base);
        expect(omy).not.toBeNull();
        expect(omy.delayedRetAge).toBe(54.7);
        expect(omy.endBalanceGain).toBeGreaterThan(0);
        expect(omy.monthlyPerpetualGain).toBeGreaterThan(0);
    });

    it('computes FIRE status, 4% SWR, real purchasing power, and break-even return', () => {
        const base = calculateRetirementProjection(sampleInputs);
        const metrics = computeFireAndSafetyMetrics(
            sampleInputs,
            base,
            { targetAvg: 25000, fixedMonthly: 12000 },
            { netMonthly: 15000 }
        );
        expect(metrics).not.toBeNull();
        expect(metrics.fireNumber).toBe(25000 * 12 * 25);
        expect(metrics.swrGrossPct).toBeGreaterThan(0);
        expect(metrics.fourPctMonthlyGross).toBeGreaterThan(0);
        // In the default nominal model, realEndBalance deflates nominal balanceAtEnd back to today's purchasing power
        const expectedRealEnd = Math.round(
            base.balanceAtEnd / Math.pow(1 + sampleInputs.inflationRate / 100, sampleInputs.retirementEndAge - sampleInputs.currentAge)
        );
        expect(metrics.realEndBalance).toBe(expectedRealEnd);
        expect(metrics.nominalDesiredAtEnd).toBeGreaterThan(sampleInputs.monthlyNetIncomeDesired);
        expect(metrics.breakEvenReturn).not.toBeNull();
        expect(metrics.pensionCoversFixedPct).toBe(125);
        expect(metrics.pensionCoversTargetPct).toBe(60);

        // Non-fixed withdrawal strategy must still compute realistic maxSustainableMonthly (not blow up to 500k+)
        const fourPctInputs = { ...sampleInputs, withdrawalStrategy: 'four_percent' };
        const fourPctBase = calculateRetirementProjection(fourPctInputs);
        const fourPctMetrics = computeFireAndSafetyMetrics(fourPctInputs, fourPctBase);
        expect(fourPctMetrics.maxSustainableMonthly).toBeLessThan(200000);
    });

    it.each([
        { otherIncome: 0, spendingTarget: 180 },
        { otherIncome: 75, spendingTarget: 255 },
    ])('uses the exact zero-balance spending cap with $otherIncome of other monthly income', ({ otherIncome, spendingTarget }) => {
        const year = new Date().getFullYear();
        const inputs = {
            ...sampleInputs,
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 61,
            currentSavings: 2160,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 100,
            annualReturnRate: 0,
            inflationRate: 0,
            taxRate: 0,
            additionalYearlyIncome: [{ startYear: year, endYear: year + 1, monthlyAmount: otherIncome }],
        };
        const { projection } = runProjectionWithGoalSeek(inputs, { includeMonthlyBreakEven: true });
        const metrics = computeFireAndSafetyMetrics(inputs, projection);
        expect(projection.withdrawalAtZero).toEqual({
            monthlySpendingTarget: spendingTarget,
            averageNetWithdrawal: 180,
            balanceAtEnd: 0,
        });
        expect(metrics.maxSustainableMonthly).toBe(spendingTarget);
        expect(metrics.spendingHeadroom).toBe(spendingTarget - 100);
        expect(computeFireAndSafetyMetrics(inputs, calculateRetirementProjection(inputs)).maxSustainableMonthly).toBe(spendingTarget);

        const replay = calculateRetirementProjection({ ...inputs, monthlyNetIncomeDesired: spendingTarget });
        expect(replay.balanceAtEnd).toBe(0);
        expect(replay.hasRetirementFundingShortfall).toBe(false);
        expect(calculateRetirementProjection({
            ...inputs, monthlyNetIncomeDesired: spendingTarget + 1,
        }).hasRetirementFundingShortfall).toBe(true);
    });

    it('summarizes active budget items vs desired monthly target', () => {
        const summary = summarizeBudgetData({
            items: [
                { id: 'rent', amount: 6000, frequency: 'monthly', isFixed: true, enabled: true },
                { id: 'food', amount: 4000, frequency: 'monthly', isFixed: false, enabled: true },
                { id: 'vacation', amount: 12000, frequency: 'annual', isFixed: false, enabled: true },
                { id: 'disabled', amount: 9999, frequency: 'monthly', enabled: false },
            ],
        }, 15000);
        expect(summary.hasData).toBe(true);
        expect(summary.itemCount).toBe(3);
        expect(summary.totalMonthly).toBe(11000);
        expect(summary.fixedMonthly).toBe(6000);
        expect(summary.variableMonthly).toBe(5000);
        expect(summary.diffVsTarget).toBe(4000);
        expect(summary.pctOfTarget).toBe(73);
    });

    it('compares each budget year with the resolved spending target, including external income', () => {
        const year = new Date().getFullYear();
        const inputs = {
            ...sampleInputs,
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 61,
            currentSavings: 12000,
            monthlyContribution: 0,
            monthlyNetIncomeDesired: 100,
            annualReturnRate: 0,
            inflationRate: 0,
            taxRate: 0,
            targetEndBalance: '0',
            yearlyIncomeOverrides: { [year]: 200, [year + 1]: 200 },
            additionalYearlyIncome: [{ startYear: year, endYear: year + 1, monthlyAmount: 250 }],
        };
        const { projection } = runProjectionWithGoalSeek(inputs);
        const effective = applyResolvedWithdrawalTarget(inputs, projection.goalSeekBaseWithdrawal);
        const budget = summarizeBudgetData({}, effective);
        expect(projection.averageNetWithdrawal).toBe(1000);
        expect(budget.targetAvg).toBe(1250);
        expect(budget.hasVariableIncome).toBe(false);
        expect(inputs.yearlyIncomeOverrides).toEqual({ [year]: 200, [year + 1]: 200 });
    });

    it('uses per-year totals saved by the budget screen (spending that changes with age) for the average', () => {
        const baseYear = 2030;
        const inputs = { ...sampleInputs, currentAge: 60, retirementStartAge: 60, retirementEndAge: 62, monthlyNetIncomeDesired: 10000 };
        const budgetData = {
            items: [{ id: 'food', amount: 8000, frequency: 'monthly', enabled: true }],
            // e.g. retirement adjustments and a drop with age, as computed on the budget screen
            retirementYearTotals: { 2030: 12000, 2031: 9000, 2032: 6000 },
        };
        const summary = summarizeBudgetData(budgetData, inputs, baseYear, 1);
        expect(summary.yearlyComparison.map(r => r.budgetMonthly)).toEqual([12000, 9000, 6000]);
        // 11 + 12 + 1 months, month-weighted
        expect(summary.budgetAvg).toBe(Math.round((12000 * 11 + 9000 * 12 + 6000) / 24));
        expect(summary.deficitYearsCount).toBe(1); // only 2030 is above the 10K target
        // Left over per year = (target − budget) × months, plus a running total
        expect(summary.yearlyComparison.map(r => r.yearDiff)).toEqual([-2000 * 11, 1000 * 12, 4000]);
        expect(summary.yearlyComparison.map(r => r.cumulativeDiff)).toEqual([-22000, -10000, -6000]);
        expect(summary.totalDiff).toBe(-6000);
        // Years without a saved total fall back to the items themselves
        const partial = summarizeBudgetData({ ...budgetData, retirementYearTotals: { 2030: 12000 } }, inputs, baseYear, 1);
        expect(partial.yearlyComparison.map(r => r.budgetMonthly)).toEqual([12000, 8000, 8000]);
    });

    it('with budget inflation on, grows the budget (not the target) each year and keeps today\'s prices beside it', () => {
        const baseYear = 2030;
        const inputs = { ...sampleInputs, currentAge: 60, retirementStartAge: 60, retirementEndAge: 62, monthlyNetIncomeDesired: 10000, inflationRate: 2 };
        const budgetData = {
            items: [{ id: 'food', amount: 8000, frequency: 'monthly', enabled: true }],
            retirementYearTotals: { 2030: 12000, 2031: 9000, 2032: 6000 },
        };
        const plain = summarizeBudgetData(budgetData, inputs, baseYear, 1);
        expect(plain.today).toBeNull();
        expect(plain.inflationRate).toBe(0);
        const rate = budgetInflationRate(inputs, 'he');
        expect(rate).toBeCloseTo(0.02);
        expect(budgetInflationRate({ inflationRate: 0 }, 'he')).toBe(0); // no inflation in the parameters = none in the budget
        expect(summarizeBudgetData(budgetData, { ...inputs, inflationRate: 0 }, baseYear, 1, { inflationRate: budgetInflationRate({ inflationRate: 0 }) }).today).toBeNull();
        const infl = summarizeBudgetData(budgetData, inputs, baseYear, 1, { inflationRate: rate });
        const budgets = infl.yearlyComparison.map(r => r.budgetMonthly);
        expect(budgets[0]).toBeCloseTo(12000, 0);
        expect(budgets[1]).toBeCloseTo(9000 * 1.02, 0);
        expect(budgets[2]).toBeCloseTo(6000 * 1.02 ** 2, 0);
        expect(infl.yearlyComparison.map(r => r.targetMonthly)).toEqual(plain.yearlyComparison.map(r => r.targetMonthly));
        expect(infl.budgetAvg).toBeGreaterThan(plain.budgetAvg);
        expect(infl.totalDiff).toBeLessThan(plain.totalDiff);
        // Today's-prices summary is the same as with the switch off
        expect(infl.today.budgetAvg).toBe(plain.budgetAvg);
        expect(infl.today.totalDiff).toBe(plain.totalDiff);
    });

    it('finds the yearly inflation at which spending first goes above the fixed target', () => {
        const baseYear = 2030;
        const inputs = { ...sampleInputs, currentAge: 60, retirementStartAge: 60, retirementEndAge: 62, monthlyNetIncomeDesired: 10000 };
        const budgetData = {
            items: [{ id: 'food', amount: 8000, frequency: 'monthly', enabled: true }],
            retirementYearTotals: { 2030: 8000, 2031: 9000, 2032: 6000 },
        };
        const be = budgetBreakEvenInflation(budgetData, inputs, baseYear, 1);
        // 2031: 9,000 × (1+r) > 10,000 → r ≈ 11.1%; 2032 would need ≈ 29.1%
        expect(be.firstYear).toBe(2031);
        expect(be.firstYearRate).toBeCloseTo(10000 / 9000 - 1, 4);
        // At the total break-even rate the total over all years is about zero
        const atTotal = summarizeBudgetData(budgetData, inputs, baseYear, 1, { inflationRate: be.totalRate });
        expect(Math.abs(atTotal.totalDiff)).toBeLessThan(50);
        expect(be.totalRate).toBeGreaterThan(be.firstYearRate);
        // Already above the target without inflation
        const over = budgetBreakEvenInflation({ ...budgetData, retirementYearTotals: { 2030: 12000, 2031: 9000, 2032: 6000 } }, inputs, baseYear, 1);
        expect(over.firstYearRate).toBe(0);
        expect(over.firstYear).toBe(2030);
    });

    it('marks the years above the spending goal (a setting, default 75%) and finds the inflation that crosses it', () => {
        const baseYear = 2030;
        const inputs = { ...sampleInputs, currentAge: 60, retirementStartAge: 60, retirementEndAge: 62, monthlyNetIncomeDesired: 10000 };
        const budgetData = {
            items: [{ id: 'food', amount: 6000, frequency: 'monthly', enabled: true }],
            retirementYearTotals: { 2030: 6000, 2031: 7500, 2032: 6500 },
        };
        expect(BUDGET_TARGET_RATIO).toBe(0.75);
        // Default goal 75%: only 2031 (75%) is not above it
        expect(summarizeBudgetData(budgetData, inputs, baseYear, 1).ratioOverYearsCount).toBe(0);
        const s = summarizeBudgetData(budgetData, inputs, baseYear, 1, { targetRatio: 0.7 });
        expect(s.targetRatio).toBe(0.7);
        expect(s.yearlyComparison.map(r => r.pctOfTarget)).toEqual([60, 75, 65]);
        expect(s.yearlyComparison.map(r => r.overRatio)).toEqual([false, true, false]);
        expect(s.ratioOverYearsCount).toBe(1);
        expect(s.firstRatioOverYear).toBe(2031);
        expect(s.deficitYearsCount).toBe(0);
        // Within 70% every year: 2032 crosses 7,000 at 6,500 × (1+r)^2 → r ≈ 3.8%; 2031 is already over
        const within = { ...budgetData, retirementYearTotals: { 2030: 6000, 2031: 6900, 2032: 6500 } };
        const be = budgetBreakEvenInflation(within, inputs, baseYear, 1, { ratio: 0.7 });
        expect(be.firstYear).toBe(2031);
        expect(be.firstYearRate).toBeCloseTo(7000 / 6900 - 1, 4);
        expect(be.totalRate).toBeUndefined();
    });

    it('FIRE metrics use the budget average as planned spending when a budget exists', () => {
        const results = calculateRetirementProjection(sampleInputs);
        const withBudget = computeFireAndSafetyMetrics(sampleInputs, results, { hasData: true, budgetAvg: 20000, targetAvg: 25000 });
        const noBudget = computeFireAndSafetyMetrics(sampleInputs, results, { hasData: false, budgetAvg: 0, targetAvg: 25000 });
        expect(withBudget.fireNumber).toBe(20000 * 12 * 25);
        expect(noBudget.fireNumber).toBe(25000 * 12 * 25);
    });

    it('tracks multi-year budget changes (loan payoffs, yearAmounts) vs yearlyIncomeOverrides', () => {
        const baseYear = new Date().getFullYear();
        const startYear = baseYear + 2;
        const endYear = baseYear + 5;
        const summary = summarizeBudgetData(
            {
                items: [
                    { id: 'living', amount: 15000, frequency: 'monthly', isFixed: false, enabled: true },
                    {
                        id: 'mortgage',
                        type: 'loan',
                        enabled: true,
                        tracks: [{ amount: 6000, endDate: `${startYear + 1}-12` }],
                    },
                ],
                yearAmounts: {
                    [startYear]: { living: { amount: 18000 } },
                },
            },
            {
                ...sampleInputs,
                currentAge: 50,
                retirementStartAge: 52,
                retirementEndAge: 55,
                manualAge: true,
                monthlyNetIncomeDesired: 20000,
                yearlyIncomeOverrides: {
                    [startYear]: 22000,
                    [endYear]: 17000,
                },
            },
            baseYear,
            6
        );

        expect(summary.startYear).toBe(startYear);
        expect(summary.endYear).toBe(endYear);
        expect(summary.hasVariableIncome).toBe(true);
        expect(summary.overrideYearsCount).toBe(2);
        expect(summary.budgetVaries).toBe(true);
        expect(summary.monthsCount).toBe(36);
        expect(summary.yearlyComparison.map(row => row.months)).toEqual([6, 12, 12, 6]);
        expect(summary.targetAvg).toBe(19833);
        expect(summary.budgetAvg).toBe(21000);
        // startYear: living=18000 + mortgage=6000 = 24000 vs target 22000 -> deficit -2000
        // startYear+1: living carries forward (18000) + mortgage=6000 = 24000 vs target 20000 -> deficit -4000 (worst)
        expect(summary.firstYear.budgetMonthly).toBe(24000);
        expect(summary.firstYear.targetMonthly).toBe(22000);
        expect(summary.deficitYearsCount).toBeGreaterThanOrEqual(2);
        expect(summary.worstYear.year).toBe(startYear + 1);
        expect(summary.worstYear.diff).toBe(-4000);
        // endYear: mortgage ended -> living=18000 (dropped by 6000) vs target 17000
        expect(summary.lastYear.budgetMonthly).toBe(18000);
        expect(summary.lastYear.targetMonthly).toBe(17000);
    });

    it('excludes a year with no retirement month when the first withdrawal is in January', () => {
        const budget = summarizeBudgetData({}, {
            currentAge: 60,
            retirementStartAge: 60,
            retirementEndAge: 60 + 1 / 12,
            monthlyNetIncomeDesired: 100,
            yearlyIncomeOverrides: { 2026: 100, 2027: 900 },
        }, 2026, 12);

        expect(budget.yearlyComparison).toHaveLength(1);
        expect(budget.firstYear).toMatchObject({ year: 2027, months: 1, targetMonthly: 900 });
        expect(budget.monthsCount).toBe(1);
        expect(budget.targetAvg).toBe(900);
    });

    it('summarizes checklist progress and prioritizes urgent open items', () => {
        const summary = summarizeChecklistData({
            categories: [
                {
                    id: 'tax',
                    items: [
                        { id: 'a', title: 'Form 161d', priority: 'critical' },
                        { id: 'b', title: 'Check fees', priority: 'low' },
                        { id: 'c', title: 'Done item', priority: 'high' },
                        { id: 'd', title: 'Dismissed item', priority: 'critical' },
                    ],
                },
            ],
            checkedItems: ['c'],
            dismissedItems: [{ id: 'd' }],
        });
        expect(summary.hasData).toBe(true);
        expect(summary.total).toBe(3);
        expect(summary.done).toBe(1);
        expect(summary.open).toBe(2);
        expect(summary.pctDone).toBe(33);
        expect(summary.urgentCount).toBe(1);
        expect(summary.topOpenItems[0].id).toBe('a');
    });

    it('computes deterministic Monte Carlo success rate, lifeEvents totals, and plan vs actual', () => {
        const mc = computeMonteCarloSuccessSummary(sampleInputs, 60);
        expect(mc.successRatePct).toBeGreaterThanOrEqual(0);
        expect(mc.successRatePct).toBeLessThanOrEqual(100);

        const nextYear = new Date().getFullYear() + 1;
        const evSummary = summarizeLifeEvents([
            { id: '1', type: 'oneTimeExpense', amount: 150000, enabled: true, description: 'Car', startDate: { year: nextYear, month: 6 } },
            { id: '2', type: 'oneTimeIncome', amount: 250000, enabled: true, description: 'Bonus', startDate: { year: nextYear + 1, month: 1 } },
            { id: '3', type: 'oneTimeExpense', amount: 50000, enabled: false, description: 'Disabled', startDate: { year: nextYear, month: 1 } },
        ], 48, 65);
        expect(evSummary.activeCount).toBe(2);
        expect(evSummary.totalExpenses).toBe(150000);
        expect(evSummary.totalIncome).toBe(250000);
        expect(evSummary.netImpact).toBe(100000);
        expect(evSummary.upcoming.description).toBe('Car');

        const sixMonthsAgo = Date.now() - (6 * 30.4375 * 86400000);
        const planActual = summarizePlanVsActual(
            [{ createdAt: sixMonthsAgo, data: { currentSavings: 1000000, monthlyContribution: 10000, annualReturnRate: 6 } }],
            { currentSavings: 1120000 }
        );
        expect(planActual.hasData).toBe(true);
        expect(planActual.onTrack).toBe(true);
        expect(planActual.delta).toBeGreaterThan(0);
    });

    it('builds per-year withdrawal amounts from budget items with optional percentage buffer', () => {
        const budgetData = {
            items: [
                { id: 'rent', amount: 6000, frequency: 'monthly', status: 'active' },
                { id: 'food', amount: 4000, frequency: 'monthly', status: 'active' },
                {
                    id: 'mortgage',
                    type: 'loan',
                    status: 'active',
                    tracks: [{ id: 't1', amount: 5000, endDate: '2030-12-31' }],
                },
                { id: 'paused_item', amount: 9000, frequency: 'monthly', status: 'paused' },
            ],
            yearAmounts: {},
        };

        const exact = buildBudgetIncomeByYear(budgetData, [2030, 2031], { bufferPct: 0, baseYear: 2026 });
        expect(exact.hasBudget).toBe(true);
        expect(exact.usesSavedRetirementTotals).toBe(false);
        expect(exact.rawByYear).toEqual({ 2030: 15000, 2031: 10000 });
        expect(exact.byYear).toEqual({ 2030: 15000, 2031: 10000 });
        expect(exact.avgRaw).toBe(12500);
        expect(exact.avgWithBuffer).toBe(12500);

        const buffered = buildBudgetIncomeByYear(budgetData, [2030, 2031], { bufferPct: 10, baseYear: 2026 });
        expect(buffered.byYear).toEqual({ 2030: 16500, 2031: 11000 });
        expect(buffered.avgRaw).toBe(12500);
        expect(buffered.avgWithBuffer).toBe(13750);

        const withSavedRetirementTotals = buildBudgetIncomeByYear(
            { ...budgetData, retirementYearTotals: { 2030: 18000 } },
            [2030, 2031],
            { bufferPct: 5, baseYear: 2026 }
        );
        expect(withSavedRetirementTotals.usesSavedRetirementTotals).toBe(true);
        // Years after the last saved one carry its total forward
        expect(withSavedRetirementTotals.rawByYear).toEqual({ 2030: 18000, 2031: 18000 });
        expect(withSavedRetirementTotals.byYear).toEqual({ 2030: 18900, 2031: 18900 });

        expect(buildBudgetIncomeByYear(null, [2030]).hasBudget).toBe(false);
        expect(buildBudgetIncomeByYear({ items: [] }, [2030]).hasBudget).toBe(false);
    });

    it('compares current retirement plan against budget + buffer withdrawal scenario', () => {
        const nowYear = new Date().getFullYear();
        const years = Array.from({ length: 12 }, (_, idx) => nowYear + 10 + idx);
        const budgetData = {
            items: [
                { id: 'base', amount: 18000, frequency: 'monthly', status: 'active' },
            ],
            yearAmounts: {},
        };

        const exactBudgetPlan = buildBudgetIncomeByYear(budgetData, years, { bufferPct: 0, baseYear: nowYear });
        const bufferedBudgetPlan = buildBudgetIncomeByYear(budgetData, years, { bufferPct: 15, baseYear: nowYear });

        const cmpExact = comparePlanWithBudget(sampleInputs, exactBudgetPlan);
        const cmpBuffered = comparePlanWithBudget(sampleInputs, bufferedBudgetPlan);

        expect(cmpExact).not.toBeNull();
        // sampleInputs desires 25,000/mo vs 18,000/mo budget → lower spending yields higher end balance & lower required capital
        expect(cmpExact.delta.balanceAtEnd).toBeGreaterThan(0);
        expect(cmpExact.delta.requiredCapitalAtRetirement).toBeLessThan(0);
        expect(cmpExact.delta.surplus).toBeGreaterThan(0);
        expect(cmpExact.budget.balanceAtEnd).toBeCloseTo(cmpExact.baseline.balanceAtEnd + cmpExact.delta.balanceAtEnd, 2);

        // Adding +15% buffer (20,700/mo) reduces end balance compared to exact 0% budget (18,000/mo)
        expect(cmpBuffered.budget.balanceAtEnd).toBeLessThan(cmpExact.budget.balanceAtEnd);
        expect(cmpBuffered.budget.requiredCapitalAtRetirement).toBeGreaterThan(cmpExact.budget.requiredCapitalAtRetirement);
        expect(comparePlanWithBudget(sampleInputs, { hasBudget: false })).toBeNull();
    });

    it('computeTopSensitivityDrivers does not throw when monthlyNetIncomeDesired <= 2000', () => {
        const lowSpendInputs = { ...sampleInputs, monthlyNetIncomeDesired: 1500 };
        const base = calculateRetirementProjection(lowSpendInputs);
        expect(() => computeTopSensitivityDrivers(lowSpendInputs, base.balanceAtEnd)).not.toThrow();
        const drivers = computeTopSensitivityDrivers(lowSpendInputs, base.balanceAtEnd);
        expect(drivers.some((d) => d.id === 'spending')).toBe(true);
    });
});
