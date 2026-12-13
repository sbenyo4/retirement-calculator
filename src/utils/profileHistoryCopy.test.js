import { beforeEach, expect, it, vi } from 'vitest';
import { getDocFromServer, getDocsFromServer, writeBatch } from 'firebase/firestore';
import { createProfileWithHistory, overwriteProfileWithHistory } from './db';
import { summarizePlanVsActual } from './retirementSummary';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('./logger', () => ({ reportFailure: vi.fn() }));
vi.mock('firebase/firestore', () => ({
    doc: (_, ...path) => path.join('/'), collection: (_, ...path) => path.join('/'),
    getDocFromServer: vi.fn(), getDocsFromServer: vi.fn(), writeBatch: vi.fn(),
}));

const entries = new Map();
const profile = { id: 'copy', name: 'New plan', data: { currentSavings: 3000 } };
const root = 'users/u/profiles/copy';
const history = root + '/history/';
const point = (i, value) => ({ id: String(i), data: () => value });
beforeEach(() => {
    entries.clear();
    vi.resetAllMocks();
    writeBatch.mockImplementation(() => {
        const ops = [];
        return {
            set: (ref, value) => ops.push(() => entries.set(ref, structuredClone(value))),
            update: (ref, patch) => ops.push(() => entries.set(ref, { ...entries.get(ref), ...patch })),
            delete: ref => ops.push(() => entries.delete(ref)),
            commit: async () => ops.forEach(op => op()),
        };
    });
});

it('replaces target history in one commit, including conflicting and obsolete records', async () => {
    entries.set(root, { name: 'Existing', aiInsights: 'old' });
    entries.set(history + '2', { createdAt: 1 });
    entries.set(history + 'extra', {});
    const manual = { createdAt: 100, source: 'manual', data: { currentSavings: 1000 } };
    const saved = { createdAt: 200, source: 'save', data: { currentSavings: 2000 } };
    getDocFromServer.mockResolvedValue({ exists: () => true });
    getDocsFromServer.mockResolvedValueOnce({ docs: [point(1, manual), point(2, saved)] })
        .mockResolvedValueOnce({ docs: [point(2, entries.get(history + '2')), { id: 'extra', ref: history + 'extra' }] });
    await overwriteProfileWithHistory('u', 'copy', profile.data, 'base');
    expect(getDocsFromServer.mock.calls).toEqual([['users/u/profiles/base/history'], [root + '/history']]);
    expect(writeBatch).toHaveBeenCalledOnce();
    expect(entries.get(root)).toMatchObject({ name: 'Existing', data: profile.data, aiInsights: null });
    expect(entries.get(history + '1')).toEqual(manual);
    expect(entries.get(history + '2')).toEqual(saved);
    expect(entries.size).toBe(3);
});

it('preserves the destination when the source disappeared or a read fails', async () => {
    getDocFromServer.mockResolvedValue({ exists: () => false });
    getDocsFromServer.mockResolvedValue({ docs: [] });
    await expect(overwriteProfileWithHistory('u', 'copy', profile.data, 'base')).rejects.toThrow('Source');
    getDocsFromServer.mockRejectedValueOnce(new Error('offline'));
    await expect(overwriteProfileWithHistory('u', 'copy', profile.data, 'base')).rejects.toThrow('offline');
    expect(writeBatch).not.toHaveBeenCalled();
});

it('keeps a positive actual trend unchanged when only the retirement year changes', async () => {
    const now = Date.UTC(2026, 11, 1);
    const data = { currentSavings: 100000, monthlyContribution: 1000, annualReturnRate: 5, retirementStartAge: 53.7 };
    const original = [
        { createdAt: Date.UTC(2025, 0, 1), data, source: 'save' },
        { createdAt: Date.UTC(2026, 0, 1), data: { ...data, currentSavings: 118000 }, source: 'manual' },
    ];
    const edited = { ...original[1].data, retirementStartAge: 54.7 };
    const before = summarizePlanVsActual(original, edited, now);
    expect(before.annualizedActualPct).toBeGreaterThan(0);
    getDocsFromServer.mockResolvedValue({ docs: original.map((entry, i) => point(i, entry)) });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
        await createProfileWithHistory('u', { ...profile, data: edited }, 'base');
    } finally {
        clock.mockRestore();
    }
    const copied = [...entries].filter(([path]) => path.startsWith(history)).map(([, entry]) => entry);
    expect(entries.get(root).data).toEqual(edited);
    expect(summarizePlanVsActual(copied, entries.get(root).data, now)).toEqual(before);
    expect(copied).toEqual(original);
});

it('copies manual and saved points exactly while storing edits in the new profile', async () => {
    const manual = { createdAt: 100, data: { currentSavings: 1000 }, source: 'manual', changes: [] };
    const saved = { createdAt: 200, data: { currentSavings: 2000 }, source: 'save' };
    getDocsFromServer.mockResolvedValue({ docs: [point(2, saved), point(1, manual)] });
    await createProfileWithHistory('u', profile, 'base');
    expect(getDocsFromServer).toHaveBeenCalledWith('users/u/profiles/base/history');
    expect(entries.get(history + '1')).toEqual(manual);
    expect(entries.get(history + '2')).toEqual(saved);
    expect(entries.get(root).data).toEqual(profile.data);
    expect(entries.size).toBe(3);
});

it('keeps all versions across multiple batches without duplicating an identical last point', async () => {
    getDocsFromServer.mockResolvedValue({ docs: Array.from({ length: 405 }, (_, i) =>
        point(i, { createdAt: i, data: profile.data })) });
    await createProfileWithHistory('u', profile, 'base');
    expect(entries.size).toBe(406);
    expect([...entries.keys()].at(-1)).toBe(root);
    expect(entries.has(history + '0')).toBe(true);
    expect(entries.has(history + '404')).toBe(true);
});

it('keeps an empty source timeline empty', async () => {
    getDocsFromServer.mockResolvedValue({ docs: [] });
    await createProfileWithHistory('u', profile, 'base');
    expect([...entries.keys()]).toEqual([root]);
});

it('creates the initial snapshot when there is no original profile', async () => {
    await createProfileWithHistory('u', profile, null);
    expect(getDocsFromServer).not.toHaveBeenCalled();
    expect(entries.size).toBe(2);
    expect([...entries.values()][0]).toMatchObject({ source: 'save', data: profile.data });
});

it('does not create a profile on a history read failure', async () => {
    getDocsFromServer.mockRejectedValue(new Error('offline'));
    await expect(createProfileWithHistory('u', profile, 'base')).rejects.toThrow('offline');
    expect(writeBatch).not.toHaveBeenCalled();
});

it('cleans up earlier batches if the final write fails', async () => {
    getDocsFromServer.mockResolvedValue({ docs: Array.from({ length: 405 }, (_, i) =>
        point(i, { createdAt: i, data: profile.data })) });
    writeBatch.mockImplementationOnce(writeBatch.getMockImplementation()).mockReturnValueOnce({
        set: vi.fn(), commit: vi.fn().mockRejectedValue(new Error('failed')),
    });
    await expect(createProfileWithHistory('u', profile, 'base')).rejects.toThrow('failed');
    expect(entries.size).toBe(0);
});
