import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProfileManager } from '../components/ProfileManager';
import { useProfiles } from '../hooks/useProfiles';
import { useRetirementData } from '../hooks/useRetirementData';
import { useProfileComparison } from '../hooks/useProfileComparison';
import { useDeepCompareMemo } from '../hooks/useDeepCompare';
import { projectionContext } from '../utils/projectionInputs';
import { runProjectionWithGoalSeek } from '../utils/calculators/goalSeek';
import * as db from '../utils/db';

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ currentUser: { uid: 'test' } }) }));
vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark' }) }));
vi.mock('../utils/db', () => ({
    getPensionSources: vi.fn(), onProfilesSnapshot: vi.fn(), updateProfile: vi.fn(),
    setUserSettings: vi.fn(), getUserSettings: vi.fn(), appendProfileHistory: vi.fn(),
}));

function Workspace() {
    const { profiles, profilesLoaded, updateProfile, lastLoadedProfileId, markProfileAsLoaded } = useProfiles('p1');
    const { inputs, setInputs, defaultPensionSources, inputsLoaded } = useRetirementData(profilesLoaded ? profiles[0] : undefined);
    const context = useDeepCompareMemo(projectionContext(inputs, {}, 'en', 30, defaultPensionSources));
    const [compared] = useProfileComparison(inputsLoaded, ['p1'], profiles, context);
    if (!inputsLoaded) return null;
    const balance = runProjectionWithGoalSeek({ ...inputs, ...context }).projection.balanceAtEnd;
    return <>
        <ProfileManager currentInputs={inputs} onLoad={setInputs} profiles={profiles} t={key => key}
            language="en" lastLoadedProfileId={lastLoadedProfileId}
            defaultPensionSources={defaultPensionSources}
            onUpdateProfile={updateProfile} onProfileLoad={markProfileAsLoaded} />
        <button onClick={() => setInputs(prev => ({ ...prev, currentSavings: prev.currentSavings + 100000 }))}>Edit</button>
        <output data-testid="current">{balance}</output>
        <output data-testid="saved">{compared?.results?.balanceAtEnd}</output>
    </>;
}

afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

it('compares against the saved profile, persists per-profile pension sources and reopens cleanly', async () => {
    vi.stubGlobal('Worker', undefined);
    let saved = { id: 'p1', name: 'Plan', data: {
        currentAge: 50, retirementStartAge: 60, retirementEndAge: 80,
        currentSavings: 2000000, monthlyNetIncomeDesired: 15000, includePensionInProjection: true,
    } };
    db.getPensionSources.mockResolvedValue({ sources: [
        { id: 'p', type: 'pension', amount: 8000, startAge: 67, enabled: true },
        { id: 'ni', type: 'nationalInsurance', enabled: false },
    ] });
    db.onProfilesSnapshot.mockImplementation((uid, ready) => { ready([saved]); return () => {}; });
    db.updateProfile.mockImplementation(async (uid, id, patch) => {
        saved = { ...saved, ...structuredClone(patch) };
        return saved;
    });
    const first = render(<Workspace />);
    const current = () => screen.getByTestId('current').textContent;
    const compared = () => screen.getByTestId('saved').textContent;
    await screen.findByText('Edit');
    await waitFor(() => expect(compared()).toBe(current()));
    const original = current();
    fireEvent.click(screen.getByText('Edit'));
    expect(current()).not.toBe(original);
    expect(compared()).toBe(original);
    expect(db.updateProfile).not.toHaveBeenCalled();
    const afterSave = current();
    fireEvent.click(screen.getByTitle('Save changes to profile'));
    await waitFor(() => expect(compared()).toBe(afterSave));
    expect(saved.data.pensionIncomeSources).toEqual([
        { id: 'p', type: 'pension', amount: 8000, startAge: 67, enabled: true },
        { id: 'ni', type: 'nationalInsurance', enabled: false },
    ]);
    fireEvent.click(screen.getByText('Edit'));
    expect(current()).not.toBe(afterSave);
    first.unmount();
    render(<Workspace />);
    await waitFor(() => expect(compared()).toBe(afterSave));
    expect(current()).toBe(afterSave);
    expect(db.updateProfile).toHaveBeenCalledOnce();
    expect(db.updateProfile).toHaveBeenCalledWith('test', 'p1', expect.objectContaining({ data: saved.data }), 100);
    expect(db.appendProfileHistory).not.toHaveBeenCalled();
});
