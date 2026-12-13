import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
    createProfileWithHistory,
    overwriteProfileWithHistory,
    updateProfile as dbUpdateProfile,
    savePreviewField,
    deleteProfileDoc,
    onProfilesSnapshot,
    getUserSettings,
    setUserSettings,
    appendProfileHistory,
    getProfileHistory,
    deleteProfileHistoryEntry,
    updateProfileHistoryEntry
} from '../utils/db';
import { normalizeInputs } from '../utils/profileUtils';

function refreshHistory(profileId) {
    window.dispatchEvent(new CustomEvent('rc-profile-history-updated', { detail: profileId }));
}

// Default number of profile versions retained before pruning oldest.
// User can raise/disable this (null = unlimited) via settings.profileHistoryLimit.
const DEFAULT_PROFILE_HISTORY_LIMIT = 100;

export function useProfiles(initialProfileId) {
    const { currentUser } = useAuth();
    const [profiles, setProfiles] = useState([]);
    const profilesRef = useRef(profiles);
    profilesRef.current = profiles;
    const [selectedId, setLastLoadedProfileId] = useState(undefined);
    const lastLoadedProfileId = selectedId === undefined
        ? (profiles.find(profile => profile.id === initialProfileId && profile.data)?.id ?? null)
        : selectedId;
    const [profilesLoaded, setProfilesLoaded] = useState(false);
    const [profilesLoadFailed, setProfilesLoadFailed] = useState(false);
    const [subscriptionAttempt, setSubscriptionAttempt] = useState(0);
    const [saveError, setSaveError] = useState(null);

    const uid = currentUser?.uid;

    useEffect(() => {
        if (!uid) return;
        let cancelled = false;
        setProfilesLoadFailed(false);
        const unsubscribe = onProfilesSnapshot(uid, (profilesList) => {
            if (cancelled) return;
            setProfilesLoadFailed(false);
            setProfiles(profilesList);
            setProfilesLoaded(true);
        }, () => {
            if (!cancelled) setProfilesLoadFailed(true);
        });

        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, [uid, subscriptionAttempt]);

    // Resolve the retention cap: a positive number caps versions, null = unlimited.
    const resolveHistoryLimit = useCallback(async () => {
        try {
            const settings = await getUserSettings(uid);
            if (settings && Object.prototype.hasOwnProperty.call(settings, 'profileHistoryLimit')) {
                return settings.profileHistoryLimit; // number | null
            }
        } catch (err) {
            console.error('Error reading profileHistoryLimit:', err);
            return null; // Never prune when the user's retention preference is unknown.
        }
        return DEFAULT_PROFILE_HISTORY_LIMIT;
    }, [uid]);

    const saveProfile = useCallback(async (name, data, sourceId = null) => {
        if (!uid) return null;

        const normalizedData = normalizeInputs(data || {});
        const newProfile = {
            id: crypto.randomUUID(),
            name,
            data: normalizedData
        };

        try {
            await createProfileWithHistory(uid, newProfile, sourceId);
            setProfiles(prev => prev.some(p => p.id === newProfile.id) ? prev : [...prev, newProfile]);
            setSaveError(null);
            return newProfile;
        } catch (err) {
            console.error('Error saving profile:', err);
            setSaveError('Failed to save profile.');
            // Revert on error
            setProfiles(prev => prev.filter(p => p.id !== newProfile.id));
            return null;
        }
    }, [uid]);

    const saveSingleChange = useCallback(async (profile, field, value) => {
        if (!uid) throw new Error('No active user');
        await savePreviewField(uid, profile, field, value, await resolveHistoryLimit());
        refreshHistory(profile.id);
    }, [uid, resolveHistoryLimit]);

    const updateProfile = useCallback(async (id, data, sourceId = null) => {
        if (!uid) throw new Error('No active user');
        const normalizedData = normalizeInputs(data || {});

        if (sourceId && sourceId !== id) {
            try {
                const patch = await overwriteProfileWithHistory(uid, id, normalizedData, sourceId);
                setProfiles(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p));
                refreshHistory(id);
                setSaveError(null);
                return { id, ...patch };
            } catch (error) {
                setSaveError('Failed to replace profile and history.');
                throw error;
            }
        }

        try {
            const updatedProfile = await dbUpdateProfile(uid, id, { data: normalizedData, aiInsights: null }, await resolveHistoryLimit());
            if (updatedProfile) {
                setProfiles(prev => prev.map(p => p.id === id ? updatedProfile : p));
            }
            refreshHistory(id);
            setSaveError(null);
            return updatedProfile || { id, data: normalizedData, aiInsights: null };
        } catch (err) {
            console.error('Error updating profile:', err);
            setSaveError('Failed to update profile.');
            throw err;
        }
    }, [uid, resolveHistoryLimit]);

    const renameProfile = useCallback((id, newName) => {
        if (!uid) return;

        // Capture previous state synchronously from ref (safe under React 18 batching)
        const prevProfiles = profilesRef.current;

        // Optimistic update
        setProfiles(prev => prev.map(p => p.id === id ? { ...p, name: newName } : p));

        dbUpdateProfile(uid, id, { name: newName }).catch(err => {
            console.error('Error renaming profile:', err);
            setSaveError('Failed to rename profile.');
            setProfiles(prevProfiles);
        });

        setSaveError(null);
    }, [uid]);

    const deleteProfile = useCallback((id) => {
        if (!uid) return;

        // Capture previous state synchronously from ref (safe under React 18 batching)
        const prevProfiles = profilesRef.current;

        // Optimistic update
        setProfiles(prev => prev.filter(p => p.id !== id));

        deleteProfileDoc(uid, id)
            .then(() => {
                // Clear last loaded only after Firestore deletion succeeds
                if (lastLoadedProfileId === id) {
                    setLastLoadedProfileId(null);
                    setUserSettings(uid, { lastLoadedProfileId: null }).catch(console.error);
                }
            })
            .catch(err => {
                console.error('Error deleting profile:', err);
                setSaveError('Failed to delete profile.');
                setProfiles(prevProfiles);
            });

        setSaveError(null);
    }, [uid, lastLoadedProfileId]);

    const markProfileAsLoaded = useCallback(async (id) => {
        if (!uid) return;
        setLastLoadedProfileId(id);
        await setUserSettings(uid, { lastLoadedProfileId: id });
    }, [uid]);

    const updateProfileInsights = useCallback((id, insights) => {
        if (!uid || !id) return;
        setProfiles(prev => prev.map(p => p.id === id ? { ...p, aiInsights: insights } : p));
        dbUpdateProfile(uid, id, { aiInsights: insights }).catch(err => {
            console.error('Error saving profile insights:', err);
        });
    }, [uid]);

    const clearSaveError = () => setSaveError(null);

    // ── Change history accessors (used by ProfileHistoryModal) ──────────
    const getHistory = useCallback((profileId) => {
        if (!uid || !profileId) return Promise.resolve([]);
        return getProfileHistory(uid, profileId);
    }, [uid]);

    const deleteHistoryEntry = useCallback((profileId, versionId) => {
        if (!uid || !profileId || !versionId) return Promise.resolve();
        return deleteProfileHistoryEntry(uid, profileId, versionId);
    }, [uid]);

    const updateHistoryEntry = useCallback((profileId, versionId, patch) => {
        if (!uid || !profileId || !versionId) return Promise.resolve();
        return updateProfileHistoryEntry(uid, profileId, versionId, patch);
    }, [uid]);

    const addHistoryEntry = useCallback(async (profileId, entry) => {
        if (!uid || !profileId || !entry) return null;
        const limit = await resolveHistoryLimit();
        return appendProfileHistory(uid, profileId, entry, limit);
    }, [uid, resolveHistoryLimit]);

    const getHistoryLimit = useCallback(() => resolveHistoryLimit(), [resolveHistoryLimit]);

    const setHistoryLimit = useCallback(async (value) => {
        if (!uid) return;
        // value: positive number to cap, or null for unlimited.
        const limit = (typeof value === 'number' && value > 0) ? Math.round(value) : null;
        await setUserSettings(uid, { profileHistoryLimit: limit });
    }, [uid]);

    return {
        profiles, saveProfile, updateProfile, saveSingleChange, renameProfile, deleteProfile,
        lastLoadedProfileId, markProfileAsLoaded, updateProfileInsights,
        profilesLoaded, profilesLoadFailed, retryProfiles: () => setSubscriptionAttempt(n => n + 1),
        saveError, clearSaveError,
        getHistory, deleteHistoryEntry, updateHistoryEntry, addHistoryEntry, getHistoryLimit, setHistoryLimit,
    };
}
