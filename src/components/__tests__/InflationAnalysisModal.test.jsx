import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import InflationAnalysisModal from '../InflationAnalysisModal';

vi.mock('../../contexts/ThemeContext', () => ({
    useTheme: () => ({ theme: 'dark', toggleTheme: vi.fn() }),
}));

vi.mock('react-chartjs-2', () => ({
    Bar: ({ data }) => <div data-testid="mock-bar-chart">{data?.labels?.length || 0}</div>,
    Line: ({ data }) => <div data-testid="mock-line-chart">{data?.labels?.length || 0}</div>,
}));

const SAMPLE_INPUTS = {
    currentAge: 53,
    retirementStartAge: 54,
    retirementEndAge: 65,
    currentSavings: 4_600_000,
    monthlyContribution: 15_000,
    monthlyNetIncomeDesired: 14_000,
    annualReturnRate: 6,
    inflationRate: 2,
    taxRate: 25,
    enableBuckets: true,
    bucketSafeRate: 3,
    bucketSurplusRate: 6,
    safeBucketPct: 25,
    withdrawalStrategy: 'fixed',
    inflationModel: 'nominal',
};

describe('InflationAnalysisModal', () => {
    beforeEach(() => {
        vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 503 })));
    });

    it('renders cleanly inside DraggableWindow, switches all tabs/modes, and applies inflation', () => {
        const onClose = vi.fn();
        const onApplyInflation = vi.fn();

        render(
            <InflationAnalysisModal
                isOpen={true}
                onClose={onClose}
                inputs={SAMPLE_INPUTS}
                onApplyInflation={onApplyInflation}
                language="he"
            />
        );

        expect(screen.getByTestId('inflation-analysis-modal')).toBeTruthy();
        expect(screen.getByText('ניתוח אינפלציה היסטורית ותכנון עתידי')).toBeTruthy();
        expect(screen.getByTestId('mock-bar-chart')).toBeTruthy();

        // Default tab is now rolling windows: verify all-windows table & Multi-Horizon Comparison table
        expect(screen.getByText('השוואת אורכי טווח במקביל')).toBeTruthy();

        // Change horizon selector to 20 years and back to plan
        const horizonSelect = screen.getByLabelText('אופק:');
        fireEvent.change(horizonSelect, { target: { value: '20' } });
        expect(horizonSelect.value).toBe('20');
        fireEvent.change(horizonSelect, { target: { value: 'plan' } });

        // Switch to Year-by-Year tab
        fireEvent.click(screen.getByText('שנה אחר שנה'));
        expect(screen.getByTestId('mock-bar-chart')).toBeTruthy();

        // Switch to Decades + Wave tab & verify Trailing Periods table
        fireEvent.click(screen.getByText('עשורים + גל אינפלציה'));
        expect(screen.getByText('חלוקה לפי עשורים')).toBeTruthy();
        expect(screen.getByText('חלונות זמן אחורה (תקופות עדכניות)')).toBeTruthy();
        expect(screen.getByText('סימולטור גל אינפלציה זמני בתחילת הפרישה')).toBeTruthy();

        // Switch to Sensitivity tab
        fireEvent.click(screen.getByText('השפעה על התוכנית שלך'));
        expect(screen.getByText('יתרה סופית (נומינלי)')).toBeTruthy();

        // Switch country mode to US and Compare
        fireEvent.click(screen.getByText('ארה״ב (US CPI)'));
        fireEvent.click(screen.getByText('השוואה (ישראל מול ארה״ב)'));

        // Apply inflation rate
        fireEvent.click(screen.getByText(/יעד בנק ישראל/));
        fireEvent.click(screen.getByText(/החל 2% בתוכנית/));
        expect(onApplyInflation).toHaveBeenCalledWith(2);
    });
});
