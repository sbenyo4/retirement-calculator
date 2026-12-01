import {
    getUserSettings,
    setUserSettings,
    getPensionSources,
    setPensionSources,
    getProfiles,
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
        getProfiles(uid).catch(() => []),
        getUserSettings(uid).catch(() => null),
        getPensionSources(uid).catch(() => null),
        getBudgetItems(uid).catch(() => null),
        getBudgetAiInsight(uid).catch(() => null),
        getChecklistState(uid).catch(() => null),
        getChecklistOverview(uid).catch(() => null),
        getGeneralReminders(uid).catch(() => null),
        getDismissedReminders(uid).catch(() => []),
        getSmartAlerts(uid).catch(() => null),
        getTripPlans(uid).catch(() => []),
    ]);

    // Fetch each profile's change history in parallel
    const profilesWithHistory = await Promise.all(
        (profiles || []).map(async (p) => {
            const history = await getProfileHistory(uid, p.id).catch(() => []);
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

    const summary = { profiles: 0, sections: [] };

    // 1. Profiles (+ their saved AI insights & change history)
    // Writing directly to Firestore triggers the real-time onProfilesSnapshot listener
    // and avoids creating duplicate baseline history entries.
    const profileIdMap = new Map();
    if (Array.isArray(backup.profiles)) {
        for (const p of backup.profiles) {
            if (!p?.name || !p?.data) continue;
            const newId = crypto.randomUUID();
            if (p.id) profileIdMap.set(p.id, newId);
            const normalizedData = normalizeInputs(p.data);
            await dbSaveProfile(uid, {
                id: newId,
                name: p.name,
                data: normalizedData,
                aiInsights: p.aiInsights ?? null,
            });
            summary.profiles++;
            if (Array.isArray(p.history) && p.history.length > 0) {
                for (const h of p.history) {
                    if (h && typeof h === 'object' && h.data) {
                        const { id: _oldId, ...entryRest } = h;
                        await appendProfileHistory(uid, newId, entryRest, null).catch(() => {});
                    }
                }
            }
        }
    }

    // 2. Settings (merge without overwriting existing secret API keys; remap lastLoadedProfileId)
    if (backup.settings && typeof backup.settings === 'object') {
        const existing = await getUserSettings(uid).catch(() => ({}));
        const { apiKeys: _k, apiKeyOverride: _ko, ...safeImported } = backup.settings;
        if (safeImported.lastLoadedProfileId) {
            if (profileIdMap.has(safeImported.lastLoadedProfileId)) {
                safeImported.lastLoadedProfileId = profileIdMap.get(safeImported.lastLoadedProfileId);
            } else {
                delete safeImported.lastLoadedProfileId;
            }
        }
        const merged = { ...(existing || {}), ...safeImported };
        await setUserSettings(uid, merged);
        onSettingsRestored?.(merged);
        summary.sections.push('settings');
    }

    // 3. Pension sources, National Insurance, Masleka & pension AI insight
    let pensionPatch = null;
    if (backup.pensionSources && typeof backup.pensionSources === 'object') {
        await setPensionSources(uid, backup.pensionSources);
        summary.sections.push('pensionSources');
        pensionPatch = {};
        if (Array.isArray(backup.pensionSources.sources)) {
            pensionPatch.pensionIncomeSources = backup.pensionSources.sources;
        }
        if (backup.pensionSources.interestRate !== undefined) {
            pensionPatch.pensionInterestRate = backup.pensionSources.interestRate;
        }
        if (backup.pensionSources.officialRetirementAge !== undefined) {
            pensionPatch.pensionOfficialRetirementAge = backup.pensionSources.officialRetirementAge;
        }
        if (backup.pensionSources.managerInsuranceAge !== undefined) {
            pensionPatch.pensionManagerInsuranceAge = backup.pensionSources.managerInsuranceAge;
        }
        if (backup.pensionSources.aiInsight != null) {
            pensionPatch.pensionAIInsight = backup.pensionSources.aiInsight;
        }
        if (backup.pensionSources.maslekaSummary != null) {
            pensionPatch.pensionMaslekaSummary = backup.pensionSources.maslekaSummary;
        }
    }

    // 4. Budget items (6 positional args in db.js) & budget AI insight
    if (backup.budgetItems && typeof backup.budgetItems === 'object') {
        const b = backup.budgetItems;
        await setBudgetItems(
            uid,
            Array.isArray(b.items) ? b.items : [],
            b.householdSize,
            b.backupSlots,
            b.yearAmounts,
            b.retirementModeByYear
        );
        summary.sections.push('budget');
    }
    if (backup.budgetAiInsight) {
        const rawInsight = typeof backup.budgetAiInsight === 'object' && 'insight' in backup.budgetAiInsight
            ? backup.budgetAiInsight.insight
            : backup.budgetAiInsight;
        await setBudgetAiInsight(uid, rawInsight);
    }

    // 5. Checklist state & overview
    if (backup.checklistState && typeof backup.checklistState === 'object') {
        await setChecklistState(uid, backup.checklistState);
        summary.sections.push('checklist');
    }
    if (backup.checklistOverview) {
        const rawOverview = typeof backup.checklistOverview === 'object' && 'overviewText' in backup.checklistOverview
            ? backup.checklistOverview.overviewText
            : backup.checklistOverview;
        await setChecklistOverview(uid, rawOverview);
    }

    // 6. Reminders, dismissed reminders, smart alerts & trip plans
    if (Array.isArray(backup.generalReminders)) {
        await setGeneralReminders(uid, backup.generalReminders);
        summary.sections.push('reminders');
    }
    if (Array.isArray(backup.dismissedReminders)) {
        for (const id of backup.dismissedReminders) {
            if (id != null) await dismissReminder(uid, id).catch(() => {});
        }
    }
    if (Array.isArray(backup.smartAlerts)) {
        await setSmartAlerts(uid, backup.smartAlerts);
        if (backup.smartAlerts.length > 0) summary.sections.push('smartAlerts');
    }
    if (Array.isArray(backup.tripPlans)) {
        for (const tp of backup.tripPlans) {
            if (tp && typeof tp === 'object') {
                await saveTripPlan(uid, tp).catch(() => {});
            }
        }
        if (backup.tripPlans.length > 0) summary.sections.push('tripPlans');
    }

    // 7. Active inputs on screen (+ restored pension fields)
    if (setInputs && (backup.activeInputs || pensionPatch)) {
        setInputs(prev => ({
            ...prev,
            ...(backup.activeInputs && typeof backup.activeInputs === 'object' ? normalizeInputs(backup.activeInputs) : {}),
            ...(pensionPatch || {}),
        }));
    }

    return summary;
}
