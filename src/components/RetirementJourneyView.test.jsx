import React from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import RetirementJourneyView from './RetirementJourneyView';
import { calculateRetirementProjection } from '../utils/calculator';

describe('RetirementJourneyView', () => {
    const inputs = {
        currentAge: 58,
        retirementStartAge: 60,
        retirementEndAge: 65,
        currentSavings: 2_000_000,
        monthlyContribution: 10_000,
        annualReturnRate: 6,
        inflationRate: 2,
        taxRate: 25,
        monthlyNetIncomeDesired: 18_000,
        withdrawalStrategy: 'fixed',
        pensionOfficialRetirementAge: 67,
        pensionInterestRate: 4,
        pensionIncomeSources: [
            { id: 'p1', type: 'pension', name: 'קרן פנסיה', startAge: 67, amount: 12_000, enabled: true },
        ],
    };

    const results = calculateRetirementProjection(inputs);
    const budgetData = {
        items: [{ id: 'b1', name: 'מחיה', amount: 15_000, frequency: 'monthly', status: 'active' }],
    };

    it('renders a single selected year card, uses הוצאות (not תקציב), and navigates with arrow keys', () => {
        render(
            <RetirementJourneyView
                inputs={inputs}
                results={results}
                budgetData={budgetData}
                language="he"
                isLight={true}
            />
        );

        const card = screen.getByTestId('journey-selected-year-card');
        expect(card).toBeTruthy();
        expect(card.textContent).toContain('שנה 1 מתוך');
        expect(screen.queryByText(/תקציב/)).toBeNull();

        // Step forward with Right Arrow key on keyboard (matches LTR chart timeline)
        fireEvent.keyDown(window, { key: 'ArrowRight' });
        expect(screen.getByTestId('journey-selected-year-card').textContent).toContain('שנה 2 מתוך');

        // Jump to Retirement (bridge) year and verify הכנסות מול הוצאות
        fireEvent.keyDown(window, { key: 'ArrowRight' });
        fireEvent.keyDown(window, { key: 'ArrowRight' });
        const bridgeText = screen.getByTestId('journey-selected-year-card').textContent;
        expect(bridgeText).toContain('סך הכנסות (נטו)');
        expect(bridgeText).toContain('סך הוצאות');

        // Step back with Left Arrow key
        fireEvent.keyDown(window, { key: 'ArrowLeft' });
        expect(screen.getByTestId('journey-selected-year-card').textContent).toContain('שנה 3 מתוך');
    });
});
