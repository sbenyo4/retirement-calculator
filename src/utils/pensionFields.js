/**
 * Single Source of Truth for global pension fields stored in the Firestore `pensionSources`
 * document and hydrated onto `inputs`.
 *
 * Adding a new global pension field here automatically propagates it across:
 *  - initial load & partial `setInputs` preservation (`useRetirementData.js`)
 *  - profile save stripping (`ProfileManager.jsx`)
 *  - profile version restore (`App.jsx`)
 *  - Compare-mode modal hydration (`ResultsDashboard.jsx`)
 *  - encrypted backup restore (`backupUtils.js`)
 */

export const GLOBAL_PENSION_FIELD_ENTRIES = Object.freeze([
    { docKey: 'sources',               inputKey: 'pensionIncomeSources',         isArray: true },
    { docKey: 'interestRate',          inputKey: 'pensionInterestRate',          isArray: false },
    { docKey: 'officialRetirementAge', inputKey: 'pensionOfficialRetirementAge', isArray: false },
    { docKey: 'managerInsuranceAge',   inputKey: 'pensionManagerInsuranceAge',   isArray: false },
    { docKey: 'form161d',              inputKey: 'pensionForm161d',              isArray: false },
    { docKey: 'aiInsight',             inputKey: 'pensionAIInsight',             isArray: false, ignoreNull: true },
    { docKey: 'maslekaSummary',        inputKey: 'pensionMaslekaSummary',        isArray: false, ignoreNull: true },
]);

export const GLOBAL_PENSION_INPUT_KEYS = Object.freeze(
    GLOBAL_PENSION_FIELD_ENTRIES.map(entry => entry.inputKey)
);

/**
 * Extracts global pension fields from a Firestore `pensionSources` document into an `inputs` patch.
 */
export function extractGlobalPensionFromDoc(pensionDoc) {
    const patch = {};
    if (!pensionDoc || typeof pensionDoc !== 'object') return patch;

    for (const { docKey, inputKey, isArray, ignoreNull } of GLOBAL_PENSION_FIELD_ENTRIES) {
        const val = pensionDoc[docKey];
        if (isArray) {
            if (Array.isArray(val)) patch[inputKey] = val;
        } else if (ignoreNull) {
            if (val != null) patch[inputKey] = val;
        } else if (val !== undefined) {
            patch[inputKey] = val;
        }
    }
    return patch;
}

/**
 * Merges global pension fields from `sourceInputs` onto `targetInputs`.
 * When `onlyIfMissing` is true (e.g. `safeSetInputs` partial updates), existing values on
 * `targetInputs` are kept and only omitted (`undefined`) fields are copied from `sourceInputs`.
 */
export function mergeGlobalPensionFields(targetInputs, sourceInputs, { onlyIfMissing = false } = {}) {
    if (!targetInputs || typeof targetInputs !== 'object') return targetInputs;
    if (!sourceInputs || typeof sourceInputs !== 'object') return targetInputs;

    const patch = {};
    for (const { inputKey, isArray, ignoreNull } of GLOBAL_PENSION_FIELD_ENTRIES) {
        const srcVal = sourceInputs[inputKey];
        const tgtVal = targetInputs[inputKey];

        if (isArray) {
            if (onlyIfMissing) {
                const srcHasItems = Array.isArray(srcVal) && srcVal.length > 0;
                const tgtOmitted = tgtVal === undefined || tgtVal === null;
                if (srcHasItems && tgtOmitted) patch[inputKey] = srcVal;
            } else if (srcVal !== undefined) {
                patch[inputKey] = srcVal;
            }
            continue;
        }

        if (onlyIfMissing) {
            if (srcVal !== undefined && tgtVal === undefined) {
                patch[inputKey] = srcVal;
            }
        } else if (ignoreNull) {
            if (srcVal != null) patch[inputKey] = srcVal;
        } else if (srcVal !== undefined) {
            patch[inputKey] = srcVal;
        }
    }

    return Object.keys(patch).length > 0 ? { ...targetInputs, ...patch } : targetInputs;
}

/**
 * Returns a shallow copy of `inputs` with all global pension fields removed
 * (used before saving per-profile data to Firestore).
 */
export function stripGlobalPensionFields(inputs) {
    if (!inputs || typeof inputs !== 'object') return inputs;
    const copy = { ...inputs };
    for (const key of GLOBAL_PENSION_INPUT_KEYS) {
        delete copy[key];
    }
    return copy;
}
