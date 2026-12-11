import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { IncomeScheduleModal } from '../IncomeScheduleModal';
import { summarizeBudgetData } from '../../utils/retirementSummary';

const MOCK_BUDGET_DATA = {
    items: [{ id: '1', name: 'Living', amount: 9430, frequency: 'monthly' }],
    yearAmounts: {},
    retirementYearTotals: {
        2027: 9500, 2028: 10200, 2029: 10300, 2030: 9600, 2031: 9700,
        2032: 8800, 2033: 8900, 2034: 9000, 2035: 9100, 2036: 9200,
        2037: 9300, 2038: 9400, 2039: 9500,
    },
};

vi.mock('../../contexts/ThemeContext', () => ({
    useTheme: () => ({ theme: 'dark', toggleTheme: vi.fn() }),
}));

vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({ currentUser: { uid: 'test-user' } }),
}));

vi.mock('../../utils/db', () => ({
    getBudgetItems: vi.fn(() => Promise.resolve(MOCK_BUDGET_DATA)),
}));

vi.mock('../../utils/budgetTargetSetting', () => ({
    useBudgetTargetPct: () => [75, vi.fn()],
}));

vi.mock('../../utils/displayPrefs', () => ({
    useDisplayPref: () => [true, vi.fn()],
}));

describe('IncomeScheduleModal 75% target flow', () => {
    it('applies 75% target with inflation, shows unsaved dot, saves overrides, and yields 0 years over 75% in summary', async () => {
        const baseInputs = {
            currentAge: 52.81,
            retirementStartAge: 53.7,
            retirementEndAge: 65,
            currentSavings: 4_630_000,
            monthlyContribution: 18_000,
            monthlyNetIncomeDesired: 14_000,
            annualReturnRate: 6,
            inflationRate: 1.6,
            taxRate: 25,
            yearlyIncomeOverrides: {},
        };

        let savedInputs = baseInputs;
        const setInputs = vi.fn((updater) => {
            savedInputs = typeof updater === 'function' ? updater(savedInputs) : updater;
        });
        const onClose = vi.fn();

        render(
            <IncomeScheduleModal
                isOpen={true}
                onClose={onClose}
                inputs={baseInputs}
                setInputs={setInputs}
                language="he"
                currency="₪"
                startYear={2027}
                endYear={2039}
            />
        );

        // Wait for budget data to load
        const apply75Btn = await waitFor(() => {
            const btn = screen.getByText('החל יעד 75%');
            expect(btn.disabled).toBe(false);
            return btn;
        });

        expect(screen.queryByTestId('income-schedule-unsaved-dot')).toBeNull();

        // Click "החל יעד 75%"
        fireEvent.click(apply75Btn);

        // Unsaved dot must appear on Save button
        expect(screen.getByTestId('income-schedule-unsaved-dot')).toBeTruthy();

        // Click "שמור"
        fireEvent.click(screen.getByText('שמור'));
        expect(setInputs).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(Object.keys(savedInputs.yearlyIncomeOverrides).length).toBeGreaterThan(0);

        // Verify saved overrides produce 0 years over 75% in summarizeBudgetData with 1.6% inflation
        const summary = summarizeBudgetData(MOCK_BUDGET_DATA, savedInputs, undefined, undefined, {
            targetRatio: 0.75,
            inflationRate: 0.016,
        });
        expect(summary.ratioOverYearsCount).toBe(0);
        expect(summary.pctOfTarget).toBe(75);
    });
});
