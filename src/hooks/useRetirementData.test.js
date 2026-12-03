import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { selectLastProfileInputData, useRetirementData } from './useRetirementData';

vi.mock('../contexts/AuthContext', () => ({
    useAuth: () => ({ currentUser: { uid: 'uid-test' } }),
}));

vi.mock('../utils/db', () => ({
    getProfiles: vi.fn(),
    getCurrentSessionData: vi.fn(),
    setCurrentSession: vi.fn(),
    getPensionSources: vi.fn(),
    setPensionSources: vi.fn(),
    getUserSettings: vi.fn(),
}));

import {
    getProfiles,
    getCurrentSessionData,
    getPensionSources,
    getUserSettings,
} from '../utils/db';

describe('selectLastProfileInputData', () => {
    it('prefers legacy profile data so startup opens cleanly without unsaved changes', () => {
        const profileData = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: {}
        };
        const sessionInputs = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: { 2030: 26000 }
        };

        const selected = selectLastProfileInputData(
            {
                id: 'profile-1',
                data: profileData,
                updatedAt: 2000
            },
            {
                profileId: 'profile-1',
                inputs: sessionInputs,
                updatedAt: 1000
            }
        );

        expect(selected).toBe(profileData);
    });

    it('uses dataUpdatedAt when available so newer profile data can win', () => {
        const profileData = {
            monthlyNetIncomeDesired: 22000,
            yearlyIncomeOverrides: { 2031: 28000 }
        };
        const sessionInputs = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: { 2030: 26000 }
        };

        const selected = selectLastProfileInputData(
            {
                id: 'profile-1',
                data: profileData,
                updatedAt: 3000,
                dataUpdatedAt: 2500
            },
            {
                profileId: 'profile-1',
                inputs: sessionInputs,
                updatedAt: 2000
            }
        );

        expect(selected).toBe(profileData);
    });

    it('does not let a newer matching session override the startup profile', () => {
        const profileData = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: {}
        };
        const sessionInputs = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: { 2030: 26000 }
        };

        const selected = selectLastProfileInputData(
            {
                id: 'profile-1',
                data: profileData,
                updatedAt: 4000,
                dataUpdatedAt: 1000
            },
            {
                profileId: 'profile-1',
                inputs: sessionInputs,
                updatedAt: 3000
            }
        );

        expect(selected).toBe(profileData);
    });

    it('does not let an unscoped draft session override the startup profile', () => {
        const profileData = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: {}
        };
        const sessionInputs = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: { 2030: 26000 }
        };

        const selected = selectLastProfileInputData(
            {
                id: 'profile-1',
                data: profileData,
                updatedAt: 1000,
                dataUpdatedAt: 1000
            },
            {
                inputs: sessionInputs,
                updatedAt: 3000
            }
        );

        expect(selected).toBe(profileData);
    });

    it('ignores sessions that belong to a different profile', () => {
        const profileData = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: {}
        };
        const sessionInputs = {
            monthlyNetIncomeDesired: 20000,
            yearlyIncomeOverrides: { 2030: 26000 }
        };

        const selected = selectLastProfileInputData(
            {
                id: 'profile-1',
                data: profileData,
                updatedAt: 1000,
                dataUpdatedAt: 1000
            },
            {
                profileId: 'profile-2',
                inputs: sessionInputs,
                updatedAt: 3000
            }
        );

        expect(selected).toBe(profileData);
    });
});

describe('useRetirementData global pension preservation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('preserves pensionForm161d on profile load and across partial setInputs updates', async () => {
        const form161d = { pastExemptSeverance: 100000, commutationAmount: 200000, commutationSource: 'pension' };
        const maslekaSummary = { total: { currentBalance: 500000 } };

        getUserSettings.mockResolvedValue({ lastLoadedProfileId: 'p1' });
        getProfiles.mockResolvedValue([
            { id: 'p1', data: { currentAge: 50, retirementStartAge: 65, monthlyNetIncomeDesired: 20000 } }
        ]);
        getCurrentSessionData.mockResolvedValue(null);
        getPensionSources.mockResolvedValue({
            sources: [{ id: 's1', type: 'pension', amount: 8000 }],
            interestRate: 4.5,
            officialRetirementAge: 67,
            managerInsuranceAge: 60,
            form161d,
            maslekaSummary,
        });

        const { result } = renderHook(() => useRetirementData());

        await waitFor(() => {
            expect(result.current.inputsLoaded).toBe(true);
        });

        expect(result.current.inputs.pensionForm161d).toEqual(form161d);
        expect(result.current.inputs.pensionMaslekaSummary).toEqual(maslekaSummary);
        expect(result.current.inputs.pensionOfficialRetirementAge).toBe(67);

        // Partial replacement omitting global pension fields must preserve them
        act(() => {
            result.current.setInputs({ currentAge: 51, retirementStartAge: 65, monthlyNetIncomeDesired: 21000 });
        });

        expect(result.current.inputs.pensionForm161d).toEqual(form161d);
        expect(result.current.inputs.pensionMaslekaSummary).toEqual(maslekaSummary);
        expect(result.current.inputs.pensionIncomeSources[0]).toEqual({ id: 's1', type: 'pension', amount: 8000 });
    });
});
