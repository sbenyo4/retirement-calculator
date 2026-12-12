import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, it, expect } from 'vitest';
import { DEFAULT_INPUTS } from '../../constants';
import { translations } from '../../utils/translations';
import { DataQuality } from '../DataQuality';
import { ProfileDifferences } from '../results/ProfileDifferences';

afterEach(cleanup);
const props = { language: 'en', t: key => translations.en[key], inputs: DEFAULT_INPUTS };
const profile = (id, changes) => ({ type: 'profile', id, name: id, profileData: { ...DEFAULT_INPUTS, ...changes } });

it('separates blocking errors from review notes and updates after corrections', () => {
    const inputs = Object.freeze({ ...DEFAULT_INPUTS, retirementStartAge: 20, taxExemptSavings: 1,
        includePensionInProjection: true, variableRatesEnabled: true });
    const { rerender } = render(<DataQuality {...props} inputs={inputs} />);
    expect(screen.getByText('4 to review')).toBeInTheDocument();
    expect(screen.getByText(translations.en.validationRetirementStartGreater)).toBeInTheDocument();
    expect(screen.getByText('Worth checking')).toBeInTheDocument();
    rerender(<DataQuality {...props} />);
    expect(screen.getByText('Passed')).toBeInTheDocument();
});

it('ignores inactive overrides and equivalent number strings', () => {
    render(<ProfileDifferences {...props} columns={[profile('A', {}), profile('B', {
        currentSavings: '0', bucketSafeRate: 2, variableRates: { 2030: 7 }, withdrawalPercentage: 8,
    })]} />);
    expect(screen.getByText(/No differences/)).toBeInTheDocument();
});

it('compares selected plans in order and explains both periods in Hebrew', () => {
    render(<ProfileDifferences {...props} language="he" t={key => translations.he[key]}
        columns={[profile('B', { retirementStartAge: 55 }), { type: 'sim' }, profile('A', {})]} />);
    const row = label => within(screen.getByText(label).closest('tr')).getAllByRole('cell', { hidden: true }).map(c => c.textContent);
    expect(row('שנות חיסכון עד הפרישה')).toEqual(['25', '20']);
    expect(row('שנים למימון בפרישה')).toEqual(['12', '17']);
});

it('uses the current math inputs and detects changed settings of the same size', () => {
    const { rerender } = render(<ProfileDifferences {...props} columns={[profile('A', {})]} />);
    expect(screen.queryByText(/What differs/)).toBeNull();
    rerender(<ProfileDifferences {...props} inputs={{ ...DEFAULT_INPUTS, yearlyIncomeOverrides: { 2031: 700 } }}
        columns={[{ type: 'math', name: 'Current' }, profile('A', { yearlyIncomeOverrides: { 2031: 900 } })]} />);
    expect(screen.getByText('Yearly income targets')).toBeInTheDocument();
    expect(screen.getByText('Group 2')).toBeInTheDocument();
});
