import { describe, expect, it } from 'vitest';
import { calculateRetirementProjection } from '../calculator';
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
        const results = calculateRetirementProjection(inputs);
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
        expect(age65.totalMonthlyIncome).toBe(age65.pensionNetMonthly + age65.niMonthly + age65.additionalIncomeMonthly);
        expect(age65.interestEarned).toBeGreaterThan(0);

        expect(age66?.phase).toBe('pension');
        expect(age66.activePensionSources.map((s) => s.name)).toEqual(['ביטוח מנהלים']);

        expect(age67?.phase).toBe('pension');
        expect(age67.activePensionSources.map((s) => s.name)).toEqual(['קרן פנסיה', 'ביטוח לאומי']);
        expect(age67.pensionNetMonthly).toBeGreaterThan(0);
        expect(age67.niMonthly).toBe(2_800);
        expect(age67.monthlyExpense).toBe(15_000);
        // Total monthly income must equal ONLY actual income sources (never portfolio interest)
        expect(age67.totalMonthlyIncome).toBe(age67.pensionNetMonthly + age67.niMonthly + age67.additionalIncomeMonthly);
    });

    it('handles empty or missing inputs safely', () => {
        const journey = buildRetirementJourney({ inputs: null, results: null });
        expect(journey.rows).toEqual([]);
        expect(journey.summary).toBeNull();
    });
});
