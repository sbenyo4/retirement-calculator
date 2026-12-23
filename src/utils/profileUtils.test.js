import { describe, it, expect } from 'vitest';
import { normalizeInputs, diffProfileData, getDetailedDiff } from './profileUtils';

describe('diffProfileData', () => {
    it('reports a scalar change with from/to values', () => {
        const changes = diffProfileData({ currentSavings: 500000 }, { currentSavings: 550000 });
        expect(changes).toEqual([{ field: 'currentSavings', from: 500000, to: 550000 }]);
    });

    it('ignores numeric changes below the float tolerance', () => {
        const changes = diffProfileData({ annualReturnRate: 5 }, { annualReturnRate: 5.00001 });
        expect(changes).toEqual([]);
    });

    it('detects date string changes within the same year (H18)', () => {
        const changes = diffProfileData({ birthdate: '1980-05-15' }, { birthdate: '1980-11-20' });
        expect(changes).toEqual([{ field: 'birthdate', from: '1980-05-15', to: '1980-11-20' }]);

        const detailed = getDetailedDiff({ birthdate: '1980-05-15' }, { birthdate: '1980-11-20' });
        expect(detailed).toHaveLength(1);
        expect(detailed[0]).toContain('birthdate');
    });

    it('treats numeric-equal string vs number as unchanged', () => {
        const changes = diffProfileData({ taxRate: '25' }, { taxRate: 25 });
        expect(changes).toEqual([]);
    });

    it('flags nested object/array changes generically without from/to', () => {
        const changes = diffProfileData(
            { lifeEvents: [{ id: 'a' }] },
            { lifeEvents: [{ id: 'a' }, { id: 'b' }] }
        );
        expect(changes).toEqual([{ field: 'lifeEvents', nested: true }]);
    });

    it('excludes global-pension fields from the diff', () => {
        const changes = diffProfileData(
            { pensionInterestRate: 3, pensionMaslekaSummary: { a: 1 }, pensionIncomeSources: [] },
            { pensionInterestRate: 4, pensionMaslekaSummary: { a: 2 }, pensionIncomeSources: [{ id: 'x' }] }
        );
        expect(changes).toEqual([{ field: 'pensionIncomeSources', nested: true }]);
    });

    it('treats a brand-new profile (no prev) as all fields added', () => {
        const changes = diffProfileData(null, { currentSavings: 100000 });
        expect(changes).toEqual([{ field: 'currentSavings', from: null, to: 100000 }]);
    });
});

describe('normalizeInputs', () => {
    it('should convert top-level numeric strings to numbers but allow empty targetEndBalance', () => {
        const data = {
            currentAge: "35",
            annualReturnRate: "5.5",
            targetEndBalance: ""
        };
        const normalized = normalizeInputs(data);
        expect(normalized.currentAge).toBe(35);
        expect(normalized.annualReturnRate).toBe(5.5);
        expect(normalized.targetEndBalance).toBe("");

        const dataWithBalance = { targetEndBalance: "1000000" };
        const normalizedWithBalance = normalizeInputs(dataWithBalance);
        expect(normalizedWithBalance.targetEndBalance).toBe(1000000);
    });

    it('should normalize nested variableRates objects (strings to numbers)', () => {
        const data = {
            annualReturnRate: 1, // Set base to 1 so these aren't pruned (especially the 0 fallback)
            variableRatesEnabled: true,
            variableRates: {
                "2024": "5",
                "2025": 4.5,
                "2026": "invalid"
            }
        };
        const normalized = normalizeInputs(data);
        expect(normalized.variableRates["2024"]).toBe(5);
        expect(normalized.variableRates["2025"]).toBe(4.5);
        expect(normalized.variableRates["2026"]).toBe(0); // fallback for NaN
    });

    it('should normalize bucket-specific rate objects', () => {
        const data = {
            safeVariableRates: { "2030": "2.5" },
            surplusVariableRates: { "2030": "8" }
        };
        const normalized = normalizeInputs(data);
        expect(normalized.safeVariableRates["2030"]).toBe(2.5);
        expect(normalized.surplusVariableRates["2030"]).toBe(8);
    });

    it('should fill missing fields with defaults', () => {
        const data = { currentAge: 40 };
        const normalized = normalizeInputs(data);
        expect(normalized.retirementStartAge).toBe(50); // Default
        expect(normalized.variableRates).toEqual({}); // Default
    });

    it('should default withdrawalStrategy to fixed if missing', () => {
        const data = {};
        const normalized = normalizeInputs(data);
        expect(normalized.withdrawalStrategy).toBe('fixed');
    });

    it('should prune rate objects that match the base rate', () => {
        const data = {
            annualReturnRate: 5,
            variableRates: { '2024': 5, '2025': 5 }
        };
        const normalized = normalizeInputs(data);
        // Both years match annualReturnRate=5, so object should be pruned to {}
        expect(normalized.variableRates).toEqual({});
    });

    it('should keep rate objects that have values differing from the base rate', () => {
        const data = {
            annualReturnRate: 5,
            variableRates: { '2024': 6, '2025': 5 }
        };
        const normalized = normalizeInputs(data);
        // 2024 differs, 2025 matches. Normalization keeps only the differing year.
        expect(normalized.variableRates).toEqual({ '2024': 6 });
    });

    it('should standardize null/undefined rate objects to {}', () => {
        const data = {
            variableRates: null,
            safeVariableRates: undefined
        };
        const normalized = normalizeInputs(data);
        expect(normalized.variableRates).toEqual({});
        expect(normalized.safeVariableRates).toEqual({});
    });

    it('should prune guest/ghost fields not present in DEFAULT_INPUTS', () => {
        const data = {
            currentAge: 30,
            ghostField: 'shouldBeRemoved'
        };
        const normalized = normalizeInputs(data);
        expect(normalized.ghostField).toBeUndefined();
    });

    it('should standardize birthDate casing to birthdate', () => {
        const data = {
            birthDate: '1990-01-01'
        };
        const normalized = normalizeInputs(data);
        expect(normalized.birthdate).toBe('1990-01-01');
    });

    it('should normalize lifeEvents structure and types', () => {
        const data = {
            lifeEvents: [{
                id: 123,
                name: "Legacy Event",
                amount: "5000",
                duration: "12",
                startDate: { month: "5", year: "2030" },
                reminder: { date: "2030-05-01", text: "Legacy reminder" }
            }]
        };
        const normalized = normalizeInputs(data);
        const event = normalized.lifeEvents[0];
        expect(event.id).toBe("123"); // converted to string
        expect(event.amount).toBe(5000); // converted to number
        expect(event.duration).toBe(12); // converted to number
        expect(event.startDate.month).toBe(5);
        expect(event.startDate.year).toBe(2030);
        expect(event.reminder).toEqual({ date: "2030-05-01", text: "Legacy reminder" });
    });

    it('should preserve additional income descriptions', () => {
        const normalized = normalizeInputs({
            additionalYearlyIncome: [{
                id: 1,
                description: 'Rental income',
                startYear: '2030',
                endYear: '2035',
                monthlyAmount: '4000',
                enabled: true
            }]
        });

        expect(normalized.additionalYearlyIncome[0]).toMatchObject({
            id: '1',
            description: 'Rental income',
            startYear: 2030,
            endYear: 2035,
            monthlyAmount: 4000,
            enabled: true
        });
    });

    it('should preserve yearly income overrides that differ from the base income', () => {
        const normalized = normalizeInputs({
            monthlyNetIncomeDesired: '26000',
            yearlyIncomeOverrides: {
                2027: '26000',
                2028: '30000',
                2029: 18000,
                bad: '31000'
            }
        });

        expect(normalized.yearlyIncomeOverrides).toEqual({
            2028: 30000,
            2029: 18000
        });
    });
});

describe('yearlyIncomeOverridesParked', () => {
    it('is kept in the profile (switched-off per-year income can be restored after reload)', () => {
        const out = normalizeInputs({ monthlyNetIncomeDesired: 14000, yearlyIncomeOverrides: {}, yearlyIncomeOverridesParked: { 2030: 12000, 2031: 'x', 2032: -5 } });
        expect(out.yearlyIncomeOverridesParked).toEqual({ 2030: 12000 });
        expect(normalizeInputs({}).yearlyIncomeOverridesParked).toEqual({});
    });
});
