import { runProjectionWithGoalSeek } from './calculators/goalSeek';

export function compareProjections(plans) {
    return plans.map(plan => {
        try {
            return runProjectionWithGoalSeek(plan).projection;
        } catch {
            // A malformed saved profile must not suppress the other columns.
            return null;
        }
    });
}
