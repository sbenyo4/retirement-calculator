import { calculateSimulation } from '../utils/simulation-calculator';
import { runProjectionWithGoalSeek } from '../utils/calculators/goalSeek';
import { runSafeBucketMonteCarlo } from '../utils/safeBucketRecommendation';
import { computeSummaryAnalytics } from '../utils/retirementSummary';

self.onmessage = function (e) {
    const { requestId, type, inputs, simulationType, payload } = e.data;
    try {
        let result;
        if (type === 'projection') {
            result = runProjectionWithGoalSeek(inputs, { includeMonthlyBreakEven: true });
        } else if (type === 'safeBucketMC') {
            result = runSafeBucketMonteCarlo(payload);
        } else if (type === 'summaryAnalytics') {
            result = computeSummaryAnalytics(payload.inputs, payload.results);
        } else {
            result = calculateSimulation(inputs, simulationType);
        }
        self.postMessage({ requestId, type, result, error: null });
    } catch (error) {
        const message = (error && typeof error.message === 'string' && error.message.trim())
            ? error.message
            : (String(error || '') || 'Worker calculation failed');
        self.postMessage({ requestId, type, result: null, error: message });
    }
};
