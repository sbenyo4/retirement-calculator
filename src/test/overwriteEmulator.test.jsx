import { afterAll, it, expect, vi } from 'vitest';
import { env } from 'node:process';
import { webcrypto } from 'node:crypto';
import { cleanup, render, fireEvent, screen, waitFor } from '@testing-library/react';
import { terminate } from 'firebase/firestore';
import { db } from '../firebase';
import { useProfiles } from '../hooks/useProfiles';
import { ProfileManager } from '../components/ProfileManager';
import ProfileHistoryModal from '../components/ProfileHistoryModal';
import { saveProfile, appendProfileHistory, getProfileHistory, getProfile, getUserSettings, clearDbCache,
    createProfileWithHistory, savePreviewField, updateProfile, getProfiles, updateProfileHistoryEntry } from '../utils/db';
import { summarizePlanVsActual } from '../utils/retirementSummary';
import { exportFullAccountBackup, importFullAccountBackup } from '../utils/backupUtils';

vi.mock('../firebase', async () => {
    const { initializeApp } = await import('firebase/app');
    const { getFirestore, connectFirestoreEmulator } = await import('firebase/firestore');
    const db = getFirestore(initializeApp({ projectId: 'demo-rc-fork' }, 'history-test'));
    connectFirestoreEmulator(db, '127.0.0.1', 8189);
    return { db };
});
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ currentUser: { uid: 'test' } }) }));
vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark' }) }));

const data = { retirementStartAge: 53.7, currentSavings: 118000, monthlyContribution: 1000, annualReturnRate: 5 };
const edited = { ...data, retirementStartAge: 54.7 };
const uid = 'test';
const from = crypto.randomUUID();
const to = crypto.randomUUID();
function Workspace({ initialId, history }) {
    const p = useProfiles(initialId);
    if (!p.profilesLoaded) return null;
    const active = p.profiles.find(row => row.id === p.lastLoadedProfileId);
    return history ? <ProfileHistoryModal isOpen profileId={active.id} profileName={active.name}
        getHistory={p.getHistory} getHistoryLimit={p.getHistoryLimit} language="he" /> :
        <ProfileManager profiles={p.profiles} currentInputs={edited} lastLoadedProfileId={p.lastLoadedProfileId}
            onSaveProfile={p.saveProfile} onUpdateProfile={p.updateProfile} onProfileLoad={p.markProfileAsLoaded}
            language="he" t={k => k} />;
}

afterAll(async () => { cleanup(); await terminate(db); });

it.runIf(env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8189')('round-trips history through a backup without reverting later corrections', async () => {
    const source = crypto.randomUUID();
    const destination = crypto.randomUUID();
    vi.stubGlobal('crypto', webcrypto);
    try {
        await createProfileWithHistory(source, { id: from, name: 'Before', data }, null);
        await appendProfileHistory(source, from, { id: 'manual', createdAt: Date.UTC(2024, 1, 1), data, source: 'manual' });
        const backup = JSON.parse(JSON.stringify(await exportFullAccountBackup(source)));
        const restored = await importFullAccountBackup(destination, backup);
        expect(restored.failed).toEqual([]);
        const [profile] = await getProfiles(destination);
        const rows = await getProfileHistory(destination, profile.id);
        const original = await getProfileHistory(source, from);
        const timeline = list => list.map(({ createdAt, data, source }) => ({ createdAt, data, source }));
        expect(timeline(rows)).toEqual(timeline(original));
        await updateProfileHistoryEntry(destination, profile.id, rows[1].id, { data: edited });
        await importFullAccountBackup(destination, backup);
        expect(await getProfiles(destination)).toHaveLength(1);
        const after = await getProfileHistory(destination, profile.id);
        expect(after).toHaveLength(2);
        expect(after[1].data).toEqual(edited);
    } finally {
        vi.unstubAllGlobals();
    }
}, 20000);

it.runIf(env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8189')('tracks edits, restores and single-field saves exactly once across forks', async () => {
    const id = crypto.randomUUID();
    const copy = crypto.randomUUID();
    await createProfileWithHistory(uid, { id, data, name: id }, null);
    const baseline = await getProfileHistory(uid, id);
    expect(baseline).toHaveLength(1);
    await updateProfile(uid, id, { name: 'Renamed' });
    await updateProfile(uid, id, { aiInsights: { hash: 'test' } });
    await updateProfile(uid, id, { data }, 100);
    expect(await getProfileHistory(uid, id)).toEqual(baseline);
    await updateProfile(uid, id, { data: edited }, 100);
    const stale = await getProfile(uid, id);
    await savePreviewField(uid, stale, 'monthlyContribution', 1500, 100);
    await expect(savePreviewField(uid, stale, 'monthlyContribution', 1200, 100)).rejects.toThrow('Profile changed');
    const versions = await getProfileHistory(uid, id);
    expect(versions).toHaveLength(3);
    expect(versions[0].data).toEqual({ ...edited, monthlyContribution: 1500 });
    expect(versions[0].changes).toEqual([{ field: 'monthlyContribution', from: 1000, to: 1500 }]);
    await createProfileWithHistory(uid, { id: copy, name: copy, data }, id);
    expect(await getProfileHistory(uid, copy)).toEqual(versions);
    await updateProfile(uid, id, { data: baseline[0].data }, 2);
    const after = await getProfileHistory(uid, id);
    expect(after).toHaveLength(2);
    expect(after[0].data).toEqual(data);
    expect(await getProfileHistory(uid, copy)).toEqual(versions);
}, 20000);

// Opt in only when the isolated demo emulator is running on the test port.
it.runIf(env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8189')('reopens the overwritten timeline from local Firestore after switching profiles', async () => {
    await saveProfile(uid, { id: from, name: from, data });
    await saveProfile(uid, { id: to, name: to, data: edited });
    await appendProfileHistory(uid, from, { id: 'first', data: { ...data, currentSavings: 100000 },
        source: 'save', createdAt: Date.UTC(2025, 0, 1) });
    await appendProfileHistory(uid, from, { id: 'second', data, source: 'manual', createdAt: Date.UTC(2026, 0, 1) });
    for (const id of ['first', 'extra']) {
        await appendProfileHistory(uid, to, { id, data: { currentSavings: 1 }, source: 'manual', createdAt: Date.now() });
    }
    const original = await getProfileHistory(uid, from);
    const first = render(<Workspace initialId={from} />);
    await screen.findByTitle('שמור שינויים לפרופיל', {}, { timeout: 5000 });
    fireEvent.change(screen.getByPlaceholderText('profileName'), { target: { value: to } });
    fireEvent.click(screen.getByText('save'));
    fireEvent.click(screen.getByText('החלף נתונים והיסטוריה'));
    await waitFor(() => expect(screen.getByText('הפרופיל עודכן!')).toBeVisible(), { timeout: 5000 });
    first.unmount();
    clearDbCache();
    const settings = await getUserSettings(uid);
    expect(settings.lastLoadedProfileId).toBe(to);
    expect((await getProfile(uid, to)).data.retirementStartAge).toBe(54.7);
    expect((await getProfile(uid, from)).data.retirementStartAge).toBe(53.7);
    const copied = await getProfileHistory(uid, to);
    expect(copied).toEqual(original);
    expect(await getProfileHistory(uid, from)).toEqual(original);
    expect(summarizePlanVsActual(copied, edited)).toEqual(summarizePlanVsActual(original, edited));
    render(<Workspace initialId={settings.lastLoadedProfileId} history />);
    expect(await screen.findByText('ידני')).toBeVisible();
    expect(await screen.findByText('נוצר')).toBeVisible();
}, 20000);
