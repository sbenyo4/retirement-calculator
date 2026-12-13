import { it, expect, vi } from 'vitest';
import { runTransaction } from 'firebase/firestore';
import { savePreviewField } from './db';
vi.mock('../firebase', () => ({ db: {} }));
vi.mock('../utils/logger', () => ({ reportFailure: vi.fn() }));
vi.mock('firebase/firestore', () => ({ doc: () => 'ref', runTransaction: vi.fn() }));

it('writes one field only and rejects a concurrent edit or deletion', async () => {
    const profile = { id: 'p', data: { monthlyContribution: 400, currentSavings: 650000 } };
    let data = structuredClone(profile.data);
    const update = vi.fn();
    const set = vi.fn();
    runTransaction.mockImplementation((_, fn) => fn({ update, set, get: async () => ({
        exists: () => !!data, data: () => ({ data }),
    }) }));
    const save = () => savePreviewField('uid', profile, 'monthlyContribution', 450);
    await save();
    expect(update).toHaveBeenCalledWith('ref', { 'data.monthlyContribution': 450, aiInsights: null,
        updatedAt: expect.any(Number), dataUpdatedAt: expect.any(Number) });
    data.currentSavings++;
    await expect(save()).rejects.toThrow('Profile changed');
    data = null;
    await expect(save()).rejects.toThrow('Profile changed');
    expect(update).toHaveBeenCalledOnce();
    expect(set).toHaveBeenCalledOnce();
    expect(set).toHaveBeenCalledWith('ref', expect.objectContaining({
        data: { monthlyContribution: 450, currentSavings: 650000 },
        changes: [{ field: 'monthlyContribution', from: 400, to: 450 }],
    }));
});
