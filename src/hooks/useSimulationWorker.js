import { useRef, useCallback, useEffect } from 'react';
import { calculateSimulation } from '../utils/simulation-calculator';
import { runProjectionWithGoalSeek } from '../utils/calculators/goalSeek';

/**
 * Manages a Web Worker for simulation and projection calculations.
 * Falls back to synchronous execution when Worker is unavailable (tests, CSP).
 */
export function useSimulationWorker() {
    const workerRef = useRef(null);
    const requestIdRef = useRef(0);
    // Separate callback slots so projection and simulation can be in-flight simultaneously.
    const simCallbackRef = useRef(null);
    const projCallbackRef = useRef(null);
    // Single-entry cache: avoids re-running expensive simulations (e.g. Monte Carlo)
    // when called with identical inputs (React Strict Mode, defensive against future refactors).
    const cacheRef = useRef({ key: null, result: null });
    const workerErrorsRef = useRef(0);

    const createWorker = useCallback(() => {
        try {
            const worker = new Worker(
                new URL('../workers/simulation.worker.js', import.meta.url),
                { type: 'module' }
            );

            worker.onmessage = (e) => {
                const { requestId, type, result, error } = e.data;

                if (type === 'projection') {
                    const pending = projCallbackRef.current;
                    if (!pending || pending.requestId !== requestId) return;
                    if (error) pending.onError(error);
                    else pending.onResult(result);
                    projCallbackRef.current = null;
                } else {
                    const pending = simCallbackRef.current;
                    if (!pending || pending.requestId !== requestId) return;
                    if (error) pending.onError(error);
                    else pending.onResult(result);
                    simCallbackRef.current = null;
                }
            };

            worker.onerror = (e) => {
                console.error('Simulation worker error:', e);
                workerErrorsRef.current += 1;
                try { worker.terminate(); } catch { /* ignore */ }
                workerRef.current = null;
                // Flush any in-flight callbacks so callers don't hang forever
                const errorMessage = e?.message || 'Worker error';
                if (projCallbackRef.current) {
                    projCallbackRef.current.onError(errorMessage);
                    projCallbackRef.current = null;
                }
                if (simCallbackRef.current) {
                    simCallbackRef.current.onError(errorMessage);
                    simCallbackRef.current = null;
                }
            };

            workerRef.current = worker;
            return worker;
        } catch {
            workerRef.current = null;
            return null;
        }
    }, []);

    const getWorker = useCallback(() => {
        if (workerRef.current) return workerRef.current;
        if (workerErrorsRef.current >= 2) return null;
        return createWorker();
    }, [createWorker]);

    useEffect(() => {
        createWorker();

        return () => {
            if (workerRef.current) {
                workerRef.current.terminate();
                workerRef.current = null;
            }
            simCallbackRef.current = null;
            projCallbackRef.current = null;
        };
    }, [createWorker]);

    const stripNonCalcFields = (inputs) => {
        if (!inputs || typeof inputs !== 'object') return inputs;
        if (!('pensionMaslekaSummary' in inputs) && !('pensionAIInsight' in inputs)) return inputs;
        const { pensionMaslekaSummary: _m, pensionAIInsight: _ai, ...calcInputs } = inputs;
        return calcInputs;
    };

    const runSimulation = useCallback((inputs, simulationType, onResult, onError) => {
        const calcInputs = stripNonCalcFields(inputs);
        const cacheKey = simulationType + '|' + JSON.stringify(calcInputs);
        if (cacheRef.current.key === cacheKey && cacheRef.current.result !== null) {
            // Invalidate any in-flight worker job so its late response cannot poison the cache or overwrite UI
            requestIdRef.current += 1;
            simCallbackRef.current = null;
            onResult(cacheRef.current.result);
            return;
        }

        const currentRequestId = ++requestIdRef.current;

        const handleResult = (result) => {
            cacheRef.current = { key: cacheKey, result };
            onResult(result);
        };

        const worker = getWorker();
        if (worker) {
            simCallbackRef.current = { requestId: currentRequestId, onResult: handleResult, onError };
            try {
                worker.postMessage({ requestId: currentRequestId, inputs: calcInputs, simulationType });
            } catch (err) {
                simCallbackRef.current = null;
                onError(err?.message || 'Failed to post simulation to worker');
            }
        } else {
            try {
                const result = calculateSimulation(calcInputs, simulationType);
                handleResult(result);
            } catch (err) {
                onError(err?.message || 'Simulation failed');
            }
        }
    }, [getWorker]);

    const runProjection = useCallback((inputs, onResult, onError) => {
        const calcInputs = stripNonCalcFields(inputs);
        const currentRequestId = ++requestIdRef.current;

        const worker = getWorker();
        if (worker) {
            projCallbackRef.current = { requestId: currentRequestId, onResult, onError };
            try {
                worker.postMessage({ requestId: currentRequestId, type: 'projection', inputs: calcInputs });
            } catch (err) {
                projCallbackRef.current = null;
                onError(err?.message || 'Failed to post projection to worker');
            }
        } else {
            try {
                const result = runProjectionWithGoalSeek(calcInputs, { includeMonthlyBreakEven: true });
                onResult(result);
            } catch (err) {
                onError(err?.message || 'Projection failed');
            }
        }
    }, [getWorker]);

    return { runSimulation, runProjection };
}
