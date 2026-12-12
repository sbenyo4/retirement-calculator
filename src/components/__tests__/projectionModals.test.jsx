import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RetirementTargetModal } from '../results/RetirementTargetModal';
import { SourceStatsModal } from '../pension/SourceStatsModal';

vi.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark' }) }));
vi.mock('react-chartjs-2', () => ({
    Bar: ({ data }) => <output data-testid="series">{data.datasets[0].data.join(',')}</output>,
}));
afterEach(cleanup);

it('updates the withdrawal fallback when only the inflation model changes', () => {
    const inputs = { currentAge: 60, retirementStartAge: 61, inflationRate: 5, monthlyNetIncomeDesired: 800 };
    const props = { isOpen: true, language: 'en', currency: '$', onClose: vi.fn(), results: {} };
    const { rerender } = render(<RetirementTargetModal {...props} inputs={inputs} />);
    expect(screen.getByText(/Net monthly withdrawal/)).toHaveTextContent('$800');
    rerender(<RetirementTargetModal {...props} inputs={{ ...inputs, inflationModel: 'real' }} />);
    expect(screen.getByText(/Net monthly withdrawal/)).toHaveTextContent('$840');
});

it('renders the active pension chart with a range of projected balances', () => {
    const source = { id: 'fund', type: 'pension', name: 'Fund', startAge: 67,
        currentAsset: { kind: 'pension', balance: 100000, returnRate: 4 } };
    render(<SourceStatsModal source={source} currentAge={50} defaultStartAge={67}
        defaultReturnRate={4} language="en" onClose={vi.fn()} />);
    const values = screen.getByTestId('series').textContent.split(',').map(Number);
    expect(values.length).toBeGreaterThan(1);
    expect(values.at(-1)).toBeGreaterThan(values[0]);
});
