import { useState, useEffect, useCallback } from 'react';
import { normalizeInputs } from '../utils/profileUtils';
import { extractGlobalPensionFromDoc, mergeGlobalPensionFields } from '../utils/pensionFields';
import { createDefaultIncomeSources } from '../utils/pensionCalculator';
import { useAuth } from '../contexts/AuthContext';
import {
    getPensionSources,
    setPensionSources,
    getProfiles,
    getUserSettings
} from '../utils/db';

export function useRetirementData() {
    const { currentUser } = useAuth();
    const uid = currentUser?.uid;

    const [inputs, setInputs] = useState(() => normalizeInputs({}));
    const [inputsLoaded, setInputsLoaded] = useState(false);

    // Only explicitly saved profiles are eligible for startup.
    useEffect(() => {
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

                const [pensionData, settings, profiles] = await Promise.all([
                    getPensionSources(uid),
                    getUserSettings(uid),
                    getProfiles(uid),
                ]);

                if (pensionData) {
                    let pensionSources = [];
                    if (Array.isArray(pensionData.sources)) {
                        pensionSources = pensionData.sources;
                    } else if (Array.isArray(pensionData)) {
                        pensionSources = pensionData;
                    }

                    if (Array.isArray(pensionSources)) {
                        pensionSources = pensionSources.filter(s => s != null);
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
                        baseInputs.pensionIncomeSources = pensionSources;
                    }

                    baseInputs = {
                        ...baseInputs,
                        ...extractGlobalPensionFromDoc(pensionData),
                        pensionIncomeSources: baseInputs.pensionIncomeSources,
                    };
                }

                const lastProfileId = settings?.lastLoadedProfileId;
                const saved = lastProfileId && profiles?.find(p => p.id === lastProfileId)?.data;
                if (saved) {
                    baseInputs = mergeGlobalPensionFields(normalizeInputs(saved), baseInputs);
                }

                if (cancelled) return;
                setInputs(baseInputs);
                setInputsLoaded(true);
            } catch (err) {
                console.error('Error loading retirement data from Firestore:', err);
                if (!cancelled) setInputsLoaded(true); // unblock alerts even on error
            }
        }

        loadData();
        return () => {
            cancelled = true;
        };
    }, [uid]);

    /**
     * Explicitly save global pension sources and optional interest rate.
     */
    const saveGlobalPension = useCallback(async (sources, interestRate, aiInsight, maslekaSummary, settings = {}) => {
        if (!uid || !Array.isArray(sources)) throw new Error('Cannot save pension sources');
        const dataToSave = { sources };
        if (interestRate !== undefined) dataToSave.interestRate = interestRate;
        for (const key of ['officialRetirementAge', 'managerInsuranceAge', 'form161d']) {
            if (settings[key] !== undefined) dataToSave[key] = settings[key];
        }
        if (aiInsight != null) dataToSave.aiInsight = JSON.parse(JSON.stringify(aiInsight));
        if (maslekaSummary !== undefined) {
            dataToSave.maslekaSummary = maslekaSummary ? JSON.parse(JSON.stringify(maslekaSummary)) : null;
        }
        await setPensionSources(uid, dataToSave);
    }, [uid]);

    /**
     * Safe wrapper for setInputs that preserves global pension fields during partial updates.
     */
    const safeSetInputs = useCallback((update) => {
        setInputs(prev => {
            const next = typeof update === 'function' ? update(prev) : update;
            return mergeGlobalPensionFields(next, prev, { onlyIfMissing: true });
        });
    }, []);

    return {
        inputs, setInputs: safeSetInputs, saveGlobalPension, inputsLoaded,
    };
}
