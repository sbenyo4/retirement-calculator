import { useState, useEffect, useRef } from 'react';
import { useDebouncedValue } from './useDebounce';
import { deepEqual, useDeepCompareMemo } from './useDeepCompare';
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
    const [simulation, setSimulation] = useState(null);
    const [validationError, setValidationError] = useState(null);
    const [simulationError, setSimulationError] = useState(null);
    const [isCalculating, setIsCalculating] = useState(false);
    const [goalSeekWithdrawal, setGoalSeekWithdrawal] = useState(null);

    // Refs for simulation change detection
    const lastSimulation = useRef(null);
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
    const currentInputs = inputs;
    const needsSimulation = calculationMode === 'simulations' || calculationMode === 'compare'
        || currentInputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC;
    const simulationResults = enabled && needsSimulation && simulation?.inputs === memoizedDebouncedInputs
        && simulation?.type === simulationType && deepEqual(currentInputs, memoizedDebouncedInputs)
        ? simulation.result : null;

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
            setSimulation(null);
            lastSimulation.current = null;
        }
    }, [enabled, memoizedDebouncedInputs, runProjection]);

    // 2. Simulation (Monte Carlo / Conservative / Optimistic) — runs independently when needed
    useEffect(() => {
        if (!enabled) return;
        const simGen = ++simGenerationRef.current;
        setSimulationError(null);
        if (!isValidAgeSequence(memoizedDebouncedInputs)) return;

        const isDynamicStrategy = memoizedDebouncedInputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC;
        if (calculationMode === 'simulations' || calculationMode === 'compare' || isDynamicStrategy) {
            const shouldUpdate =
                lastSimulation.current?.inputs !== memoizedDebouncedInputs ||
                lastSimulation.current?.type !== simulationType;

            if (shouldUpdate) {
                runSimulation(
                    memoizedDebouncedInputs,
                    simulationType,
                    (result) => {
                        if (simGenerationRef.current !== simGen) return; // stale — discard
                        const completed = { inputs: memoizedDebouncedInputs, type: simulationType, result };
                        lastSimulation.current = completed;
                        setSimulationError(null);
                        setSimulation(completed);
                    },
                    (errorMessage) => {
                        if (simGenerationRef.current !== simGen) return; // stale — discard
                        console.error('Simulation error:', errorMessage);
                        lastSimulation.current = null;
                        setSimulation(null);
                        setSimulationError(errorMessage);
                    }
                );
            }
        }
        return () => { simGenerationRef.current += 1; };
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
