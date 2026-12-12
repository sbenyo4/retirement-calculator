import { useState, useEffect, useRef } from 'react';
import { useDebouncedValue } from './useDebounce';
import { deepEqual, useDeepCompareMemo } from './useDeepCompare';
import { useSimulationWorker } from './useSimulationWorker';
import { WITHDRAWAL_STRATEGIES } from '../constants';

import { isValidAgeSequence } from '../utils/ageValidation';

/**
 * Encapsulates the core calculation pipeline: debouncing, projection,
 * goal-seek, and simulation triggering.
 *
 * Projection + goal-seek run off the main thread via the Web Worker.
 * Simulation (Monte Carlo / conservative / optimistic) also runs off-thread.
 */
export function useCalculation(inputs, settings, { enabled = true } = {}) {
    const [completed, setCompleted] = useState(null);
    const [simulation, setSimulation] = useState(null);
    const [simulationError, setSimulationError] = useState(null);
    const [progress, setProgress] = useState(null);
    const [simulationAttempt, setSimulationAttempt] = useState(0);
    // Refs for simulation change detection
    const lastSimulation = useRef(null);
    // Generation counters: incremented on each effect run so stale async results are discarded.
    const projGenerationRef = useRef(0);
    const simGenerationRef = useRef(0);

    const { runSimulation, runProjection, cancelSimulation } = useSimulationWorker();
    const { calculationMode, simulationType } = settings;

    // Debounce inputs for heavy calculations (300ms delay).
    // Passing `enabled` as resetKey syncs the loaded inputs immediately (0ms) when enabled flips false -> true,
    // preventing a flash of stale default-input results on startup.
    const debouncedInputs = useDebouncedValue(inputs, 300, enabled);

    // Use deep comparison memo for efficient change detection (replaces JSON.stringify)
    const memoizedDebouncedInputs = useDeepCompareMemo(debouncedInputs);
    const currentInputs = inputs;
    const matches = enabled && deepEqual(currentInputs, memoizedDebouncedInputs);
    const current = matches && completed?.inputs === memoizedDebouncedInputs ? completed : null;
    const isCalculating = enabled && isValidAgeSequence(inputs) && !current;
    const needsSimulation = calculationMode === 'simulations' || calculationMode === 'compare'
        || currentInputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC;
    const simulationResults = matches && needsSimulation && simulation?.inputs === memoizedDebouncedInputs
        && simulation?.type === simulationType
        ? simulation.result : null;

    // 1. Core Mathematical Projection (+ goal-seek) — depends ONLY on inputs, not calculationMode/simulationType
    useEffect(() => {
        const generation = ++projGenerationRef.current;
        if (!enabled || !isValidAgeSequence(memoizedDebouncedInputs)) {
            setCompleted(null);
            setSimulation(null);
            lastSimulation.current = null;
            return;
        }

        const finish = outcome => {
            if (projGenerationRef.current === generation) {
                setCompleted({ inputs: memoizedDebouncedInputs, ...outcome });
            }
        };
        runProjection(
            memoizedDebouncedInputs,
            ({ projection, goalSeekWithdrawal }) => finish({ projection, goalSeekWithdrawal }),
            error => finish({ error })
        );
        return () => { projGenerationRef.current += 1; };
    }, [enabled, memoizedDebouncedInputs, runProjection]);

    // 2. Simulation (Monte Carlo / Conservative / Optimistic) — runs independently when needed
    useEffect(() => {
        if (!enabled) return;
        const simGen = ++simGenerationRef.current;
        setSimulationError(null);
        setProgress(null);
        if (!isValidAgeSequence(memoizedDebouncedInputs)) return;

        const isDynamicStrategy = memoizedDebouncedInputs.withdrawalStrategy === WITHDRAWAL_STRATEGIES.DYNAMIC;
        if (calculationMode === 'simulations' || calculationMode === 'compare' || isDynamicStrategy) {
            const shouldUpdate =
                lastSimulation.current?.inputs !== memoizedDebouncedInputs ||
                lastSimulation.current?.type !== simulationType;

            if (shouldUpdate) {
                let lastUpdate = performance.now();
                runSimulation(
                    memoizedDebouncedInputs,
                    simulationType,
                    (result) => {
                        if (simGenerationRef.current !== simGen) return; // stale — discard
                        const completed = { inputs: memoizedDebouncedInputs, type: simulationType, result };
                        lastSimulation.current = completed;
                        setProgress(null);
                        setSimulationError(null);
                        setSimulation(completed);
                    },
                    (errorMessage) => {
                        if (simGenerationRef.current !== simGen) return; // stale — discard
                        console.error('Simulation error:', errorMessage);
                        lastSimulation.current = null;
                        setProgress(null);
                        setSimulation(null);
                        setSimulationError(errorMessage);
                    },
                    percent => {
                        // Don't flash a progress bar on short runs or render on every sample.
                        if (simGenerationRef.current !== simGen || performance.now() - lastUpdate < 150) return;
                        lastUpdate = performance.now();
                        setProgress(percent);
                    }
                );
            }
        }
        return () => {
            simGenerationRef.current += 1;
            cancelSimulation?.();
        };
    }, [enabled, memoizedDebouncedInputs, calculationMode, simulationType, runSimulation, cancelSimulation, simulationAttempt]);

    return {
        results: current?.projection ?? null,
        // Keep mounted views paired with their original inputs while hidden.
        displaySnapshot: current ?? (isCalculating ? completed : null),
        simulationResults,
        simulationProgress: matches && needsSimulation && !simulationResults ? progress : null,
        stopSimulation: () => {
            simGenerationRef.current += 1;
            cancelSimulation?.();
            setProgress('cancelled');
        },
        retrySimulation: () => setSimulationAttempt(n => n + 1),
        validationError: current?.error ?? null,
        simulationError: matches && needsSimulation ? simulationError : null,
        isCalculating,
        dismissSimulationError: () => setSimulationError(null),
        goalSeekWithdrawal: current?.goalSeekWithdrawal ?? null,
        memoizedDebouncedInputs
    };
}
