import { mergeGlobalPensionFields, withFallbackPensionSources } from './pensionFields';
import { normalizeInputs } from './profileUtils';

// Only these shared values may override a saved plan. In particular, the
// pension inclusion switch, pension income sources, and spending target belong to each profile.
export function projectionContext(inputs, settings, language, capeRatio, fallbackPensionSources = null) {
    // Legacy profiles saved before `pensionIncomeSources` became per-profile must fall back to
    // the untouched `fallbackPensionSources` (default global doc), NEVER to the active profile's edits.
    const fallback = Array.isArray(fallbackPensionSources)
        ? fallbackPensionSources
        : (Array.isArray(inputs?.pensionIncomeSources) ? inputs.pensionIncomeSources : null);
    return mergeGlobalPensionFields({
        language,
        capeRatio,
        fourPercentMode: settings.fourPercentMode,
        autoDisablePastEvents: settings.autoDisablePastEvents ?? true,
        fiscalParameters: settings.fiscalParameters,
        familyStatus: settings.familyStatus,
        ...(fallback ? { _fallbackPensionIncomeSources: fallback } : {}),
    }, inputs);
}

export function savedProjectionInputs(data, context) {
    const { _fallbackPensionIncomeSources, ...restContext } = context || {};
    return withFallbackPensionSources(
        { ...normalizeInputs(data), ...restContext },
        _fallbackPensionIncomeSources
    );
}
