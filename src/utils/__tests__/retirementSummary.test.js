import { describe, it, expect } from 'vitest';
import {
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

    it('ranks sensitivity drivers descending by impact spread', () => {
        const base = calculateRetirementProjection(sampleInputs);
        const drivers = computeTopSensitivityDrivers(sampleInputs, base.balanceAtEnd);
        expect(drivers.length).toBeGreaterThanOrEqual(4);
        for (let i = 1; i < drivers.length; i++) {
            expect(drivers[i - 1].spread).toBeGreaterThanOrEqual(drivers[i].spread);
        }
        // Return rate +1% should increase end balance
        const retDriver = drivers.find((d) => d.id === 'return');
        expect(retDriver.upside).toBeGreaterThan(0);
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
        // balanceAtEnd is already in today's real shekels (Fisher real return), so realEndBalance must not double-deflate
        expect(metrics.realEndBalance).toBe(Math.round(base.balanceAtEnd));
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
            baseYear
        );

        expect(summary.startYear).toBe(startYear);
        expect(summary.endYear).toBe(endYear);
        expect(summary.hasVariableIncome).toBe(true);
        expect(summary.overrideYearsCount).toBe(2);
        expect(summary.budgetVaries).toBe(true);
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
});
