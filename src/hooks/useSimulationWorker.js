import { useRef, useCallback, useEffect } from 'react';
import { calculateSimulation } from '../utils/simulation-calculator';
import { runProjectionWithGoalSeek } from '../utils/calculators/goalSeek';
import { createSimulationWorker, createWorkerChannel } from './workerChannel';

/**
 * Manages Web Workers for projection and simulation calculations.
 * Projection and simulation run on SEPARATE workers so a long Monte Carlo never delays
 * the main projection, and a new request cancels a stale in-flight job of the same kind.
 * Falls back to synchronous execution when Worker is unavailable (tests, CSP).
 */
export function useSimulationWorker() {
    const projectionChannelRef = useRef(null);
    const simulationChannelRef = useRef(null);
    // Single-entry cache: avoids re-running expensive simulations (e.g. Monte Carlo)
    // when called with identical inputs (React Strict Mode, defensive against future refactors).
    const cacheRef = useRef({ key: null, result: null });

    const getProjectionChannel = useCallback(() => {
        if (!projectionChannelRef.current) projectionChannelRef.current = createWorkerChannel(createSimulationWorker);
        return projectionChannelRef.current;
    }, []);
    const getSimulationChannel = useCallback(() => {
        if (!simulationChannelRef.current) simulationChannelRef.current = createWorkerChannel(createSimulationWorker);
        return simulationChannelRef.current;
    }, []);

    useEffect(() => () => {
        projectionChannelRef.current?.dispose();
        simulationChannelRef.current?.dispose();
        projectionChannelRef.current = null;
        simulationChannelRef.current = null;
    }, []);

    const stripNonCalcFields = (inputs) => {
        if (!inputs || typeof inputs !== 'object') return inputs;
        if (!('pensionMaslekaSummary' in inputs) && !('pensionAIInsight' in inputs)) return inputs;
        const { pensionMaslekaSummary: _m, pensionAIInsight: _ai, ...calcInputs } = inputs;
        return calcInputs;
    };

    const runSimulation = useCallback((inputs, simulationType, onResult, onError) => {
        const calcInputs = stripNonCalcFields(inputs);
        const cacheKey = simulationType + '|' + JSON.stringify(calcInputs);
        const channel = getSimulationChannel();
        if (cacheRef.current.key === cacheKey && cacheRef.current.result !== null) {
            // Drop any in-flight job so its late response cannot overwrite the UI
            channel.cancel();
            onResult(cacheRef.current.result);
            return;
        }

        const handleResult = (result) => {
            cacheRef.current = { key: cacheKey, result };
            onResult(result);
        };

        const posted = channel.run({ type: 'simulation', inputs: calcInputs, simulationType }, handleResult, onError);
        if (posted) return;

        try {
            handleResult(calculateSimulation(calcInputs, simulationType));
        } catch (err) {
            onError(err?.message || 'Simulation failed');
        }
    }, [getSimulationChannel]);

    const runProjection = useCallback((inputs, onResult, onError) => {
        const calcInputs = stripNonCalcFields(inputs);
        const posted = getProjectionChannel().run({ type: 'projection', inputs: calcInputs }, onResult, onError);
        if (posted) return;

        try {
            onResult(runProjectionWithGoalSeek(calcInputs, { includeMonthlyBreakEven: true }));
        } catch (err) {
            onError(err?.message || 'Projection failed');
        }
    }, [getProjectionChannel]);

    return { runSimulation, runProjection };
}
