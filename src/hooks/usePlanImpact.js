import { useEffect, useState } from 'react';
import { createSimulationWorker, createWorkerChannel } from './workerChannel';
import { useDeepCompareMemo } from './useDeepCompare';

function clean({ pensionMaslekaSummary: _summary, pensionAIInsight: _insight, ...inputs }) {
    return inputs;
}

export function usePlanImpact(type, from, to) {
    const job = useDeepCompareMemo(from && to ? { type, payload: { from: clean(from), to: clean(to) } } : null);
    const [state, setState] = useState(null);
    useEffect(() => {
        if (!job) {
            setState(null);
            return;
        }
        const channel = createWorkerChannel(createSimulationWorker);
        const fail = () => setState({ job, error: true });
        if (!channel.run(job, result => setState({ job, result }), fail,
            progress => setState({ job, progress }))) fail();
        return () => channel.dispose();
    }, [job]);
    return job && state?.job === job ? state : {};
}
