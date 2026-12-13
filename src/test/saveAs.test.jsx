import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ProfileManager } from '../components/ProfileManager';
import { useProfiles } from '../hooks/useProfiles';
import * as db from '../utils/db';

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ currentUser: { uid: 'demo' } }) }));
vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark' }) }));
vi.mock('../utils/db', () => ({
    createProfileWithHistory: vi.fn(), overwriteProfileWithHistory: vi.fn(), setUserSettings: vi.fn(),
    onProfilesSnapshot: vi.fn(), updateProfile: vi.fn(), appendProfileHistory: vi.fn(), getUserSettings: vi.fn(),
}));
const data = { currentAge: 55, currentSavings: 40000, monthlyNetIncomeDesired: 3000,
    yearlyIncomeOverrides: { 2030: 3500, 2031: 3600 } };
function Demo() {
    const { profiles, lastLoadedProfileId, saveProfile, updateProfile, markProfileAsLoaded } = useProfiles('base');
    return <ProfileManager profiles={profiles} currentInputs={data} lastLoadedProfileId={lastLoadedProfileId}
        onSaveProfile={saveProfile} onUpdateProfile={updateProfile} onProfileLoad={markProfileAsLoaded} language="en" t={k => k} />;
}

afterEach(() => { cleanup(); vi.resetAllMocks(); });

async function promptOverwrite(name) {
    db.onProfilesSnapshot.mockImplementation((_, ready) => {
        ready([{ id: 'base', name: 'Original', data }, { id: 'old', name: 'Existing', data }]);
        return () => {};
    });
    render(<Demo />);
    await screen.findByTitle('Save changes to profile');
    fireEvent.change(screen.getByPlaceholderText('profileName'), { target: { value: name } });
    fireEvent.click(screen.getByText('save'));
}

it('requires confirmation and forks the selected timeline onto an existing destination', async () => {
    await promptOverwrite(' existing ');
    expect(screen.getByRole('dialog')).toHaveTextContent(/Existing.*history.*Original/);
    expect(db.overwriteProfileWithHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Replace data and history'));
    await waitFor(() => expect(db.setUserSettings).toHaveBeenCalledWith('demo', { lastLoadedProfileId: 'old' }));
    expect(db.overwriteProfileWithHistory).toHaveBeenCalledWith('demo', 'old', expect.any(Object), 'base');
    expect(db.appendProfileHistory).not.toHaveBeenCalled();
    expect(db.updateProfile).not.toHaveBeenCalled();
});

it('keeps normal saves to the same profile on the update path', async () => {
    await promptOverwrite('Original');
    fireEvent.click(screen.getByText('Overwrite'));
    await waitFor(() => expect(db.updateProfile).toHaveBeenCalledOnce());
    expect(db.overwriteProfileWithHistory).not.toHaveBeenCalled();
});

it('forks the selected profile and switches only after the history copy finishes', async () => {
    db.onProfilesSnapshot.mockImplementation((_, ready) => {
        ready([{ id: 'base', name: 'Original', data }]);
        return () => {};
    });
    let finish;
    db.createProfileWithHistory.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<Demo />);
    await screen.findByTitle('Save changes to profile');
    fireEvent.change(screen.getByPlaceholderText('profileName'), { target: { value: 'Copy' } });
    fireEvent.click(screen.getByText('save'));
    expect(db.createProfileWithHistory).toHaveBeenCalledWith('demo', expect.objectContaining({
        name: 'Copy', data: expect.objectContaining({ yearlyIncomeOverrides: data.yearlyIncomeOverrides }),
    }), 'base');
    const copyId = db.createProfileWithHistory.mock.calls[0][1].id;
    expect(copyId).not.toBe('base');
    expect(db.setUserSettings).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(db.setUserSettings).toHaveBeenCalledWith('demo', { lastLoadedProfileId: copyId }));
});
