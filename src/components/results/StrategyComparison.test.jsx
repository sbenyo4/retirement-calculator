import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { WITHDRAWAL_STRATEGIES } from '../../constants';
import StrategyComparison from './StrategyComparison';

const strategies = Object.values(WITHDRAWAL_STRATEGIES).map(key => ({ key, label: key, color: '#123456' }));
const run = vi.fn((_, complete) => {
    complete({ iterations: 500, rows: strategies.map(({ key }) => ({
        key, funding: 90, coverage: 80, shortfallMonths: 2, averageNet: 1000, median: 100, p10: 0
    })) });
    return true;
});
vi.mock('../../hooks/workerChannel', () => ({
    createSimulationWorker: vi.fn(),
    createWorkerChannel: () => ({ run, dispose: vi.fn() })
}));

it('explains each strategy on row hover, keyboard focus and tap without recalculating', () => {
    const inputs = { withdrawalStrategy: 'fixed', withdrawalPercentage: 5, capeRatio: 25 };
    render(<StrategyComparison inputs={inputs} strategies={strategies} light language="he" formatCurrency={String} onClose={() => {}} />);
    const explanation = document.querySelector('[aria-live="polite"]');
    expect(explanation.textContent).toContain('יעד ההכנסה');
    for (const row of screen.getAllByRole('row').slice(1)) {
        fireEvent.mouseEnter(row);
        expect(explanation.textContent.length).toBeGreaterThan(50);
    }
    fireEvent.focus(screen.getByRole('button', { name: 'cape' }));
    expect(explanation.textContent).toContain('3.5%');
    fireEvent.click(screen.getByRole('button', { name: 'interestOnly' }).closest('tr').querySelector('td'));
    expect(explanation.textContent).toContain('בחודש של הפסד');
    expect(run).toHaveBeenCalledTimes(1);
    expect(inputs.withdrawalStrategy).toBe('fixed');
});
