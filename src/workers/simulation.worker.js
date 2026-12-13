import { compareProjections } from '../utils/compareProjections';
import { compareWithdrawalStrategies } from '../utils/strategyComparison';
import { explainGap, previewChange } from '../utils/planImpact';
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
        } else if (type === 'gap') {
            result = explainGap(payload.from, payload.to);
        } else if (type === 'preview') {
            result = previewChange(payload.from, payload.to, progress =>
                self.postMessage({ requestId, type, progress }));
        } else if (type === 'strategies') {
            result = compareWithdrawalStrategies(inputs, progress =>
                self.postMessage({ requestId, type, progress }));
        } else if (type === 'compare') {
            result = compareProjections(payload);
        } else if (type === 'safeBucketMC') {
            result = runSafeBucketMonteCarlo(payload);
        } else if (type === 'summaryAnalytics') {
            result = computeSummaryAnalytics(payload.inputs, payload.results);
        } else {
            result = calculateSimulation(inputs, simulationType, progress => {
                self.postMessage({ requestId, type, progress });
            });
        }
        self.postMessage({ requestId, type, result, error: null });
    } catch (error) {
        const message = (error && typeof error.message === 'string' && error.message.trim())
            ? error.message
            : (String(error || '') || 'Worker calculation failed');
        self.postMessage({ requestId, type, result: null, error: message });
    }
};
