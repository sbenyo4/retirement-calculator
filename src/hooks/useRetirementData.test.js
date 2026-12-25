import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useRetirementData } from './useRetirementData';

vi.mock('../contexts/AuthContext', () => ({
    useAuth: () => ({ currentUser: { uid: 'uid-test' } }),
}));

vi.mock('../utils/db', () => ({
    getCurrentSessionData: vi.fn(),
    getProfileDraft: vi.fn(),
    setCurrentSession: vi.fn(),
    updateProfile: vi.fn(),
    saveProfile: vi.fn(),
    getPensionSources: vi.fn(),
    setPensionSources: vi.fn(),
}));

import {
    getCurrentSessionData,
    getProfileDraft,
    getPensionSources,
    setCurrentSession,
    updateProfile,
    saveProfile,
    setPensionSources,
} from '../utils/db';

describe('useRetirementData', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        getPensionSources.mockResolvedValue(null);
    });

    afterEach(() => vi.useRealTimers());

    it.each([
        ['saved profile', 'p1', 20000],
        ['no selection', null, 4000],
        ['deleted profile', 'missing', 4000],
    ])('ignores old drafts and discards unsaved edits on reopen with %s', async (_, id, expected) => {
        const profile = id === 'p1' ? { id, data: { monthlyNetIncomeDesired: 20000 } } : null;
        const inputs = { monthlyNetIncomeDesired: 24000 };
        getCurrentSessionData.mockResolvedValue({ inputs });
        getProfileDraft.mockResolvedValue({ profileId: id, inputs, updatedAt: Date.now() });

        const first = renderHook(() => useRetirementData(profile));
        await waitFor(() => expect(first.result.current.inputsLoaded).toBe(true));
        expect(first.result.current.inputs.monthlyNetIncomeDesired).toBe(expected);
        vi.useFakeTimers();
        act(() => first.result.current.setInputs(prev => ({ ...prev, monthlyNetIncomeDesired: 30000 })));
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
        expect(first.result.current.inputs.monthlyNetIncomeDesired).toBe(30000);
        first.unmount();
        vi.useRealTimers();

        const reopened = renderHook(() => useRetirementData(profile));
        await waitFor(() => expect(reopened.result.current.inputsLoaded).toBe(true));
        expect(reopened.result.current.inputs.monthlyNetIncomeDesired).toBe(expected);
        expect(getCurrentSessionData).not.toHaveBeenCalled();
        expect(getProfileDraft).not.toHaveBeenCalled();
        expect(setCurrentSession).not.toHaveBeenCalled();
        expect(saveProfile).not.toHaveBeenCalled();
        expect(updateProfile).not.toHaveBeenCalled();
        expect(setPensionSources).not.toHaveBeenCalled();
    });

    it('propagates a failed pension write and allows a manual retry', async () => {
        const profile = null;
        const { result } = renderHook(() => useRetirementData(profile));
        await waitFor(() => expect(result.current.inputsLoaded).toBe(true));
        setPensionSources.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
        const save = () => result.current.saveGlobalPension([], 4, null, null, { officialRetirementAge: 67, rateStartAge: 70 });
        await expect(save()).rejects.toThrow('offline');
        await save();
        expect(setPensionSources).toHaveBeenCalledTimes(2);
        expect(setPensionSources).toHaveBeenLastCalledWith('uid-test', {
            interestRate: 4, maslekaSummary: null, officialRetirementAge: 67, rateStartAge: 70,
        });
    });

    it('keeps per-profile pensionIncomeSources while loading global Masleka summary', async () => {
        const maslekaSummary = { total: { currentBalance: 500000 } };
        const profileSources = [{ id: 'custom-p1', type: 'pension', amount: 12000, startAge: 60 }];
        const profile = {
            id: 'p1',
            data: { currentAge: 50, retirementStartAge: 60, monthlyNetIncomeDesired: 15000, pensionIncomeSources: profileSources },
        };
        getPensionSources.mockResolvedValue({
            sources: [{ id: 'legacy-global', type: 'pension', amount: 8000, startAge: 67 }],
            maslekaSummary,
        });

        const { result } = renderHook(() => useRetirementData(profile));
        await waitFor(() => expect(result.current.inputsLoaded).toBe(true));

        expect(result.current.inputs.pensionIncomeSources).toEqual(profileSources);
        expect(result.current.inputs.pensionMaslekaSummary).toEqual(maslekaSummary);
        expect(result.current.defaultPensionSources?.[0]).toEqual({ id: 'legacy-global', type: 'pension', amount: 8000, startAge: 67 });
    });

    it('preserves pensionForm161d on profile load and across partial setInputs updates', async () => {
        const form161d = { pastExemptSeverance: 100000, commutationAmount: 200000, commutationSource: 'pension' };
        const maslekaSummary = { total: { currentBalance: 500000 } };

        const profile = { id: 'p1', data: { currentAge: 50, retirementStartAge: 65, monthlyNetIncomeDesired: 20000 } };
        getPensionSources.mockResolvedValue({
            sources: [{ id: 's1', type: 'pension', amount: 8000 }],
            interestRate: 4.5,
            rateStartAge: 70,
            officialRetirementAge: 67,
            managerInsuranceAge: 60,
            form161d,
            maslekaSummary,
        });

        const { result } = renderHook(() => useRetirementData(profile));

        await waitFor(() => {
            expect(result.current.inputsLoaded).toBe(true);
        });

        expect(result.current.inputs.pensionForm161d).toEqual(form161d);
        expect(result.current.inputs.pensionMaslekaSummary).toEqual(maslekaSummary);
        expect(result.current.inputs.pensionOfficialRetirementAge).toBe(67);
        expect(result.current.inputs.pensionRateStartAge).toBe(70);

        // Partial replacement omitting global pension fields must preserve them
        act(() => {
            result.current.setInputs({ currentAge: 51, retirementStartAge: 65, monthlyNetIncomeDesired: 21000 });
        });

        expect(result.current.inputs.pensionForm161d).toEqual(form161d);
        expect(result.current.inputs.pensionMaslekaSummary).toEqual(maslekaSummary);
        expect(result.current.inputs.pensionIncomeSources[0]).toEqual({ id: 's1', type: 'pension', amount: 8000 });
    });
});
