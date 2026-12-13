/**
 * Firestore database abstraction layer
 * All user data is stored under users/{uid}/...
 */
import { db } from '../firebase';
import { reportFailure } from './logger';
import { deepEqual } from '../hooks/useDeepCompare';
import { diffProfileData } from './profileUtils';
import {
    doc,
    getDoc,
    getDocFromServer,
    setDoc,
    deleteDoc,
    collection,
    getDocs,
    getDocsFromServer,
    onSnapshot,
    arrayUnion,
    runTransaction,
    writeBatch,
    updateDoc
} from 'firebase/firestore';

// ─── Error Wrapper ─────────────────────────────────────────────────

async function dbCall(fn, context) {
    try {
        return await fn();
    } catch (err) {
        const message = `[DB:${context}] ${err?.message || err}`;
        const wrapped = new Error(message);
        wrapped.cause = err;
        reportFailure('database', wrapped);
        throw wrapped;
    }
}

// ─── Document References ───────────────────────────────────────────

function userDoc(uid, ...pathSegments) {
    return doc(db, 'users', uid, ...pathSegments);
}

function settingsRef(uid) {
    return userDoc(uid, 'data', 'settings');
}

function pinLockRef(uid) {
    return userDoc(uid, 'data', 'pinLock');
}

function pensionSourcesRef(uid) {
    return userDoc(uid, 'data', 'pensionSources');
}

function rateLimitRef(uid) {
    return userDoc(uid, 'data', 'rateLimit');
}

function budgetItemsRef(uid) {
    return userDoc(uid, 'data', 'budgetItems');
}

function budgetAiInsightRef(uid) {
    return userDoc(uid, 'data', 'budgetAiInsight');
}

function checklistOverviewRef(uid) {
    return userDoc(uid, 'data', 'checklistOverview');
}

function normalizeBudgetItemStatus(item) {
    if (!item || typeof item !== 'object') return item;
    const paused = item.status === 'paused' || item.enabled === false;
    return {
        ...item,
        status: paused ? 'paused' : 'active',
        enabled: !paused
    };
}

function normalizeBudgetItemsStatus(items) {
    if (!Array.isArray(items)) return [];
    return items.map(normalizeBudgetItemStatus);
}

function stripUndefinedDeep(value) {
    if (Array.isArray(value)) {
        return value.map(stripUndefinedDeep);
    }

    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value)
                .filter(([, entryValue]) => entryValue !== undefined)
                .map(([key, entryValue]) => [key, stripUndefinedDeep(entryValue)])
        );
    }

    return value;
}

function checklistStateRef(uid) {
    return userDoc(uid, 'data', 'checklistState');
}

function generalRemindersRef(uid) {
    return userDoc(uid, 'data', 'generalReminders');
}

function dismissedRemindersRef(uid) {
    return userDoc(uid, 'data', 'dismissedReminders');
}

function profilesCollection(uid) {
    return collection(db, 'users', uid, 'profiles');
}

function profileRef(uid, profileId) {
    return doc(db, 'users', uid, 'profiles', profileId);
}

function profileHistoryCollection(uid, profileId) {
    return collection(db, 'users', uid, 'profiles', profileId, 'history');
}

function profileHistoryRef(uid, profileId, versionId) {
    return doc(db, 'users', uid, 'profiles', profileId, 'history', versionId);
}

// ─── Short-Lived Read Cache (dedupes rapid tab switches & modal opens) ───
const DB_CACHE_TTL_MS = 30_000;
const docCache = new Map();     // key -> { value, expiresAt }
const inFlightReads = new Map(); // key -> Promise

function readThroughCache(cacheKey, fetcher) {
    const cached = docCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return Promise.resolve(cached.value);
    }
    if (inFlightReads.has(cacheKey)) {
        return inFlightReads.get(cacheKey);
    }
    const promise = fetcher()
        .then((value) => {
            docCache.set(cacheKey, { value, expiresAt: Date.now() + DB_CACHE_TTL_MS });
            return value;
        })
        .finally(() => {
            inFlightReads.delete(cacheKey);
        });
    inFlightReads.set(cacheKey, promise);
    return promise;
}

function invalidateCache(cacheKey) {
    docCache.delete(cacheKey);
}

export function clearDbCache() {
    docCache.clear();
}

// ─── Settings ──────────────────────────────────────────────────────

export async function getUserSettings(uid) {
    return readThroughCache(`settings:${uid}`, () => dbCall(async () => {
        const snap = await getDoc(settingsRef(uid));
        return snap.exists() ? snap.data() : null;
    }, 'getUserSettings'));
}

export async function setUserSettings(uid, data) {
    invalidateCache(`settings:${uid}`);
    return dbCall(() => setDoc(settingsRef(uid), data, { merge: true }), 'setUserSettings');
}

export async function getPinLock(uid) {
    return dbCall(async () => {
        const snap = await getDoc(pinLockRef(uid));
        return snap.exists() ? snap.data() : null;
    }, 'getPinLock');
}

export async function setPinLock(uid, data) {
    return dbCall(() => setDoc(pinLockRef(uid), { ...data, updatedAt: Date.now() }), 'setPinLock');
}

// ─── Pension Sources ───────────────────────────────────────────────

export async function getPensionSources(uid) {
    return dbCall(async () => {
        const snap = await getDoc(pensionSourcesRef(uid));
        return snap.exists() ? snap.data() : null;
    }, 'getPensionSources');
}

export async function setPensionSources(uid, data) {
    return dbCall(() => setDoc(pensionSourcesRef(uid), { ...data, updatedAt: Date.now() }, { merge: true }), 'setPensionSources');
}

// ─── Profiles (subcollection) ──────────────────────────────────────

export async function getProfiles(uid) {
    return dbCall(async () => {
        const snap = await getDocsFromServer(profilesCollection(uid));
        return snap.docs.map(d => ({ ...d.data(), id: d.id }));
    }, 'getProfiles');
}

export async function getProfile(uid, profileId) {
    return dbCall(async () => {
        const snap = await getDoc(profileRef(uid, profileId));
        return snap.exists() ? { id: snap.id, ...snap.data() } : null;
    }, 'getProfile');
}

// Save As forks the complete timeline. Never prune the source or apply the
// retention limit during the copy. Subsequent edits use normal retention.
export async function createProfileWithHistory(uid, profile, sourceId) {
    return dbCall(async () => {
        const { id, ...fields } = profile;
        if (sourceId === id) throw new Error('A new profile ID is required');
        const entries = sourceId
            ? (await getDocsFromServer(profileHistoryCollection(uid, sourceId))).docs
                .map(snapshot => ({ id: snapshot.id, value: snapshot.data() }))
            : [];
        const now = Date.now();
        // A fork changes the plan, not the date of the last observed balance.
        // Only a brand-new plan starts a timeline with today's measurement.
        if (!sourceId) {
            entries.push({ id: crypto.randomUUID(), value: stripUndefinedDeep({
                createdAt: now, data: fields.data, changes: diffProfileData(null, fields.data), source: 'save',
            }) });
        }

        // Commit the parent last so a partial copy cannot appear as a saved profile.
        const staged = [];
        try {
            let batch = writeBatch(db);
            let refs = [];
            let bytes = 0;
            const encoder = new TextEncoder();
            for (const entry of entries) {
                const size = encoder.encode(JSON.stringify(entry.value)).length;
                if (refs.length >= 400 || bytes + size > 6 * 1024 * 1024) {
                    await batch.commit();
                    staged.push(...refs);
                    batch = writeBatch(db);
                    refs = [];
                    bytes = 0;
                }
                const ref = profileHistoryRef(uid, id, entry.id);
                batch.set(ref, entry.value);
                refs.push(ref);
                bytes += size;
            }
            batch.set(profileRef(uid, id), stripUndefinedDeep({ ...fields, updatedAt: now, dataUpdatedAt: now }));
            await batch.commit();
        } catch (error) {
            if (staged.length) await deleteRefsInChunks(staged);
            throw error;
        }
    }, 'createProfileWithHistory');
}

// Overwriting another profile keeps its ID and name, but replaces the entire
// timeline. Commit the differences and plan together, without a synthetic update.
export async function overwriteProfileWithHistory(uid, targetId, data, sourceId) {
    return dbCall(async () => {
        if (!sourceId || !targetId || targetId === sourceId) throw new Error('Distinct profiles required');
        const [source, original, destination] = await Promise.all([
            getDocFromServer(profileRef(uid, sourceId)),
            getDocsFromServer(profileHistoryCollection(uid, sourceId)),
            getDocsFromServer(profileHistoryCollection(uid, targetId)),
        ]);
        if (!source.exists()) throw new Error('Source profile no longer exists');

        const batch = writeBatch(db);
        const remaining = new Map(destination.docs.map(row => [row.id, row]));
        for (const row of original.docs) {
            const previous = remaining.get(row.id);
            const value = row.data();
            if (!previous || !deepEqual(previous.data(), value)) {
                batch.set(profileHistoryRef(uid, targetId, row.id), value);
            }
            remaining.delete(row.id);
        }
        for (const row of remaining.values()) batch.delete(row.ref);
        const now = Date.now();
        const patch = stripUndefinedDeep({ data, aiInsights: null, updatedAt: now, dataUpdatedAt: now });
        batch.update(profileRef(uid, targetId), patch);
        await batch.commit();
        return patch;
    }, 'overwriteProfileWithHistory');
}

export async function saveProfile(uid, profile) {
    return dbCall(async () => {
        const ref = profileRef(uid, profile.id);
        const { id: _id, ...data } = profile;
        const now = Date.now();
        await setDoc(ref, { ...data, updatedAt: now, dataUpdatedAt: now });
        return getProfile(uid, profile.id);
    }, 'saveProfile');
}

// Read the actual preceding version and commit the snapshot with the edit.
// Metadata-only writes (renames, cached insights) never create measurements.
async function commitProfileEdit(uid, id, buildPatch, limit, singleField) {
    const ref = profileRef(uid, id);
    const historyRef = profileHistoryRef(uid, id, crypto.randomUUID());
    const { profile, recorded } = await runTransaction(db, async transaction => {
        const snap = await transaction.get(ref);
        if (!snap.exists()) throw new Error('Profile changed');
        const previous = snap.data();
        const patch = stripUndefinedDeep(buildPatch(previous.data));
        const changes = diffProfileData(previous.data, patch.data);
        const now = Date.now();
        const fields = { ...patch, updatedAt: now, dataUpdatedAt: now };
        transaction.update(ref, singleField
            ? { [`data.${singleField}`]: fields.data[singleField], aiInsights: null, updatedAt: now, dataUpdatedAt: now }
            : fields);
        if (changes.length) {
            transaction.set(historyRef, stripUndefinedDeep({
                createdAt: now, data: patch.data, changes, source: 'update',
            }));
        }
        return { profile: { ...previous, ...fields, id }, recorded: changes.length > 0 };
    });
    if (recorded) await pruneHistory(uid, id, limit);
    return profile;
}

export async function savePreviewField(uid, profile, field, value, limit) {
    if (!/^[a-zA-Z]+$/.test(field) || !Number.isFinite(value)) throw new Error('Invalid field');
    return dbCall(() => commitProfileEdit(uid, profile.id, previous => {
        if (!deepEqual(previous, profile.data)) throw new Error('Profile changed');
        return { data: { ...previous, [field]: value }, aiInsights: null };
    }, limit, field), 'savePreviewField');
}

export async function updateProfile(uid, profileId, data, limit) {
    return dbCall(async () => {
        if (Object.prototype.hasOwnProperty.call(data, 'data')) {
            return commitProfileEdit(uid, profileId, () => data, limit);
        }
        const payload = { ...data, updatedAt: Date.now() };
        await updateDoc(profileRef(uid, profileId), payload);
        return getProfile(uid, profileId);
    }, 'updateProfile');
}

async function deleteRefsInChunks(refs, chunkSize = 450) {
    for (let i = 0; i < refs.length; i += chunkSize) {
        const batch = writeBatch(db);
        refs.slice(i, i + chunkSize).forEach(ref => batch.delete(ref));
        await batch.commit();
    }
}

export async function deleteProfileDoc(uid, profileId) {
    return dbCall(async () => {
        // Firestore does not cascade — remove the history subcollection before the profile doc.
        const histSnap = await getDocs(profileHistoryCollection(uid, profileId));
        if (!histSnap.empty) {
            await deleteRefsInChunks(histSnap.docs.map(d => d.ref));
        }
        await deleteDoc(profileRef(uid, profileId));
        await deleteDoc(userDoc(uid, 'profileDrafts', profileId));
    }, 'deleteProfileDoc');
}

// ─── Profile Change History (per-profile subcollection) ────────────
// Each doc is one saved version: { createdAt, data, changes, source }.
// `limit` (a positive number) caps retained versions; null/undefined = unlimited.

export async function appendProfileHistory(uid, profileId, entry, limit = null) {
    return dbCall(async () => {
        const id = entry.id || crypto.randomUUID();
        const payload = stripUndefinedDeep({
            ...entry,
            createdAt: entry.createdAt ?? Date.now(),
        });
        await setDoc(profileHistoryRef(uid, profileId, id), payload);

        await pruneHistory(uid, profileId, limit);
        return { id, ...payload };
    }, 'appendProfileHistory');
}

async function pruneHistory(uid, profileId, limit) {
    if (!Number.isInteger(limit) || limit < 1) return;
    try {
        const snap = await getDocsFromServer(profileHistoryCollection(uid, profileId));
        if (snap.size <= limit) return;
        const ordered = snap.docs.map(d => ({ ref: d.ref, createdAt: d.data().createdAt || 0 }))
            .sort((a, b) => b.createdAt - a.createdAt);
        await deleteRefsInChunks(ordered.slice(limit).map(d => d.ref));
    } catch (error) {
        // The save already committed. Retry housekeeping on the next edit.
        reportFailure('database', error);
    }
}

export async function getProfileHistory(uid, profileId) {
    return dbCall(async () => {
        const snap = await getDocsFromServer(profileHistoryCollection(uid, profileId));
        return snap.docs
            .map(d => ({ ...d.data(), id: d.id }))
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); // newest first
    }, 'getProfileHistory');
}

export async function deleteProfileHistoryEntry(uid, profileId, versionId) {
    return dbCall(() => deleteDoc(profileHistoryRef(uid, profileId, versionId)), 'deleteProfileHistoryEntry');
}

// Edit an existing version (e.g. correct its timestamp or values). `patch` is
// merged into the doc; callers pass a recomputed `changes` array when data changes.
export async function updateProfileHistoryEntry(uid, profileId, versionId, patch) {
    return dbCall(async () => {
        await updateDoc(profileHistoryRef(uid, profileId, versionId), stripUndefinedDeep(patch));
        const snap = await getDoc(profileHistoryRef(uid, profileId, versionId));
        return snap.exists() ? { id: snap.id, ...snap.data() } : null;
    }, 'updateProfileHistoryEntry');
}

export function onProfilesSnapshot(uid, callback, onError) {
    // A cache-only first snapshot can be empty even when saved profiles exist.
    // Include metadata so an identical server snapshot still unlocks startup.
    let ready = false;
    const fail = error => {
        reportFailure('database', error);
        onError?.(error);
    };
    const timeout = setTimeout(() => fail(new Error('Profile sync timed out')), 20000);
    const unsubscribe = onSnapshot(profilesCollection(uid), { includeMetadataChanges: true }, snap => {
        if (!ready && snap.metadata.fromCache) return;
        if (ready && !snap.docChanges().length) return;
        clearTimeout(timeout);
        ready = true;
        callback(snap.docs.map(d => ({ ...d.data(), id: d.id })));
    }, error => {
        clearTimeout(timeout);
        fail(error);
    });
    return () => {
        clearTimeout(timeout);
        unsubscribe();
    };
}

export function onBudgetItemsSnapshot(uid, callback) {
    return onSnapshot(budgetItemsRef(uid), (snap) => {
        invalidateCache(`budgetItems:${uid}`);
        if (!snap.exists()) {
            callback(null);
            return;
        }
        const data = snap.data();
        callback({
            items: normalizeBudgetItemsStatus(data.items),
            householdSize: data.householdSize ?? 2,
            backupSlots: Array.isArray(data.backupSlots)
                ? data.backupSlots.map(slot => ({
                    ...slot,
                    items: normalizeBudgetItemsStatus(slot?.items)
                }))
                : [],
            yearAmounts: data.yearAmounts ?? null,
            retirementModeByYear: data.retirementModeByYear ?? null,
        });
    }, error => reportFailure('database', error));
}

// ─── Budget Items ──────────────────────────────────────────────────

export async function getBudgetItems(uid) {
    return readThroughCache(`budgetItems:${uid}`, () => dbCall(async () => {
        const snap = await getDoc(budgetItemsRef(uid));
        if (!snap.exists()) return null;
        const data = snap.data();
        return {
            items: normalizeBudgetItemsStatus(data.items),
            householdSize: data.householdSize ?? 2,
            backupSlots: Array.isArray(data.backupSlots)
                ? data.backupSlots.map(slot => ({
                    ...slot,
                    items: normalizeBudgetItemsStatus(slot?.items)
                }))
                : [],
            yearAmounts: data.yearAmounts ?? null,
            retirementModeByYear: data.retirementModeByYear ?? null,
            retirementYearTotals: data.retirementYearTotals ?? null,
        };
    }, 'getBudgetItems'));
}

// Dedicated isolated document — never touched by setBudgetItems
export async function getBudgetAiInsight(uid) {
    return dbCall(async () => {
        const snap = await getDoc(budgetAiInsightRef(uid));
        if (!snap.exists()) return null;
        const d = snap.data();
        return d.insight ? { insight: d.insight } : null;
    }, 'getBudgetAiInsight');
}

export async function setBudgetAiInsight(uid, insight) {
    return dbCall(() => setDoc(budgetAiInsightRef(uid), { insight: insight ?? null, updatedAt: Date.now() }), 'setBudgetAiInsight');
}

export async function setBudgetItems(uid, items, householdSize, backupSlots, yearAmounts, retirementModeByYear, retirementYearTotals, { replaceMaps = false } = {}) {
    invalidateCache(`budgetItems:${uid}`);
    return dbCall(() => {
        const payload = {
            items: stripUndefinedDeep(normalizeBudgetItemsStatus(items)),
            updatedAt: Date.now()
        };
        if (householdSize !== undefined) payload.householdSize = householdSize;
        if (backupSlots !== undefined) {
            payload.backupSlots = stripUndefinedDeep(Array.isArray(backupSlots)
                ? backupSlots.map(slot => ({
                    ...slot,
                    items: normalizeBudgetItemsStatus(slot?.items)
                }))
                : []);
        }
        if (yearAmounts !== undefined) payload.yearAmounts = stripUndefinedDeep(yearAmounts);
        if (retirementModeByYear !== undefined) payload.retirementModeByYear = stripUndefinedDeep(retirementModeByYear);
        // Monthly budget per retirement calendar year as the budget screen computes it
        // (incl. retirement adjustments) — read by the summary and AI.
        if (retirementYearTotals !== undefined) payload.retirementYearTotals = stripUndefinedDeep(retirementYearTotals);
        return setDoc(budgetItemsRef(uid), payload, replaceMaps
            ? { mergeFields: Object.keys(payload) }
            : { merge: true });
    }, 'setBudgetItems');
}

// Dedicated isolated document for checklist overview
export async function getChecklistOverview(uid) {
    return dbCall(async () => {
        const snap = await getDoc(checklistOverviewRef(uid));
        if (!snap.exists()) return null;
        const d = snap.data();
        return d.overviewText ? { overviewText: d.overviewText } : null;
    }, 'getChecklistOverview');
}

export async function setChecklistOverview(uid, overviewText) {
    return dbCall(() => setDoc(checklistOverviewRef(uid), { overviewText: overviewText ?? null, updatedAt: Date.now() }), 'setChecklistOverview');
}

// ─── Checklist State ───────────────────────────────────────────────

export async function getChecklistState(uid) {
    return readThroughCache(`checklistState:${uid}`, () => dbCall(async () => {
        const snap = await getDoc(checklistStateRef(uid));
        return snap.exists() ? snap.data() : null;
    }, 'getChecklistState'));
}

export async function setChecklistState(uid, state) {
    invalidateCache(`checklistState:${uid}`);
    return dbCall(() => setDoc(checklistStateRef(uid), stripUndefinedDeep({ ...state, updatedAt: Date.now() }), { merge: true }), 'setChecklistState');
}

// ─── General Reminders ─────────────────────────────────────────────

export async function getGeneralReminders(uid) {
    return dbCall(async () => {
        const snap = await getDoc(generalRemindersRef(uid));
        return snap.exists() ? (snap.data().reminders || []) : [];
    }, 'getGeneralReminders');
}

export async function setGeneralReminders(uid, reminders) {
    return dbCall(() => setDoc(generalRemindersRef(uid), { reminders, updatedAt: Date.now() }), 'setGeneralReminders');
}

// ─── Dismissed Reminders ───────────────────────────────────────────

export async function getDismissedReminders(uid) {
    return dbCall(async () => {
        const snap = await getDoc(dismissedRemindersRef(uid));
        return snap.exists() ? (snap.data().ids || []) : [];
    }, 'getDismissedReminders');
}

export async function dismissReminder(uid, id) {
    return dbCall(() => setDoc(dismissedRemindersRef(uid), {
        ids: arrayUnion(String(id)),
        updatedAt: Date.now(),
    }, { merge: true }), 'dismissReminder');
}

export async function undismissReminder(uid, id) {
    return dbCall(async () => {
        const snap = await getDoc(dismissedRemindersRef(uid));
        const currentIds = snap.exists() ? (snap.data().ids || []) : [];
        const nextIds = currentIds.filter(existingId => String(existingId) !== String(id));
        if (nextIds.length !== currentIds.length) {
            await setDoc(dismissedRemindersRef(uid), {
                ids: nextIds,
                updatedAt: Date.now()
            });
        }
    }, 'undismissReminder');
}

// ─── Smart Alerts ──────────────────────────────────────────────────

function smartAlertsRef(uid) {
    return userDoc(uid, 'data', 'smartAlerts');
}

export async function getSmartAlerts(uid) {
    return dbCall(async () => {
        const snap = await getDoc(smartAlertsRef(uid));
        return snap.exists() ? (snap.data().alerts || []) : [];
    }, 'getSmartAlerts');
}

export async function setSmartAlerts(uid, alerts) {
    return dbCall(() => setDoc(smartAlertsRef(uid), { alerts, updatedAt: Date.now() }), 'setSmartAlerts');
}

// ─── Trip Plans ────────────────────────────────────────────────────

function tripPlansRef(uid) {
    return userDoc(uid, 'data', 'tripPlans');
}

export async function getTripPlans(uid) {
    return dbCall(async () => {
        const snap = await getDoc(tripPlansRef(uid));
        return snap.exists() ? (snap.data().plans || []) : [];
    }, 'getTripPlans');
}

export async function saveTripPlan(uid, plan) {
    return dbCall(() => runTransaction(db, async transaction => {
        const ref = tripPlansRef(uid);
        const snap = await transaction.get(ref);
        const plans = snap.exists() ? (snap.data().plans || []) : [];
        const idx = plans.findIndex(p => p.id === plan.id);
        const updated = idx >= 0 ? plans.map(p => p.id === plan.id ? plan : p) : [...plans, plan];
        transaction.set(ref, { plans: stripUndefinedDeep(updated), updatedAt: Date.now() });
    }), 'saveTripPlan');
}

export async function deleteTripPlan(uid, planId) {
    return dbCall(async () => {
        const snap = await getDoc(tripPlansRef(uid));
        if (!snap.exists()) return;
        const plans = (snap.data().plans || []).filter(p => p.id !== planId);
        await setDoc(tripPlansRef(uid), { plans, updatedAt: Date.now() });
    }, 'deleteTripPlan');
}

// ─── Rate Limit ────────────────────────────────────────────────────

export async function getRateLimitData(uid) {
    return dbCall(async () => {
        const snap = await getDoc(rateLimitRef(uid));
        return snap.exists() ? snap.data() : { calls: [] };
    }, 'getRateLimitData');
}

export async function setRateLimitData(uid, data) {
    return dbCall(() => setDoc(rateLimitRef(uid), data, { merge: true }), 'setRateLimitData');
}

// ─── One-Time Migration from localStorage ──────────────────────────

export async function migrateFromLocalStorage(uid) {
    // Check if already migrated
    const settings = await getUserSettings(uid);
    if (settings?.migrated) {
        return false; // Already migrated
    }

    const batch = writeBatch(db);
    let hasData = false;

    // Helper to safely parse localStorage JSON
    const getJSON = (key) => {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : null;
        } catch { return null; }
    };

    // Track only the specific keys belonging to this user or legacy guest/unscoped keys
    // so we never leak or wipe another user's localStorage data on a shared browser.
    const migratedKeys = new Set([
        'theme',
        'app_zoom_level',
        'aiProvider',
        'aiModel',
        'simulationType',
        'familyStatus',
        'apiKeyOverride_gemini',
        'apiKeyOverride_openai',
        'apiKeyOverride_anthropic',
        'fiscalParameters',
        'ai_models_override',
        `lastLoadedProfile_${uid}`,
        'lastLoadedProfile_guest',
    ]);

    const clearMigratedKeys = () => {
        migratedKeys.forEach(key => {
            try {
                localStorage.removeItem(key);
            } catch {
                // Ignore storage cleanup failures
            }
        });
    };

    // Helper: try uid-specific key first, then guest key only (never scan other users' keys)
    const getJSONWithFallback = (prefix) => {
        const uidKey = `${prefix}_${uid}`;
        const guestKey = `${prefix}_guest`;
        migratedKeys.add(uidKey);
        migratedKeys.add(guestKey);

        const uidData = getJSON(uidKey);
        if (uidData) return uidData;

        const guestData = getJSON(guestKey);
        if (guestData) return guestData;

        return null;
    };

    // Migrate settings
    const settingsData = {
        migrated: true,
        migratedAt: Date.now(),
        theme: settings?.theme ?? localStorage.getItem('theme') ?? 'dark',
        zoomLevel: settings?.zoomLevel ?? parseInt(localStorage.getItem('app_zoom_level') || '100', 10),
        aiProvider: settings?.aiProvider ?? localStorage.getItem('aiProvider') ?? 'gemini',
        aiModel: settings?.aiModel ?? localStorage.getItem('aiModel') ?? 'gemini-2.5-flash',
        simulationType: settings?.simulationType ?? localStorage.getItem('simulationType') ?? 'monteCarlo',
        familyStatus: settings?.familyStatus ?? localStorage.getItem('familyStatus') ?? 'single',
    };

    // API key overrides per provider
    const apiKeys = {};
    ['gemini', 'openai', 'anthropic'].forEach(provider => {
        const key = localStorage.getItem(`apiKeyOverride_${provider}`);
        if (key) apiKeys[provider] = key;
    });
    if (Object.keys(apiKeys).length > 0) {
        settingsData.apiKeys = apiKeys;
    }

    // Fiscal parameters
    const fiscal = settings?.fiscalParameters ? null : getJSON('fiscalParameters');
    if (fiscal) settingsData.fiscalParameters = fiscal;

    // AI models override
    const modelsOverride = settings?.aiModelsOverride ? null : getJSON('ai_models_override');
    if (modelsOverride) settingsData.aiModelsOverride = modelsOverride;

    // Last loaded profile — check uid key and guest key
    const lastProfile = localStorage.getItem(`lastLoadedProfile_${uid}`)
        || localStorage.getItem('lastLoadedProfile_guest');
    if (!settings?.lastLoadedProfileId && lastProfile) settingsData.lastLoadedProfileId = lastProfile;

    batch.set(settingsRef(uid), settingsData, { merge: true });
    hasData = true;

    // Migrate pension sources — check uid key and guest key
    const pension = getJSONWithFallback('retirementGlobal_pensionSources');
    if (pension && Array.isArray(pension)) {
        batch.set(pensionSourcesRef(uid), { sources: pension, updatedAt: Date.now() });
        hasData = true;
    }

    // Migrate rate limit data
    const rateData = getJSONWithFallback('ai_usage_data');
    if (rateData) {
        batch.set(rateLimitRef(uid), rateData);
        hasData = true;
    }

    // Migrate profiles — check uid key and guest key, scan all matching keys
    const profiles = getJSONWithFallback('retirementProfiles');
    if (Array.isArray(profiles)) {
        const existingProfiles = await getProfiles(uid);
        const existingProfileIds = new Set(existingProfiles.map(profile => profile.id));

        profiles.forEach(profile => {
            const { id, ...data } = profile;
            if (!id || existingProfileIds.has(id)) return;
            batch.set(profileRef(uid, id), data);
        });
        hasData = true;
    }

    if (hasData) {
        await dbCall(() => batch.commit(), 'migrateFromLocalStorage:commit');
        clearMigratedKeys();
        return true;
    }

    // Even if no data, mark as migrated
    await dbCall(() => setDoc(settingsRef(uid), { migrated: true, migratedAt: Date.now() }, { merge: true }), 'migrateFromLocalStorage:markMigrated');
    clearMigratedKeys();
    return true;
}
