import { createWorkerChannel } from '../hooks/workerChannel';
import { getBudgetTargetRatio, getDisplayPref } from './displayPrefs';
import { findRecommendedRetirementAge, computeYearsAheadReadinessScores } from './readinessScore';

export async function runRetirementAgeSearch(inputs, results, budgetData, { signal } = {}) {
    const budgetPreferences = {
        targetRatio: getBudgetTargetRatio(),
        inflateBudget: getDisplayPref('budgetInflation'),
    };
    const channel = createWorkerChannel(() => new Worker(
        new URL('../workers/readiness.worker.js', import.meta.url), { type: 'module' },
    ));
    const { pensionMaslekaSummary: _masleka, pensionAIInsight: _insight, ...calcInputs } = inputs;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
        return await new Promise((resolve, reject) => {
            const finish = (settle, value) => {
                signal?.removeEventListener('abort', onAbort);
                settle(value);
            };
            const onAbort = () => finish(reject, new DOMException('Aborted', 'AbortError'));
            signal?.addEventListener('abort', onAbort, { once: true });
            const fallback = () => {
                findRecommendedRetirementAge(calcInputs, results, budgetData, { signal, budgetPreferences })
                    .then(value => finish(resolve, value), error => finish(reject, error));
            };
            const posted = channel.run({ inputs: calcInputs, results, budgetData, budgetPreferences },
                value => finish(resolve, value), fallback);
            if (!posted) fallback();
        });
    } finally {
        channel.dispose();
    }
}

export async function runYearsAheadReadinessScores(inputs, budgetData, { signal, onProgress } = {}) {
    const budgetPreferences = {
        targetRatio: getBudgetTargetRatio(),
        inflateBudget: getDisplayPref('budgetInflation'),
    };
    const channel = createWorkerChannel(() => new Worker(
        new URL('../workers/readiness.worker.js', import.meta.url), { type: 'module' },
    ));
    const { pensionMaslekaSummary: _masleka, pensionAIInsight: _insight, ...calcInputs } = inputs;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
        return await new Promise((resolve, reject) => {
            const finish = (settle, value) => {
                signal?.removeEventListener('abort', onAbort);
                settle(value);
            };
            const onAbort = () => finish(reject, new DOMException('Aborted', 'AbortError'));
            signal?.addEventListener('abort', onAbort, { once: true });
            const fallback = () => {
                computeYearsAheadReadinessScores(calcInputs, { budgetData, budgetPreferences, signal, onProgress })
                    .then(value => finish(resolve, value), error => finish(reject, error));
            };
            const posted = channel.run({ type: 'yearsAhead', inputs: calcInputs, budgetData, budgetPreferences },
                value => finish(resolve, value), fallback);
            if (!posted) fallback();
        });
    } finally {
        channel.dispose();
    }
}
