import { useState, useEffect, useCallback } from 'react';
import { normalizeInputs } from '../utils/profileUtils';
import { extractGlobalPensionFromDoc, mergeGlobalPensionFields } from '../utils/pensionFields';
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
    const [loadFailure, setLoadFailure] = useState(null);

    // Only explicitly saved profiles are eligible for startup.
    useEffect(() => {
        setLoadFailure(null);
        setPensionInputs(null);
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

                const pensionData = await getPensionSources(uid);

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

                if (!cancelled) setPensionInputs(baseInputs);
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
                ? mergeGlobalPensionFields(normalizeInputs(startupProfile.data), pensionInputs)
                : pensionInputs);
            setPensionInputs(null);
            setInputsLoaded(true);
        } catch {
            setLoadFailure('profiles');
        }
    }, [inputsLoaded, pensionInputs, startupProfile]);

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
        inputs, setInputs: safeSetInputs, saveGlobalPension, inputsLoaded, loadFailure,
    };
}
