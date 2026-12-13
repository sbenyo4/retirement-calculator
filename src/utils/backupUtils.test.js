// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { exportFullAccountBackup, importFullAccountBackup } from './backupUtils';
import { appendProfileHistory, getBudgetItems, getProfile, getProfileHistory, getProfiles, saveProfile, setBudgetItems } from './db';

vi.mock('./db', () => Object.fromEntries([
    'getUserSettings', 'setUserSettings', 'getPensionSources', 'setPensionSources', 'getProfiles',
    'getProfile', 'saveProfile', 'getProfileHistory', 'appendProfileHistory', 'getBudgetItems',
    'setBudgetItems', 'getBudgetAiInsight', 'setBudgetAiInsight', 'getChecklistState',
    'setChecklistState', 'getChecklistOverview', 'setChecklistOverview', 'getGeneralReminders',
    'setGeneralReminders', 'getDismissedReminders', 'dismissReminder', 'getSmartAlerts',
    'setSmartAlerts', 'getTripPlans', 'saveTripPlan',
].map(name => [name, vi.fn()])));

describe('full account backup', () => {
    it('restores annual retirement budget totals exported by the app', async () => {
        const retirementYearTotals = { 2034: 13000, 2035: 14500 };
        getProfiles.mockResolvedValue([]);
        getBudgetItems.mockResolvedValue({ items: [], retirementYearTotals });
        const exported = await exportFullAccountBackup('source');

        const restored = await importFullAccountBackup('target', JSON.parse(JSON.stringify(exported)));
        expect(restored).toEqual({ profiles: 0, sections: ['budget'], failed: [] });
        expect(setBudgetItems).toHaveBeenCalledWith(
            'target', [], undefined, undefined, undefined, undefined, retirementYearTotals, { replaceMaps: true },
        );
    });

    it('reports history failures and retries the same profile and history identifiers', async () => {
        const data = { currentAge: 50, retirementStartAge: 65 };
        const backup = { profiles: [{ id: 'old', name: 'Saved plan', data, history: [{ id: 'version', data }] }] };
        getProfile.mockResolvedValueOnce(null).mockResolvedValueOnce({ data });
        getProfileHistory.mockResolvedValueOnce([]);
        appendProfileHistory.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(undefined);

        const first = await importFullAccountBackup('target', backup);
        expect(first).toMatchObject({ profiles: 1, failed: ['history'] });
        const second = await importFullAccountBackup('target', JSON.parse(JSON.stringify(backup)));
        expect(second).toMatchObject({ profiles: 1, failed: [] });
        expect(saveProfile).toHaveBeenCalledTimes(1);
        expect(appendProfileHistory.mock.calls[0]).toEqual(appendProfileHistory.mock.calls[1]);
    });

    it('fills missing rows on retry without overwriting a corrected history point', async () => {
        const data = { currentSavings: 1000 };
        const backup = { profiles: [{ id: 'old', name: 'Plan', data, history: [{ data }, { data }] }] };
        getProfile.mockResolvedValueOnce({ data });
        getProfileHistory.mockResolvedValueOnce([{ id: 'backup-0', data: { currentSavings: 1200 } }]);
        appendProfileHistory.mockClear();
        await importFullAccountBackup('target', backup);
        expect(appendProfileHistory).toHaveBeenCalledOnce();
        expect(appendProfileHistory.mock.calls[0][2].id).toBe('backup-1');
    });
});
