import React from 'react';
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { DEFAULT_INPUTS } from '../../constants';
import { calculateRetirementProjection } from '../../utils/calculator';
import { toPurchasingPower } from '../../utils/valueView';
import { formatCurrency } from '../../utils/formatters';
import { RetirementReport } from './RetirementReport';

const inputs = { ...DEFAULT_INPUTS, currentAge: 55, retirementStartAge: 55, retirementEndAge: 90.5,
    currentSavings: 25000, monthlyNetIncomeDesired: 11000, annualReturnRate: 0, inflationRate: 3, inflationModel: 'nominal' };

it('prints every cash-flow period once including depletion and the final partial year', () => {
    const results = calculateRetirementProjection(inputs);
    const { container } = render(<RetirementReport inputs={inputs} results={results} language="he"
        profileName="דוגמה" strategy="לפי היעד" analytics={{}} />);
    expect(container.querySelector('main').dir).toBe('rtl');
    expect(container.querySelectorAll('article')).toHaveLength(3);
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows.length).toBe(results.history.filter(row => row.phase === 'decumulation').length);
    expect(rows.reduce((total, row) => total + Number(row.cells[1].textContent), 0)).toBe(426);
    expect(rows.at(-1).cells[1].textContent).toBe('6');
    expect(container.textContent).toContain('חוסר ראשון');
    expect(container.textContent).toContain('נתוני מונטה קרלו אינם זמינים');
    expect(container.textContent).not.toMatch(/undefined|NaN/);
});

it('uses the same purchasing power basis for simulation ending balances and the main projection', () => {
    const results = toPurchasingPower(calculateRetirementProjection(inputs), inputs);
    const analytics = { monteCarlo: { iterations: 500, successRatePct: 75, incomeTargetCoverageRatePct: 65,
        medianBalance: 120000, p10Balance: 5000 } };
    const { container } = render(<RetirementReport inputs={inputs} results={results} language="en"
        strategy="Fixed" score={0} analytics={analytics} />);
    expect(container.querySelector('main').dir).toBe('ltr');
    expect(container.textContent).toContain('0/100');
    expect(container.textContent).toContain('75%');
    expect(container.textContent).toContain('65%');
    expect(container.textContent).toContain(formatCurrency(120000 / 1.03 ** 35.5, 'en'));
});
