import { findRecommendedRetirementAge, computeYearsAheadReadinessScores } from '../utils/readinessScore';

self.onmessage = async ({ data }) => {
    const { requestId, type, inputs, results, budgetData, budgetPreferences } = data;
    try {
        const result = type === 'yearsAhead'
            ? await computeYearsAheadReadinessScores(inputs, { budgetData, budgetPreferences })
            : await findRecommendedRetirementAge(inputs, results, budgetData, { budgetPreferences });
        self.postMessage({ requestId, result });
    } catch (error) {
        self.postMessage({ requestId, error: error?.message || 'Readiness worker failed' });
    }
};
