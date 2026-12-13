import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { getProfiles, getPensionSources, getUserSettings, onProfilesSnapshot } from '../utils/db';

vi.mock('../contexts/AuthContext', () => ({
    AuthProvider: ({ children }) => children,
    useAuth: () => ({ currentUser: { uid: 'test' }, logout: vi.fn() }),
}));
vi.mock('../contexts/ThemeContext', () => ({
    ThemeProvider: ({ children }) => children,
    useTheme: () => ({ theme: 'dark' }),
}));
vi.mock('../components/PinGate', () => ({ PinGate: ({ children }) => children }));
vi.mock('../components/LoginPage', () => ({ LoginPage: () => null }));
vi.mock('../components/UserMenu', () => ({ UserMenu: () => null }));
vi.mock('../components/ZoomToggle', () => ({ ZoomToggle: () => null }));
vi.mock('../components/ReminderBell', () => ({ ReminderBell: () => null }));
vi.mock('../components/ReminderAlert', () => ({ ReminderAlert: () => null }));
vi.mock('../components/GlobalRemindersSync', () => ({ GlobalRemindersSync: () => null }));
vi.mock('../components/BudgetRemindersSync', () => ({ BudgetRemindersSync: () => null }));
vi.mock('../utils/cape', () => ({ fetchCurrentCAPE: async () => ({ value: 33.5, live: false }) }));
vi.mock('../utils/db', () => ({
    getProfiles: vi.fn(), getPensionSources: vi.fn(), getUserSettings: vi.fn(),
    getRateLimitData: async () => ({ calls: [] }), onProfilesSnapshot: vi.fn(), getProfileHistory: async () => [],
}));
vi.mock('../components/ProfileManager', () => ({
    ProfileManager: ({ lastLoadedProfileId }) => <button>Save {lastLoadedProfileId}</button>,
}));
vi.mock('../components/InputForm', () => ({
    default: ({ setInputs, onAiCalculate, results }) => <>
        {results && <div>Balance {results.balanceAtEnd}</div>}
        <button onClick={() => setInputs(prev => ({ ...prev, currentSavings: 98765 }))}>Edit</button>
        <button disabled={!onAiCalculate}>AI</button>
    </>,
}));
vi.mock('react-chartjs-2', () => {
    const chart = () => null;
    return { Line: chart, Bar: chart, Doughnut: chart, Pie: chart, Scatter: chart, Chart: chart };
});
const worker = vi.hoisted(() => ({ runProjection: vi.fn(), runSimulation: vi.fn() }));
vi.mock('../hooks/useSimulationWorker', () => ({ useSimulationWorker: () => worker }));

beforeEach(() => {
    vi.resetAllMocks();
    const profiles = [{ id: 'p1', data: { currentSavings: 12345 } }];
    getProfiles.mockResolvedValue(profiles);
    getPensionSources.mockResolvedValue(null);
    getUserSettings.mockResolvedValue({ lastLoadedProfileId: 'p1' });
    onProfilesSnapshot.mockImplementation((uid, ready) => { ready(profiles); return () => {}; });
    worker.runProjection.mockImplementation((inputs, resolve) => resolve({
        projection: { balanceAtEnd: inputs.currentSavings },
    }));
});
afterEach(() => { cleanup(); sessionStorage.clear(); });

it('opens diagnostics via search, updates live and clears only the counters', async () => {
    const { reportFailure, clearFailures } = await import('../utils/logger');
    clearFailures();
    render(<App />);
    await screen.findByText('Balance 12345');
    fireEvent.keyDown(window, { ctrlKey: true, key: '/' });
    fireEvent.change(await screen.findByPlaceholderText('חפש פונקציה...'), { target: { value: 'אבחון' } });
    fireEvent.click(await screen.findByText('אבחון תקלות'));
    const panel = await screen.findByRole('dialog', { name: 'אבחון תקלות' });
    expect(panel).toHaveTextContent('לא נרשמו תקלות');
    act(() => reportFailure('worker'));
    expect(panel).toHaveTextContent('חישוב ברקע');
    fireEvent.click(screen.getByText('ניקוי סיכום התקלות'));
    expect(panel).toHaveTextContent('לא נרשמו תקלות');
    expect(screen.getByText('Balance 12345')).toBeVisible();
});

it.each([
    ['profiles', onProfilesSnapshot, 'טעינת הפרופילים נכשלה'],
    ['pension', getPensionSources, 'טעינת נתוני הפנסיה נכשלה'],
    ['settings', getUserSettings, 'טעינת ההגדרות נכשלה'],
])('blocks defaults and retries after a failed read of %s', async (_, read, message) => {
    if (read === onProfilesSnapshot) {
        read.mockImplementationOnce((uid, ready, fail) => { fail(new Error('offline')); return () => {}; });
    } else {
        read.mockRejectedValueOnce(new Error('offline'));
    }
    render(<App />);
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByText(/Save/)).toBeNull();
    expect(worker.runProjection).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('ניסיון חוזר'));
    expect(await screen.findByText('Save p1')).toBeVisible();
    expect(await screen.findByText('Balance 12345')).toBeVisible();
    expect(getProfiles).not.toHaveBeenCalled();
});

it('reconnects a failed live listener without discarding edits and clears stale alerts and AI access', async () => {
    render(<App />);
    expect(await screen.findByText('Balance 12345')).toBeVisible();
    fireEvent.click(screen.getByText('Edit'));
    expect(screen.getByText('מחשב מחדש…')).toBeVisible();
    expect(screen.getByText('AI')).toBeDisabled();
    expect(sessionStorage.getItem('rc-calc-summary')).toBeNull();
    expect(screen.queryByText('Balance 12345')).toBeNull();
    expect(await screen.findByText('Balance 98765')).toBeVisible();
    expect(screen.getByText('AI')).toBeEnabled();
    act(() => onProfilesSnapshot.mock.calls[0][1]([{ id: 'p1', data: { currentSavings: 30000 } }]));
    expect(screen.getByText('Balance 98765')).toBeVisible();
    act(() => onProfilesSnapshot.mock.calls[0][2](new Error('offline')));
    fireEvent.click(screen.getByText('חידוש הסנכרון'));
    await waitFor(() => expect(onProfilesSnapshot).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Balance 98765')).toBeVisible();
});
