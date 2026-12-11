import { useState, useEffect, useRef } from 'react';
import { useDebouncedValue } from './useDebounce';
import { useDeepCompareMemo } from './useDeepCompare';
import { useSimulationWorker } from './useSimulationWorker';
import { WITHDRAWAL_STRATEGIES } from '../constants';

const isValidAgeSequence = (inp) => {
    const age = parseFloat(inp.currentAge);
    const retirementStart = parseFloat(inp.retirementStartAge);
    const retirementEnd = parseFloat(inp.retirementEndAge);
    return (
        !isNaN(age) && age >= 0 && age <= 120 &&
        !isNaN(retirementStart) && retirementStart >= 0 && retirementStart <= 120 &&
        !isNaN(retirementEnd) && retirementEnd >= 0 && retirementEnd <= 120 &&
        retirementStart >= age && retirementEnd > retirementStart
    );
};

/**
 * Encapsulates the core calculation pipeline: debouncing, projection,
 * goal-seek, and simulation triggering.
 *
 * Projection + goal-seek run off the main thread via the Web Worker.
 * Simulation (Monte Carlo / conservative / optimistic) also runs off-thread.
 */
export function useCalculation(inputs, settings, { enabled = true } = {}) {
    const [results, setResults] = useState(null);
    const [simulationResults, setSimulationResults] = useState(null);
    const [validationError, setValidationError] = useState(null);
    const [simulationError, setSimulationError] = useState(null);
    const [isCalculating, setIsCalculating] = useState(false);
    const [goalSeekWithdrawal, setGoalSeekWithdrawal] = useState(null);

    // Refs for simulation change detection
    const lastSimInputs = useRef(null);
    const lastSimType = useRef(null);
    // Generation counters: incremented on each effect run so stale async results are discarded.
    const projGenerationRef = useRef(0);
    const simGenerationRef = useRef(0);

    const { runSimulation, runProjection } = useSimulationWorker();
    const { calculationMode, simulationType } = settings;

    // Debounce inputs for heavy calculations (300ms delay).
    // Passing `enabled` as resetKey syncs the loaded inputs immediately (0ms) when enabled flips false -> true,
    // preventing a flash of stale default-input results on startup.
    const debouncedInputs = useDebouncedValue(inputs, 300, enabled);

    // Use deep comparison memo for efficient change detection (replaces JSON.stringify)
    const memoizedDebouncedInputs = useDeepCompareMemo(debouncedInputs);

    // 1. Core Mathematical Projection (+ goal-seek) — depends ONLY on inputs, not calculationMode/simulationType
    useEffect(() => {
        if (!enabled) return;
        const generation = ++projGenerationRef.current;

        if (isValidAgeSequence(memoizedDebouncedInputs)) {
            setValidationError(null);
            setIsCalculating(true);

            runProjection(
                memoizedDebouncedInputs,
                ({ projection, goalSeekWithdrawal: gsw }) => {
                    if (projGenerationRef.current !== generation) return; // stale — discard
                    setIsCalculating(false);
                    setResults(projection);
                    setGoalSeekWithdrawal(gsw ?? null);
                },
                (errorMessage) => {
                    if (projGenerationRef.current !== generation) return; // stale — discard
                    console.error('Calculation error:', errorMessage);
                    setIsCalculating(false);
                    setValidationError(errorMessage);
                    setResults(null);
                    setGoalSeekWithdrawal(null);
                }
            );
        } else {
            setIsCalculating(false);
            setValidationError(null);
            setResults(null);
            setGoalSeekWithdrawal(null);
            setSimulationResults(null);
            lastSimInputs.current = null;
            lastSimType.current = null;
        }
    }, [enabled, memoizedDebouncedInputs, runProjection]);

    // 2. Simulation (Monte Carlo / Conservative / Optimistic) — runs independently when needed
    useEffect(() => {
        if (!enabled) return;
        const simGen = ++simGenerationRef.current;
        if (!isValidAgeSequence(memoizedDebouncedInputs)) return;

        const isDynamicStrategy = memoizedDebouncedInputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC;
        if (calculationMode === 'simulations' || calculationMode === 'compare' || isDynamicStrategy) {
            const shouldUpdate =
                lastSimInputs.current !== memoizedDebouncedInputs ||
                lastSimType.current !== simulationType;

            if (shouldUpdate) {
                runSimulation(
                    memoizedDebouncedInputs,
                    simulationType,
                    (result) => {
                        if (simGenerationRef.current !== simGen) return; // stale — discard
                        lastSimInputs.current = memoizedDebouncedInputs;
                        lastSimType.current = simulationType;
                        setSimulationError(null);
                        setSimulationResults(result);
                    },
                    (errorMessage) => {
                        if (simGenerationRef.current !== simGen) return; // stale — discard
                        console.error('Simulation error:', errorMessage);
                        setSimulationError(errorMessage);
                    }
                );
            }
        }
    }, [enabled, memoizedDebouncedInputs, calculationMode, simulationType, runSimulation]);

    return {
        results,
        simulationResults,
        validationError,
        simulationError,
        isCalculating,
        dismissSimulationError: () => setSimulationError(null),
        goalSeekWithdrawal,
        memoizedDebouncedInputs
    };
}
