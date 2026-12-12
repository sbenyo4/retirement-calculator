import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useCalculation } from './useCalculation';

// Mock the worker hook so tests control when/how projection and simulation resolve.
vi.mock('./useSimulationWorker');
import { useSimulationWorker } from './useSimulationWorker';

const validInputs = {
    currentAge: 30,
    retirementStartAge: 50,
    retirementEndAge: 70,
    currentSavings: 100000,
    monthlyContribution: 1000,
    monthlyNetIncomeDesired: 4000,
    annualReturnRate: 5,
    taxRate: 25,
};

const mathSettings = { calculationMode: 'mathematical', simulationType: 'monte_carlo' };
const simSettings = { calculationMode: 'simulations', simulationType: 'monte_carlo' };

const fakeProjection = { balanceAtRetirement: 500000, balanceAtEnd: 100000 };

let mockRunProjection;
let mockRunSimulation;

beforeEach(() => {
    mockRunProjection = vi.fn();
    mockRunSimulation = vi.fn();
    vi.mocked(useSimulationWorker).mockReturnValue({
        runProjection: mockRunProjection,
        runSimulation: mockRunSimulation,
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

// NOTE: useDebouncedValue initialises with useState(value), so the initial debouncedInputs
// equals validInputs immediately — no timer advancement needed for the initial render.

describe('useCalculation', () => {
    describe('input validation', () => {
        it('returns null results and does not call runProjection for invalid age sequence', () => {
            const bad = { ...validInputs, currentAge: 60, retirementStartAge: 50 };
            const { result } = renderHook(() => useCalculation(bad, mathSettings));

            expect(result.current.results).toBeNull();
            expect(mockRunProjection).not.toHaveBeenCalled();
        });

        it('returns null results without validationError for incomplete inputs', () => {
            const bad = { ...validInputs, currentAge: NaN };
            const { result } = renderHook(() => useCalculation(bad, mathSettings));

            expect(result.current.results).toBeNull();
            expect(result.current.validationError).toBeNull();
        });
    });

    describe('projection', () => {
        it('calls runProjection on mount and sets results (no timer needed — initial value is immediate)', () => {
            mockRunProjection.mockImplementation((inputs, onResult) => {
                onResult({ projection: fakeProjection, goalSeekWithdrawal: null });
            });

            const { result } = renderHook(() => useCalculation(validInputs, mathSettings));

            expect(mockRunProjection).toHaveBeenCalledOnce();
            expect(result.current.results).toEqual(fakeProjection);
            expect(result.current.goalSeekWithdrawal).toBeNull();
        });

        it('sets goalSeekWithdrawal when projection returns one', () => {
            mockRunProjection.mockImplementation((inputs, onResult) => {
                onResult({ projection: fakeProjection, goalSeekWithdrawal: 3500 });
            });

            const { result } = renderHook(() => useCalculation(validInputs, mathSettings));

            expect(result.current.goalSeekWithdrawal).toBe(3500);
        });

        it('sets validationError and clears results when projection fails', () => {
            mockRunProjection.mockImplementation((inputs, onResult, onError) => {
                onError('calculation exploded');
            });

            const { result } = renderHook(() => useCalculation(validInputs, mathSettings));

            expect(result.current.validationError).toBe('calculation exploded');
            expect(result.current.results).toBeNull();
        });
    });

    describe('stale-result guard', () => {
        it('hides the old projection and withdrawal during debounce and until the worker completes', () => {
            vi.useFakeTimers();
            const { result, rerender } = renderHook(inputs => useCalculation(inputs, mathSettings),
                { initialProps: validInputs });
            act(() => mockRunProjection.mock.calls[0][1]({ projection: fakeProjection, goalSeekWithdrawal: 4500 }));
            expect(result.current.isCalculating).toBe(false);
            rerender({ ...validInputs, currentSavings: 200000 });
            expect(result.current.results).toBeNull();
            expect(result.current.goalSeekWithdrawal).toBeNull();
            expect(result.current.isCalculating).toBe(true);
            act(() => vi.advanceTimersByTime(350));
            expect(result.current.results).toBeNull();
            expect(result.current.isCalculating).toBe(true);
            expect(result.current.displaySnapshot.inputs).toBe(validInputs);
            act(() => mockRunProjection.mock.calls[1][1]({ projection: { balanceAtEnd: 42000 } }));
            expect(result.current.results.balanceAtEnd).toBe(42000);
            expect(result.current.isCalculating).toBe(false);
        });

        it('hides a late failure during debounce and ignores callbacks after disabling', () => {
            vi.useFakeTimers();
            const { result, rerender } = renderHook(({ inputs, enabled }) => useCalculation(inputs, mathSettings, { enabled }),
                { initialProps: { inputs: validInputs, enabled: true } });
            const changed = { ...validInputs, currentSavings: 90000 };
            rerender({ inputs: changed, enabled: true });
            act(() => mockRunProjection.mock.calls[0][2]('stale error'));
            expect(result.current.validationError).toBeNull();
            act(() => vi.advanceTimersByTime(350));
            rerender({ inputs: changed, enabled: false });
            act(() => mockRunProjection.mock.calls[1][1]({ projection: fakeProjection }));
            expect(result.current.results).toBeNull();
            expect(result.current.isCalculating).toBe(false);
            rerender({ inputs: changed, enabled: true });
            expect(result.current.results).toBeNull();
        });

        it('discards a projection result that arrived after inputs changed', () => {
            vi.useFakeTimers();

            let firstResolve;
            mockRunProjection
                .mockImplementationOnce((inputs, onResult) => {
                    // Hold first response — resolve it after the second call fires
                    firstResolve = () => onResult({ projection: { balanceAtRetirement: 1 }, goalSeekWithdrawal: null });
                })
                .mockImplementation((inputs, onResult) => {
                    onResult({ projection: fakeProjection, goalSeekWithdrawal: null });
                });

            const { result, rerender } = renderHook(
                ({ inputs }) => useCalculation(inputs, mathSettings),
                { initialProps: { inputs: validInputs } }
            );

            // Initial render fired first runProjection (held in firstResolve)
            expect(mockRunProjection).toHaveBeenCalledTimes(1);

            // Change inputs — debounce starts a 300ms timer
            rerender({ inputs: { ...validInputs, currentSavings: 200000 } });

            // Advance past the debounce — fires the second runProjection (resolves immediately)
            act(() => { vi.advanceTimersByTime(350); });

            expect(mockRunProjection).toHaveBeenCalledTimes(2);
            expect(result.current.results).toEqual(fakeProjection);

            // Now resolve the stale first response — must NOT overwrite the current result
            act(() => { firstResolve(); });

            expect(result.current.results).toEqual(fakeProjection);
            expect(result.current.results.balanceAtRetirement).toBe(500000); // NOT 1
        });

        it('discards a projection result that arrives after inputs become invalid', () => {
            vi.useFakeTimers();

            let firstResolve;
            mockRunProjection.mockImplementationOnce((inputs, onResult) => {
                firstResolve = () => onResult({ projection: fakeProjection, goalSeekWithdrawal: null });
            });

            const { result, rerender } = renderHook(
                ({ inputs }) => useCalculation(inputs, mathSettings),
                { initialProps: { inputs: validInputs } }
            );

            expect(mockRunProjection).toHaveBeenCalledTimes(1);

            rerender({ inputs: { ...validInputs, currentAge: 60, retirementStartAge: 50 } });
            act(() => { vi.advanceTimersByTime(350); });

            expect(mockRunProjection).toHaveBeenCalledTimes(1);
            expect(result.current.results).toBeNull();

            act(() => { firstResolve(); });

            expect(result.current.results).toBeNull();
        });
    });

    describe('simulation', () => {
        it('stops an expensive run and allows retry without accepting a late result', () => {
            const cancelSimulation = vi.fn();
            vi.mocked(useSimulationWorker).mockReturnValue({
                runProjection: mockRunProjection, runSimulation: mockRunSimulation, cancelSimulation,
            });
            const clock = vi.spyOn(performance, 'now').mockReturnValue(1);
            const { result } = renderHook(() => useCalculation(validInputs, simSettings));
            clock.mockReturnValue(501);
            act(() => mockRunSimulation.mock.calls[0][4](30));
            expect(result.current.simulationProgress).toBe(30);
            act(() => result.current.stopSimulation());
            expect(cancelSimulation).toHaveBeenCalled();
            expect(result.current.simulationProgress).toBe('cancelled');
            act(() => result.current.retrySimulation());
            act(() => mockRunSimulation.mock.calls[0][2]({ balanceAtEnd: 1 }));
            expect(result.current.simulationResults).toBeNull();
            act(() => mockRunSimulation.mock.calls[1][2]({ balanceAtEnd: 2 }));
            expect(result.current.simulationResults.balanceAtEnd).toBe(2);
            expect(result.current.simulationProgress).toBeNull();
        });

        it('hides the previous simulation during debounce and after the new simulation fails', () => {
            vi.useFakeTimers();
            mockRunSimulation
                .mockImplementationOnce((_inputs, _type, onResult) => onResult({ balanceAtEnd: 80000 }))
                .mockImplementationOnce((_inputs, _type, _onResult, onError) => onError('calculation failed'));
            const { result, rerender } = renderHook(
                ({ inputs }) => useCalculation(inputs, simSettings),
                { initialProps: { inputs: validInputs } },
            );
            expect(result.current.simulationResults?.balanceAtEnd).toBe(80000);
            rerender({ inputs: { ...validInputs, currentSavings: 200000 } });
            expect(result.current.simulationResults).toBeNull();
            act(() => { vi.advanceTimersByTime(350); });
            expect(result.current.simulationError).toBe('calculation failed');
            expect(result.current.simulationResults).toBeNull();
        });

        it('calls runSimulation when calculationMode is simulations', () => {
            mockRunProjection.mockImplementation((inputs, onResult) => {
                onResult({ projection: fakeProjection, goalSeekWithdrawal: null });
            });
            mockRunSimulation.mockImplementation((inputs, type, onResult) => {
                onResult({ isMonteCarlo: true, balanceAtEnd: 80000 });
            });

            const { result } = renderHook(() => useCalculation(validInputs, simSettings));

            expect(mockRunSimulation).toHaveBeenCalledOnce();
            expect(result.current.simulationResults).toBeDefined();
        });

        it('does not call runSimulation in mathematical mode', () => {
            mockRunProjection.mockImplementation((inputs, onResult) => {
                onResult({ projection: fakeProjection, goalSeekWithdrawal: null });
            });

            const { result } = renderHook(() => useCalculation(validInputs, mathSettings));

            expect(result.current.results).toEqual(fakeProjection);
            expect(mockRunSimulation).not.toHaveBeenCalled();
        });

        it('sets simulationError when runSimulation fails', () => {
            mockRunProjection.mockImplementation((inputs, onResult) => {
                onResult({ projection: fakeProjection, goalSeekWithdrawal: null });
            });
            mockRunSimulation.mockImplementation((inputs, type, onResult, onError) => {
                onError('Monte Carlo exploded');
            });

            const { result } = renderHook(() => useCalculation(validInputs, simSettings));

            expect(result.current.simulationError).toBe('Monte Carlo exploded');
        });

        it('clears simulationError on successful simulation after a prior failure', () => {
            mockRunProjection.mockImplementation((inputs, onResult) => {
                onResult({ projection: fakeProjection, goalSeekWithdrawal: null });
            });
            // First call fails
            mockRunSimulation
                .mockImplementationOnce((inputs, type, onResult, onError) => onError('boom'))
                .mockImplementation((inputs, type, onResult) => onResult({ isMonteCarlo: true }));

            vi.useFakeTimers();

            const { result, rerender } = renderHook(
                ({ settings }) => useCalculation(validInputs, settings),
                { initialProps: { settings: simSettings } }
            );

            expect(result.current.simulationError).toBe('boom');

            // Change simulationType → triggers a new simulation run (cache miss on lastSimType)
            const newSettings = { ...simSettings, simulationType: 'conservative' };
            rerender({ settings: newSettings });
            act(() => { vi.advanceTimersByTime(350); });

            expect(result.current.simulationError).toBeNull();
        });

        it('dismissSimulationError clears the error immediately', () => {
            mockRunProjection.mockImplementation((inputs, onResult) => {
                onResult({ projection: fakeProjection, goalSeekWithdrawal: null });
            });
            mockRunSimulation.mockImplementation((inputs, type, onResult, onError) => {
                onError('boom');
            });

            const { result } = renderHook(() => useCalculation(validInputs, simSettings));
            expect(result.current.simulationError).toBe('boom');

            act(() => { result.current.dismissSimulationError(); });

            expect(result.current.simulationError).toBeNull();
        });
    });
});
