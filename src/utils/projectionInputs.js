import { mergeGlobalPensionFields } from './pensionFields';
import { normalizeInputs } from './profileUtils';

// Only these shared values may override a saved plan. In particular, the
// pension inclusion switch and the spending target belong to each profile.
export function projectionContext(inputs, settings, language, capeRatio) {
    return mergeGlobalPensionFields({
        language,
        capeRatio,
        fourPercentMode: settings.fourPercentMode,
        autoDisablePastEvents: settings.autoDisablePastEvents ?? true,
        fiscalParameters: settings.fiscalParameters,
        familyStatus: settings.familyStatus,
    }, inputs);
}

export function savedProjectionInputs(data, context) {
    return { ...normalizeInputs(data), ...context };
}
