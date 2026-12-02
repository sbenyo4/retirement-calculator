import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
    saveProfile as dbSaveProfile,
    updateProfile as dbUpdateProfile,
    deleteProfileDoc,
    onProfilesSnapshot,
    getUserSettings,
    setUserSettings,
    setCurrentSession,
    appendProfileHistory,
    getProfileHistory,
    deleteProfileHistoryEntry,
    updateProfileHistoryEntry
} from '../utils/db';
import { normalizeInputs, diffProfileData } from '../utils/profileUtils';

// Default number of profile versions retained before pruning oldest.
// User can raise/disable this (null = unlimited) via settings.profileHistoryLimit.
const DEFAULT_PROFILE_HISTORY_LIMIT = 100;

export function useProfiles() {
    const { currentUser } = useAuth();
    const [profiles, setProfiles] = useState([]);
    const profilesRef = useRef(profiles);
    profilesRef.current = profiles;
    const [lastLoadedProfileId, setLastLoadedProfileId] = useState(null);
    const [profilesLoaded, setProfilesLoaded] = useState(false);
    const [saveError, setSaveError] = useState(null);

    const uid = currentUser?.uid;

    // Subscribe to profiles in real-time
    useEffect(() => {
        if (!uid) {
            setProfiles([]);
            setProfilesLoaded(true);
            return;
        }

        let cancelled = false;
        setProfilesLoaded(false);

        // Load last loaded profile ID from settings
        getUserSettings(uid).then(settings => {
            if (cancelled) return;
            setLastLoadedProfileId(settings?.lastLoadedProfileId || null);
        }).catch(err => {
            if (cancelled) return;
            console.error('Error loading lastLoadedProfileId:', err);
        });

        // Real-time listener for profiles
        const unsubscribe = onProfilesSnapshot(uid, (profilesList) => {
            if (cancelled) return;
            setProfiles(profilesList);
            setProfilesLoaded(true);
        });

        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, [uid]);

    // Resolve the retention cap: a positive number caps versions, null = unlimited.
    const resolveHistoryLimit = useCallback(async () => {
        try {
            const settings = await getUserSettings(uid);
            if (settings && Object.prototype.hasOwnProperty.call(settings, 'profileHistoryLimit')) {
                return settings.profileHistoryLimit; // number | null
            }
        } catch (err) {
            console.error('Error reading profileHistoryLimit:', err);
        }
        return DEFAULT_PROFILE_HISTORY_LIMIT;
    }, [uid]);

    // Record a version snapshot on explicit save/update. Fire-and-forget: never blocks
    // the save UX, and only writes when something actually changed (for updates).
    const recordHistory = useCallback(async (profileId, prevData, nextData, source) => {
        if (!uid || !profileId || !nextData) return;
        try {
            const changes = diffProfileData(prevData, nextData);
            if (source === 'update' && changes.length === 0) return; // no-op save
            const limit = await resolveHistoryLimit();
            await appendProfileHistory(uid, profileId, {
                createdAt: Date.now(),
                data: nextData,
                changes,
                source,
            }, limit);
        } catch (err) {
            console.error('Error recording profile history:', err);
        }
    }, [uid, resolveHistoryLimit]);

    const saveProfile = useCallback(async (name, data) => {
        if (!uid) return null;

        const normalizedData = normalizeInputs(data || {});
        const newProfile = {
            id: crypto.randomUUID(),
            name,
            data: normalizedData
        };

        // Optimistic update
        setProfiles(prev => [...prev, newProfile]);

        try {
            await dbSaveProfile(uid, newProfile);
            await setCurrentSession(uid, normalizedData, newProfile.id);
            recordHistory(newProfile.id, null, normalizedData, 'save'); // baseline version
            setSaveError(null);
            return newProfile;
        } catch (err) {
            console.error('Error saving profile:', err);
            setSaveError('Failed to save profile.');
            // Revert on error
            setProfiles(prev => prev.filter(p => p.id !== newProfile.id));
            return null;
        }
    }, [uid, recordHistory]);

    const updateProfile = useCallback(async (id, data) => {
        if (!uid) return;
        const normalizedData = normalizeInputs(data || {});

        // Capture previous state synchronously from ref (safe under React 18 batching)
        const prevProfiles = profilesRef.current;
        const prevData = prevProfiles.find(p => p.id === id)?.data || null;

        // Optimistic update
        setProfiles(prev => prev.map(p => p.id === id ? { ...p, data: normalizedData, aiInsights: null } : p));

        try {
            const updatedProfile = await dbUpdateProfile(uid, id, { data: normalizedData, aiInsights: null });
            if (updatedProfile) {
                setProfiles(prev => prev.map(p => p.id === id ? updatedProfile : p));
            }
            await setCurrentSession(uid, normalizedData, id);
            recordHistory(id, prevData, normalizedData, 'update');
            setSaveError(null);
            return updatedProfile || { id, data: normalizedData, aiInsights: null };
        } catch (err) {
            console.error('Error updating profile:', err);
            setSaveError('Failed to update profile.');
            setProfiles(prevProfiles);
            throw err;
        }
    }, [uid, recordHistory]);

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
        profiles, saveProfile, updateProfile, renameProfile, deleteProfile,
        lastLoadedProfileId, markProfileAsLoaded, updateProfileInsights,
        profilesLoaded, saveError, clearSaveError,
        getHistory, deleteHistoryEntry, updateHistoryEntry, addHistoryEntry, getHistoryLimit, setHistoryLimit,
    };
}
