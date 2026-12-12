import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, it, expect } from 'vitest';
import { DEFAULT_INPUTS } from '../../constants';
import { translations } from '../../utils/translations';
import { DataQuality } from '../DataQuality';
import { ProfileDifferences } from '../results/ProfileDifferences';

afterEach(cleanup);
const props = { language: 'en', t: key => translations.en[key], inputs: DEFAULT_INPUTS };
const profile = (id, changes) => ({ type: 'profile', id, name: id, profileData: { ...DEFAULT_INPUTS, ...changes } });

it.each([true, false])('keeps the details action accessible between icon and popover (light=%s)', light => {
    render(<DataQuality {...props} light={light} />);
    const icon = screen.getByRole('button', { name: /Data quality/ });
    fireEvent.mouseEnter(icon);
    expect(screen.getByRole('heading', { name: 'Data quality' })).toBeVisible();
    const action = screen.getByRole('button', { name: 'View check details' });
    fireEvent.blur(icon, { relatedTarget: action });
    fireEvent.focus(action);
    fireEvent.keyDown(action, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(icon).toHaveFocus();
    fireEvent.mouseEnter(icon);
    fireEvent.click(screen.getByRole('button', { name: 'View check details' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(screen.queryByRole('tooltip')).toBeNull();
});

it('separates blocking errors from review notes and updates after corrections', () => {
    const inputs = Object.freeze({ ...DEFAULT_INPUTS, retirementStartAge: 20, taxExemptSavings: 1,
        includePensionInProjection: true, variableRatesEnabled: true });
    const { rerender } = render(<DataQuality {...props} inputs={inputs} />);
    const icon = screen.getByRole('button', { name: /4 to review/ });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(icon);
    expect(screen.getByText('4 to review')).toBeInTheDocument();
    expect(screen.getByText(translations.en.validationRetirementStartGreater)).toBeInTheDocument();
    expect(screen.getByText('Worth checking')).toBeInTheDocument();
    rerender(<DataQuality {...props} />);
    expect(screen.getByText('Passed')).toBeInTheDocument();
    fireEvent.keyDown(icon, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.click(icon);
    expect(screen.getByRole('dialog')).toHaveTextContent('Passed');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('tooltip')).toBeNull();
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
    const year = new Date().getFullYear() + 22;
    rerender(<ProfileDifferences {...props} inputs={{ ...DEFAULT_INPUTS, yearlyIncomeOverrides: { [year]: 700 } }}
        columns={[{ type: 'math', name: 'Current' }, profile('A', { yearlyIncomeOverrides: { [year]: 900 } })]} />);
    expect(screen.getByText('Yearly income targets')).toBeInTheDocument();
    expect(screen.getByText(`${year} · 700`)).toBeInTheDocument();
    expect(screen.getByText(`${year} · 900`)).toBeInTheDocument();
});

it('ignores the extra year at 53.7 versus 54.7 and lists only changed shared targets', () => {
    const year = new Date().getFullYear();
    const a = profile('53.7', { currentAge: 53.7, retirementStartAge: 53.7,
        yearlyIncomeOverrides: { [year + 2]: 7000, [year + 3]: 8000 } });
    const b = profile('54.7', { currentAge: 53.7, retirementStartAge: 54.7,
        yearlyIncomeOverrides: { [year + 2]: '7000', [year + 3]: 8000 } });
    const firstYear = new Date(year, new Date().getMonth() + 1, 1).getFullYear();
    a.profileData.yearlyIncomeOverrides[firstYear] = 6000;
    const { rerender } = render(<ProfileDifferences {...props} columns={[a, b]} />);
    expect(screen.queryByText('Yearly income targets')).toBeNull();
    expect(screen.getByText('Years to fund in retirement')).toBeInTheDocument();
    const c = profile('C', { ...b.profileData, yearlyIncomeOverrides: { [year + 3]: 8000 } });
    rerender(<ProfileDifferences {...props} columns={[a, c]} />);
    expect(screen.getByText(`${year + 2} · 7,000`)).toBeInTheDocument();
    expect(screen.getByText(`${year + 2} · 4,000`)).toBeInTheDocument();
    expect(screen.queryByText(/· 8,000/)).toBeNull();
    expect(screen.queryByText(/· 6,000/)).toBeNull();
});
