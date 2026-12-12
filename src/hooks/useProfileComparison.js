import { useEffect, useMemo, useRef, useState } from 'react';
import { useDeepCompareMemo } from './useDeepCompare';
import { createSimulationWorker, createWorkerChannel } from './workerChannel';
import { savedProjectionInputs } from '../utils/projectionInputs';

export function useProfileComparison(enabled, selectedIds, profiles, context) {
    const channelRef = useRef(null);
    const [completed, setCompleted] = useState(null);
    // Keep names out of the worker key. A rename only changes column labels.
    const selected = useDeepCompareMemo(enabled ? selectedIds.map(id => ({
        id, data: profiles.find(profile => profile.id === id)?.data,
    })).filter(item => item.data) : []);
    const plans = useMemo(() => selected.map(({ data }) =>
        savedProjectionInputs(data, context)), [selected, context]);

    useEffect(() => {
        if (!plans.length) {
            channelRef.current?.dispose();
            channelRef.current = null;
            setCompleted(null);
            return;
        }
        if (!channelRef.current) channelRef.current = createWorkerChannel(createSimulationWorker);
        const channel = channelRef.current;
        let cancelled = false;
        const finish = results => {
            if (!cancelled) setCompleted({ plans, results });
        };
        const payload = plans.map(({ pensionMaslekaSummary: _m, pensionAIInsight: _ai, ...plan }) => plan);
        const fallback = async () => {
            try {
                const { compareProjections } = await import('../utils/compareProjections');
                if (!cancelled) finish(compareProjections(payload));
            } catch {
                finish(plans.map(() => null));
            }
        };
        if (!channel.run({ type: 'compare', payload }, finish, fallback)) void fallback();
        return () => {
            cancelled = true;
            channel.cancel();
        };
    }, [plans]);

    useEffect(() => () => {
        channelRef.current?.dispose();
        channelRef.current = null;
    }, []);

    return useMemo(() => selected.map(({ id }, index) => ({
        id,
        name: profiles.find(profile => profile.id === id)?.name || id,
        inputs: plans[index],
        pending: completed?.plans !== plans,
        results: completed?.plans === plans ? completed.results[index] : null,
    })), [selected, profiles, plans, completed]);
}
