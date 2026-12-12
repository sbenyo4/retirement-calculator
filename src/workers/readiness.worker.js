import { findRecommendedRetirementAge } from '../utils/readinessScore';

self.onmessage = async ({ data }) => {
    const { requestId, inputs, results, budgetData, budgetPreferences } = data;
    try {
        const result = await findRecommendedRetirementAge(inputs, results, budgetData, { budgetPreferences });
        self.postMessage({ requestId, result });
    } catch (error) {
        self.postMessage({ requestId, error: error?.message || 'Retirement age search failed' });
    }
};
