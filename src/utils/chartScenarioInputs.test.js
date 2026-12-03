import { describe, expect, it } from 'vitest';
import {
    applyChartScenarioInput,
    applyIncomeScenario,
    applyRateScenario,
} from './chartScenarioInputs';

describe('chart scenario inputs', () => {
    it('moves yearly income overrides by the same delta as the base income', () => {
        const inputs = {
            monthlyNetIncomeDesired: 14000,
            yearlyIncomeOverrides: {
                2030: 10000,
                2031: 18000,
            },
        };

        const result = applyIncomeScenario(inputs, 16000);

        expect(result.monthlyNetIncomeDesired).toBe(16000);
        expect(result.yearlyIncomeOverrides).toEqual({
            2030: 12000,
            2031: 20000,
        });
    });

    it('floors shifted yearly income overrides at a positive value', () => {
        const inputs = {
            monthlyNetIncomeDesired: 14000,
            yearlyIncomeOverrides: {
                2030: 1000,
            },
        };

        const result = applyIncomeScenario(inputs, 1000);

        expect(result.yearlyIncomeOverrides[2030]).toBe(1);
    });

    it('shifts variable rate maps by delta so center cell matches current inputs (H16)', () => {
        const inputs = {
            annualReturnRate: 5,
            variableRatesEnabled: true,
            variableRates: {
                2027: 3,
                2028: 7,
            },
        };

        const shifted = applyRateScenario(inputs, 'annualReturnRate', 6);
        expect(shifted.annualReturnRate).toBe(6);
        expect(shifted.variableRates).toEqual({
            2027: 4,
            2028: 8,
        });

        const unchanged = applyRateScenario(inputs, 'annualReturnRate', 5);
        expect(unchanged.variableRates).toEqual({
            2027: 3,
            2028: 7,
        });
    });

    it('routes income changes through schedule-aware logic', () => {
        const inputs = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: {
                2030: 25000,
            },
        };

        const result = applyChartScenarioInput(inputs, 'monthlyNetIncomeDesired', 18000);

        expect(result.monthlyNetIncomeDesired).toBe(18000);
        expect(result.yearlyIncomeOverrides[2030]).toBe(23000);
    });
});
