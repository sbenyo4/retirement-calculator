import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DEFAULT_INPUTS } from '../../constants';
import { translations } from '../../utils/translations';
import { DataQuality } from '../DataQuality';
import { Assumptions } from '../results/Assumptions';
import { calculateSimulation, SIMULATION_TYPES } from '../../utils/simulation-calculator';

afterEach(cleanup);
const inputs = { ...DEFAULT_INPUTS, annualReturnRate: 5, inflationRate: 2, currentSavings: 500000 };

it('allows intentional notes, keeps errors blocking and navigates without changing the profile', () => {
    const onField = vi.fn();
    const plan = Object.freeze({ ...inputs, inflationRate: 7, retirementStartAge: 20 });
    render(<DataQuality inputs={plan} language="en" t={key => translations.en[key]} onField={onField} />);
    fireEvent.click(screen.getByRole('button', { name: /2 to review/ }));
    fireEvent.click(screen.getByText('Mark intentional'));
    expect(screen.getByRole('dialog')).toHaveTextContent('1 to review');
    fireEvent.click(screen.getAllByText('Review setting')[0]);
    expect(onField).toHaveBeenCalledWith('retirementStartAge');
    expect(screen.queryByRole('dialog')).toBeNull();
});

it.each([true, false])('shows the simulated rate and updates on plan switch, light=%s', light => {
    const result = calculateSimulation(inputs, SIMULATION_TYPES.CONSERVATIVE);
    const view = render(<Assumptions inputs={inputs} result={result} language="en" light={light} name="B" />);
    fireEvent.click(screen.getByRole('button', { name: /calculated.*B/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass(light ? 'bg-white' : 'bg-slate-900');
    expect(dialog).toHaveTextContent('Conservative');
    expect(screen.getByText('3%')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'surplus' } });
    expect(dialog).toHaveTextContent(/minus required capital/);
    view.rerender(<Assumptions inputs={{ ...inputs, annualReturnRate: 8, targetEndBalance: 0 }}
        result={{ goalSeekBaseWithdrawal: 5500 }} language="en" light={light} />);
    expect(screen.getByText('8%')).toBeInTheDocument();
    expect(screen.getByText('$5,500')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('Conservative');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
});
