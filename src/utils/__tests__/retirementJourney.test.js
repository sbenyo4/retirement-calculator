import { describe, expect, it } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
import { toPurchasingPower } from '../valueView';
import { buildRetirementJourney } from '../retirementJourney';
import { EVENT_TYPES } from '../../constants';

function makeBaseInputs(overrides = {}) {
    return {
        currentAge: 50,
        retirementStartAge: 60,
        retirementEndAge: 65,
        currentSavings: 1_500_000,
        monthlyContribution: 8_000,
        annualReturnRate: 6,
        inflationRate: 2,
        taxRate: 25,
        monthlyNetIncomeDesired: 18_000,
        withdrawalStrategy: 'fixed',
        pensionOfficialRetirementAge: 67,
        pensionInterestRate: 4,
        pensionIncomeSources: [
            {
                id: 'mgr1',
                type: 'pension',
                name: 'ביטוח מנהלים',
                startAge: 65,
                endAge: 67,
                amount: 9_000,
                enabled: true,
            },
            {
                id: 'p1',
                type: 'pension',
                name: 'קרן פנסיה',
                startAge: 67,
                amount: 12_000,
                enabled: true,
            },
            {
                id: 'ni1',
                type: 'nationalInsurance',
                name: 'ביטוח לאומי',
                startAge: 67,
                amount: 2_800,
                autoCalculated: false,
                enabled: true,
            },
        ],
        lifeEvents: [
            {
                id: 'ev1',
                type: EVENT_TYPES.ONE_TIME_INCOME,
                description: 'קרן השתלמות',
                amount: 200_000,
                startDate: { year: 2030, month: 6 },
                enabled: true,
            },
        ],
        ...overrides,
    };
}

describe('buildRetirementJourney', () => {
    it('builds all three phases from today through officialAge + 5, starting early pension at age 65', () => {
        const inputs = makeBaseInputs();
        const results = calculateRetirementProjection(inputs);
        const journey = buildRetirementJourney({
            inputs,
            results,
            now: new Date(2026, 0, 1),
        });

        expect(journey.rows.length).toBeGreaterThan(0);
        expect(journey.phases.accumulationCount).toBeGreaterThan(0);
        expect(journey.phases.bridgeCount).toBe(5); // ages 60..64
        expect(journey.phases.pensionCount).toBe(8); // ages 65..72 (official 67 + 5 = 72)
        expect(journey.journeyEndAge).toBe(72);

        const lastRow = journey.rows[journey.rows.length - 1];
        expect(lastRow.ageInt).toBe(72);
        expect(lastRow.phase).toBe('pension');
    });

    it('keeps income and expenses null during accumulation years (only deposits + life events)', () => {
        const inputs = makeBaseInputs();
        const results = calculateRetirementProjection(inputs);
        const journey = buildRetirementJourney({
            inputs,
            results,
            now: new Date(2026, 0, 1),
        });

        const accumRows = journey.rows.filter((r) => r.phase === 'accumulation');
        expect(accumRows.length).toBeGreaterThan(0);
        for (const row of accumRows) {
            expect(row.totalMonthlyIncome).toBeNull();
            expect(row.monthlyExpense).toBeNull();
            expect(row.monthlyGap).toBeNull();
            expect(row.status).toBe('accumulating');
        }

        const eventRow = journey.rows.find((r) => r.year === 2030);
        expect(eventRow).toBeDefined();
        expect(eventRow.events.some((e) => e.id === 'ev1')).toBe(true);
    });

    it('shows manager insurance at ages 65-66, switches to pension + NI at 67, and never counts portfolio interest as income', () => {
        const inputs = makeBaseInputs();
        // The screen passes results in the chosen view
        const results = toPurchasingPower(calculateRetirementProjection(inputs), inputs);
        const budgetData = {
            items: [
                { id: 'b1', name: 'מחיה', amount: 15_000, frequency: 'monthly', status: 'active' },
            ],
        };
        const journey = buildRetirementJourney({
            inputs,
            results,
            budgetData,
            purchasingPowerView: true,
            now: new Date(2026, 0, 1),
        });

        expect(journey.hasBudget).toBe(true);

        const age65 = journey.rows.find((r) => r.ageInt === 65);
        const age66 = journey.rows.find((r) => r.ageInt === 66);
        const age67 = journey.rows.find((r) => r.ageInt === 67);

        expect(age65?.phase).toBe('pension');
        expect(age65.activePensionSources.map((s) => s.name)).toEqual(['ביטוח מנהלים']);
        // The savings complete the pension up to the target
        expect(age65.portfolioNetMonthly).toBeGreaterThan(0);
        expect(age65.totalMonthlyIncome).toBe(age65.targetMonthlyIncome);
        expect(age65.totalMonthlyIncome).toBe(age65.portfolioNetMonthly + age65.pensionNetMonthly + age65.niMonthly + age65.additionalIncomeMonthly);
        expect(age65.interestEarned).toBeGreaterThan(0);

        expect(age66?.phase).toBe('pension');
        expect(age66.activePensionSources.map((s) => s.name)).toEqual(['ביטוח מנהלים']);

        expect(age67?.phase).toBe('pension');
        expect(age67.activePensionSources.map((s) => s.name)).toEqual(['קרן פנסיה', 'ביטוח לאומי']);
        expect(age67.pensionNetMonthly).toBeGreaterThan(0);
        expect(age67.niMonthly).toBe(2_800);
        expect(age67.monthlyExpense).toBe(15_000);
        // Total monthly income must equal ONLY actual income sources (never portfolio interest)
        expect(age67.totalMonthlyIncome).toBe(age67.portfolioNetMonthly + age67.pensionNetMonthly + age67.niMonthly + age67.additionalIncomeMonthly);
    });

    describe('CPI-linked pension income', () => {
        const rowAt = (age, { view, sources, ...overrides }) => {
            const inputs = makeBaseInputs({ ...overrides, ...(sources ? { pensionIncomeSources: sources } : {}) });
            return buildRetirementJourney({
                inputs,
                results: calculateRetirementProjection(inputs),
                purchasingPowerView: view === 'today',
                now: new Date(2026, 0, 1),
            }).rows.find((r) => r.ageInt === age);
        };

        it('keeps its purchasing power, and grows with the CPI in the account view', () => {
            for (const age of [67, 72]) {
                const today = rowAt(age, { view: 'today' });
                const account = rowAt(age, { view: 'account' });
                const cpi = Math.pow(1.02, age - 50);
                // National Insurance stays at today's known amount in both views
                expect(today.niMonthly).toBe(2_800);
                expect(account.niMonthly).toBe(2_800);
                const gross = (row) => row.activePensionSources.find((s) => s.type === 'pension').grossMonthly;
                expect(Math.abs(gross(account) - gross(today) * cpi)).toBeLessThan(2);
            }
        });

        it('deflates a pension projected from savings until it starts, then keeps it stable', () => {
            const sources = [{
                id: 'p1', type: 'pension', name: 'קרן פנסיה', startAge: 67, amount: 0, isTaxable: false, enabled: true,
                currentAsset: { kind: 'pension', balance: 1_000_000, returnRate: 4, coefficient: 200, ageAtDate: 50 },
            }];
            const expected = (1_000_000 * Math.pow(1.04 / 1.02, 17)) / 200;
            for (const age of [67, 72]) {
                const row = rowAt(age, { view: 'today', sources });
                expect(Math.abs(row.activePensionSources[0].grossMonthly - expected)).toBeLessThan(2);
            }
        });

        it('treats pension lump sums the same way', () => {
            const sources = [{
                id: 'g1', type: 'capital', name: 'גמל', startAge: 67, amount: 100_000, isLumpSum: true, isTaxable: false, enabled: true,
            }];
            expect(rowAt(67, { view: 'today', sources }).injectedCommutation).toBe(100_000);
            expect(rowAt(67, { view: 'account', sources }).injectedCommutation).toBe(Math.round(100_000 * Math.pow(1.02, 17)));
        });

        it('is the same in both views without inflation', () => {
            const today = rowAt(67, { view: 'today', inflationRate: 0 });
            expect(today.niMonthly).toBe(2_800);
            expect(rowAt(67, { view: 'account', inflationRate: 0 }).totalMonthlyIncome).toBe(today.totalMonthlyIncome);
        });
    });

    it('puts on the chart the balance at the age written on each row, the same as the summary cards', () => {
        const inputs = makeBaseInputs({
            currentAge: 52.3, retirementStartAge: 53.7, retirementEndAge: 60, currentSavings: 4_600_000,
            enableBuckets: true, bucketSafeRate: 3, bucketSurplusRate: 6,
        });
        inputs.pensionIncomeSources = [...inputs.pensionIncomeSources,
            { id: 'gemel', type: 'capital', name: 'גמל', startAge: 67, amount: 1_000_000, isLumpSum: true, enabled: true }];
        const results = calculateRetirementProjection(inputs);
        const { rows, summary } = buildRetirementJourney({ inputs, results });
        const at = (key) => rows.find((r) => r.milestones.some((m) => m.key === key));

        expect(at('ret_start').balanceAtAge).toBeCloseTo(summary.balanceAtRetirement, 0);
        expect(at('ret_start').safeBucketAtAge).toBeCloseTo(results.safeBucketAtRetirement, 0);
        expect(results.safeBucketAtRetirement).toBeGreaterThan(0);
        expect(at('bridge_end').balanceAtAge).toBeCloseTo(summary.balanceAtBridgeEnd, 0);
        // Capital paid at 67 is in the balance of age 67, not of 66
        const official = at('official_age');
        const lump = 1_000_000 * Math.pow(1.02, 67 - 52.3);
        expect(official.balanceAtAge - rows[rows.indexOf(official) - 1].endBalance).toBeCloseTo(lump, 0);
        expect(summary.savingYears).toBeCloseTo(1.4, 5);
    });

    it('handles empty or missing inputs safely', () => {
        const journey = buildRetirementJourney({ inputs: null, results: null });
        expect(journey.rows).toEqual([]);
        expect(journey.summary).toBeNull();
    });
});
