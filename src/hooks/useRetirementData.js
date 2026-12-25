import { useState, useEffect, useCallback } from 'react';
import { normalizeInputs } from '../utils/profileUtils';
import {
    extractGlobalPensionFromDoc,
    extractLegacyGlobalSourcesFromDoc,
    mergeGlobalPensionFields,
    withFallbackPensionSources,
} from '../utils/pensionFields';
import { createDefaultIncomeSources } from '../utils/pensionCalculator';
import { useAuth } from '../contexts/AuthContext';
import {
    getPensionSources,
    setPensionSources
} from '../utils/db';

export function useRetirementData(startupProfile) {
    const { currentUser } = useAuth();
    const uid = currentUser?.uid;

    const [inputs, setInputs] = useState(() => normalizeInputs({}));
    const [inputsLoaded, setInputsLoaded] = useState(false);
    const [pensionInputs, setPensionInputs] = useState(null);
    const [defaultPensionSources, setDefaultPensionSources] = useState(null);
    const [loadFailure, setLoadFailure] = useState(null);

    // Only explicitly saved profiles are eligible for startup.
    useEffect(() => {
        setLoadFailure(null);
        setPensionInputs(null);
        setDefaultPensionSources(null);
        setInputs(normalizeInputs({}));
        if (!uid) {
            setInputsLoaded(false);
            return;
        }
        setInputsLoaded(false);

        let cancelled = false;

        async function loadData() {
            try {
                // Initialize empty inputs
                let baseInputs = normalizeInputs({});
                let legacySources = null;

                const pensionData = await getPensionSources(uid);

                if (pensionData) {
                    const extracted = extractLegacyGlobalSourcesFromDoc(pensionData);
                    if (Array.isArray(extracted)) {
                        const pensionSources = [...extracted];
                        const niExists = pensionSources.some(s => s.type === 'nationalInsurance');
                        if (!niExists) {
                            try {
                                const defaults = createDefaultIncomeSources(baseInputs);
                                const niSource = defaults.find(s => s.type === 'nationalInsurance');
                                if (niSource) pensionSources.push(niSource);
                            } catch (err) {
                                console.error('Error recreating default NI source:', err);
                            }
                        }
                        legacySources = pensionSources;
                        baseInputs.pensionIncomeSources = pensionSources;
                    }

                    baseInputs = {
                        ...baseInputs,
                        ...extractGlobalPensionFromDoc(pensionData),
                        ...(legacySources ? { pensionIncomeSources: legacySources } : {}),
                    };
                }

                if (!cancelled) {
                    setDefaultPensionSources(legacySources);
                    setPensionInputs(baseInputs);
                }
            } catch (err) {
                console.error('Error loading retirement data from Firestore:', err);
                if (!cancelled) setLoadFailure('pension');
            }
        }

        loadData();
        return () => {
            cancelled = true;
        };
    }, [uid]);

    // Hydrate once from the live list. Later snapshots must never replace local edits.
    useEffect(() => {
        if (inputsLoaded || !pensionInputs || startupProfile === undefined) return;
        try {
            setInputs(startupProfile?.data
                ? withFallbackPensionSources(
                    mergeGlobalPensionFields(normalizeInputs(startupProfile.data), pensionInputs),
                    pensionInputs.pensionIncomeSources
                )
                : pensionInputs);
            setPensionInputs(null);
            setInputsLoaded(true);
        } catch {
            setLoadFailure('profiles');
        }
    }, [inputsLoaded, pensionInputs, startupProfile]);

    /**
     * Explicitly save global pension metadata (Masleka summary, interest rate, ages, 161d, AI insight).
     * Note: `sources` is only persisted globally when `saveSourcesGlobally` is explicitly true
     * (e.g. when no profile is active); otherwise `pensionIncomeSources` is per-profile.
     */
    const saveGlobalPension = useCallback(async (sources, interestRate, aiInsight, maslekaSummary, settings = {}) => {
        if (!uid) throw new Error('Cannot save pension sources');
        const dataToSave = {};
        if (settings.saveSourcesGlobally && Array.isArray(sources)) {
            dataToSave.sources = sources;
        }
        if (interestRate !== undefined) dataToSave.interestRate = interestRate;
        for (const key of ['officialRetirementAge', 'managerInsuranceAge', 'form161d', 'rateStartAge']) {
            if (settings[key] !== undefined) dataToSave[key] = settings[key];
        }
        if (aiInsight != null) dataToSave.aiInsight = JSON.parse(JSON.stringify(aiInsight));
        if (maslekaSummary !== undefined) {
            dataToSave.maslekaSummary = maslekaSummary ? JSON.parse(JSON.stringify(maslekaSummary)) : null;
        }
        await setPensionSources(uid, dataToSave);
    }, [uid]);

    /**
     * Safe wrapper for setInputs that preserves global pension fields and per-profile
     * `pensionIncomeSources` during partial updates.
     */
    const safeSetInputs = useCallback((update) => {
        setInputs(prev => {
            const next = typeof update === 'function' ? update(prev) : update;
            const merged = mergeGlobalPensionFields(next, prev, { onlyIfMissing: true });
            if (merged && merged.pensionIncomeSources === undefined && Array.isArray(prev?.pensionIncomeSources)) {
                return { ...merged, pensionIncomeSources: prev.pensionIncomeSources };
            }
            return merged;
        });
    }, []);

    return {
        inputs, setInputs: safeSetInputs, saveGlobalPension, defaultPensionSources, inputsLoaded, loadFailure,
    };
}
