import {
    getUserSettings,
    setUserSettings,
    getPensionSources,
    setPensionSources,
    getProfiles,
    getProfile,
    saveProfile as dbSaveProfile,
    getProfileHistory,
    appendProfileHistory,
    getBudgetItems,
    setBudgetItems,
    getBudgetAiInsight,
    setBudgetAiInsight,
    getChecklistState,
    setChecklistState,
    getChecklistOverview,
    setChecklistOverview,
    getGeneralReminders,
    setGeneralReminders,
    getDismissedReminders,
    dismissReminder,
    getSmartAlerts,
    setSmartAlerts,
    getTripPlans,
    saveTripPlan,
} from './db';
import { extractGlobalPensionFromDoc } from './pensionFields';
import { normalizeInputs } from './profileUtils';

/**
 * Exports a complete, self-contained JSON backup (v2) of the entire user account:
 * - All profiles (including variable rates, safe/surplus bucket rates/amounts/modes/refill,
 *   life events, additional yearly income, yearly income overrides, crash scenarios, AI insights)
 *   plus each profile's change history
 * - Current active inputs on screen
 * - App settings (fiscal parameters, family status, 4% mode, timeouts, alerts, AI model prefs;
 *   secret API keys are intentionally stripped for safety)
 * - Global pension sources, National Insurance, Masleka summary, pension rates & pension AI insight
 * - Budget items (including backup slots, yearly amounts, retirement modes) & budget AI insight
 * - Retirement checklist state & overview
 * - Reminders, dismissed reminders, smart alerts & trip plans
 */
export async function exportFullAccountBackup(uid, currentInputs = null) {
    if (!uid) throw new Error('User not signed in');

    const [
        profiles,
        rawSettings,
        pensionSources,
        budgetItems,
        budgetAiInsight,
        checklistState,
        checklistOverview,
        generalReminders,
        dismissedReminders,
        smartAlerts,
        tripPlans,
    ] = await Promise.all([
        getProfiles(uid),
        getUserSettings(uid),
        getPensionSources(uid),
        getBudgetItems(uid),
        getBudgetAiInsight(uid),
        getChecklistState(uid),
        getChecklistOverview(uid),
        getGeneralReminders(uid),
        getDismissedReminders(uid),
        getSmartAlerts(uid),
        getTripPlans(uid),
    ]);

    // Fetch each profile's change history in parallel
    const profilesWithHistory = await Promise.all(
        (profiles || []).map(async (p) => {
            const history = await getProfileHistory(uid, p.id);
            return {
                id: p.id,
                name: p.name,
                data: p.data,
                aiInsights: p.aiInsights ?? null,
                history: Array.isArray(history) ? history : [],
            };
        })
    );

    // Strip secret API keys from exported settings so backup files are safe to store/share
    let sanitizedSettings = null;
    if (rawSettings && typeof rawSettings === 'object') {
        const { apiKeys: _k, apiKeyOverride: _ko, ...rest } = rawSettings;
        sanitizedSettings = rest;
    }

    return {
        version: 2,
        exportedAt: new Date().toISOString(),
        profiles: profilesWithHistory,
        activeInputs: currentInputs || null,
        settings: sanitizedSettings,
        pensionSources: pensionSources || null,
        budgetItems: budgetItems || null,
        budgetAiInsight: budgetAiInsight || null,
        checklistState: checklistState || null,
        checklistOverview: checklistOverview || null,
        generalReminders: generalReminders || null,
        dismissedReminders: Array.isArray(dismissedReminders) ? dismissedReminders : [],
        smartAlerts: smartAlerts || null,
        tripPlans: Array.isArray(tripPlans) ? tripPlans : [],
    };
}

/**
 * Restores a full account backup (supports both v1 and v2 backup files).
 * Existing profiles are preserved (imported profiles are added alongside them).
 */
export async function importFullAccountBackup(uid, backup, {
    setInputs,
    onSettingsRestored,
} = {}) {
    if (!uid) throw new Error('User not signed in');
    if (!backup || typeof backup !== 'object') throw new Error('Invalid backup data');

    const summary = { profiles: 0, sections: [], failed: [] };
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(backup)));
    const importId = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    const runSection = async (name, restore) => {
        try {
            await restore();
            summary.sections.push(name);
        } catch {
            summary.failed.push(name);
        }
    };

    const profileIdMap = new Map();
    let profileFailed = false;
    let historyFailed = false;
    const profiles = Array.isArray(backup.profiles) ? backup.profiles : [];
    for (const [index, profile] of profiles.entries()) {
        if (!profile?.name || !profile.data) {
            profileFailed = true;
            continue;
        }
        // Reuse the same identifiers if any write has to be retried.
        const newId = 'backup-' + importId + '-' + index;
        let existing;
        try {
            existing = await getProfile(uid, newId);
            if (!existing) {
                await dbSaveProfile(uid, {
                    id: newId,
                    name: profile.name,
                    data: normalizeInputs(profile.data),
                    aiInsights: profile.aiInsights ?? null,
                });
            }
            if (profile.id) profileIdMap.set(profile.id, newId);
            summary.profiles++;
        } catch {
            profileFailed = true;
            continue;
        }
        const history = Array.isArray(profile.history) ? profile.history : [];
        const restored = new Set();
        if (existing && history.length) {
            try {
                const rows = await getProfileHistory(uid, newId);
                for (const row of rows) restored.add(row.id);
            } catch {
                historyFailed = true;
                continue;
            }
        }
        for (const [historyIndex, entry] of history.entries()) {
            const id = 'backup-' + historyIndex;
            if (restored.has(id)) continue;
            if (!entry?.data) {
                historyFailed = true;
                continue;
            }
            try {
                await appendProfileHistory(uid, newId, { ...entry, id }, null);
            } catch {
                historyFailed = true;
            }
        }
    }
    if (profileFailed) summary.failed.push('profiles');
    if (historyFailed) summary.failed.push('history');

    if (backup.settings && typeof backup.settings === 'object') {
        await runSection('settings', async () => {
            const existing = await getUserSettings(uid);
            const { apiKeys: _k, apiKeyOverride: _ko, ...safeImported } = backup.settings;
            if (safeImported.lastLoadedProfileId) {
                const remapped = profileIdMap.get(safeImported.lastLoadedProfileId);
                if (remapped) safeImported.lastLoadedProfileId = remapped;
                else delete safeImported.lastLoadedProfileId;
            }
            await setUserSettings(uid, safeImported);
            onSettingsRestored?.({ ...existing, ...safeImported });
        });
    }

    let pensionPatch = null;
    if (backup.pensionSources && typeof backup.pensionSources === 'object') {
        await runSection('pensionSources', async () => {
            await setPensionSources(uid, backup.pensionSources);
            pensionPatch = extractGlobalPensionFromDoc(backup.pensionSources);
        });
    }

    if (backup.budgetItems && typeof backup.budgetItems === 'object') {
        const budget = backup.budgetItems;
        await runSection('budget', () => setBudgetItems(
            uid,
            Array.isArray(budget.items) ? budget.items : [],
            budget.householdSize,
            budget.backupSlots,
            budget.yearAmounts,
            budget.retirementModeByYear,
            budget.retirementYearTotals,
            { replaceMaps: true },
        ));
    }
    if (backup.budgetAiInsight) {
        const insight = typeof backup.budgetAiInsight === 'object' && 'insight' in backup.budgetAiInsight
            ? backup.budgetAiInsight.insight : backup.budgetAiInsight;
        await runSection('budgetAiInsight', () => setBudgetAiInsight(uid, insight));
    }

    if (backup.checklistState && typeof backup.checklistState === 'object') {
        await runSection('checklist', () => setChecklistState(uid, backup.checklistState));
    }
    if (backup.checklistOverview) {
        const overview = typeof backup.checklistOverview === 'object' && 'overviewText' in backup.checklistOverview
            ? backup.checklistOverview.overviewText : backup.checklistOverview;
        await runSection('checklistOverview', () => setChecklistOverview(uid, overview));
    }

    if (Array.isArray(backup.generalReminders)) {
        await runSection('reminders', () => setGeneralReminders(uid, backup.generalReminders));
    }
    if (Array.isArray(backup.dismissedReminders) && backup.dismissedReminders.length) {
        await runSection('dismissedReminders', async () => {
            for (const id of backup.dismissedReminders) {
                if (id != null) await dismissReminder(uid, id);
            }
        });
    }
    if (Array.isArray(backup.smartAlerts)) {
        await runSection('smartAlerts', () => setSmartAlerts(uid, backup.smartAlerts));
    }
    if (Array.isArray(backup.tripPlans) && backup.tripPlans.length) {
        await runSection('tripPlans', async () => {
            for (const [index, plan] of backup.tripPlans.entries()) {
                if (!plan || typeof plan !== 'object') throw new Error('Invalid trip plan');
                await saveTripPlan(uid, { ...plan, id: plan.id || 'backup-' + importId + '-' + index });
            }
        });
    }

    if (setInputs && (backup.activeInputs || pensionPatch)) {
        const restoredInputs = backup.activeInputs && typeof backup.activeInputs === 'object'
            ? normalizeInputs(backup.activeInputs) : {};
        setInputs(prev => ({ ...prev, ...restoredInputs, ...(pensionPatch || {}) }));
    }

    return summary;
}
