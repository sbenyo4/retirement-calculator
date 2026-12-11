import { useEffect, useRef, useState } from 'react';
import { computeSummaryAnalytics } from '../utils/retirementSummary';
import { createSimulationWorker, createWorkerChannel } from './workerChannel';

/**
 * Runs the heavy retirement-summary analyses (crash resilience sweep, one-more-year,
 * Monte Carlo success rate) in a dedicated worker so the summary tab renders immediately.
 * Previous results stay visible while a recalculation is in flight (`isLoading`).
 * Falls back to a deferred synchronous run when Workers are unavailable.
 */
export function useSummaryAnalytics(inputs, results) {
    const [state, setState] = useState({ inputs: null, results: null, data: null });
    const channelRef = useRef(null);

    useEffect(() => () => {
        channelRef.current?.dispose();
        channelRef.current = null;
    }, []);

    useEffect(() => {
        if (!inputs) return undefined;
        let cancelled = false;
        let timer = null;
        if (!channelRef.current) channelRef.current = createWorkerChannel(createSimulationWorker);
        const channel = channelRef.current;

        const { pensionMaslekaSummary: _m, pensionAIInsight: _ai, ...calcInputs } = inputs;
        const finish = (data) => {
            if (!cancelled) setState({ inputs, results, data: data || null });
        };

        const posted = channel.run(
            { type: 'summaryAnalytics', payload: { inputs: calcInputs, results: results ?? null } },
            finish,
            () => finish(null)
        );
        if (!posted) {
            timer = setTimeout(() => {
                try {
                    finish(computeSummaryAnalytics(calcInputs, results ?? null));
                } catch {
                    finish(null);
                }
            }, 20);
        }

        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
            channel.cancel();
        };
    }, [inputs, results]);

    const isLoading = Boolean(inputs) && (state.inputs !== inputs || state.results !== results);
    return {
        crashSummary: state.data?.crashSummary ?? null,
        oneMoreYear: state.data?.oneMoreYear ?? null,
        monteCarlo: state.data?.monteCarlo ?? null,
        historicalBacktest: state.data?.historicalBacktest ?? null,
        isLoading,
        hasData: state.data !== null,
    };
}
